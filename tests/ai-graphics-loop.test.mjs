import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import ts from 'typescript';

// Same TS -> ESM (data: URL) loader as the other route tests. All model replies here are fake.
const require = createRequire(import.meta.url), cache = new Map();
const data = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const ollama = data(`export class Ollama {abort(){}async list(){return {models:[]}}}`);
async function mod(file) {
  file = resolve(file);
  if (cache.has(file)) return cache.get(file);
  let code = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/import ['"]server-only['"];?/g, '');
  for (const m of [...code.matchAll(/from ["']([^"']+)["']/g)]) {
    const name = m[1];
    const target = name === 'ollama' ? ollama : name.startsWith('.') ? await mod(resolve(dirname(file), name + '.ts')) : pathToFileURL(require.resolve(name)).href;
    code = code.replace(m[0], 'from ' + JSON.stringify(target));
  }
  const url = data(code); cache.set(file, url); return url;
}
const { runGraphicsLoop, isFreeModel, readChanges, readRanking, cycleTimes } = await import(await mod('src/utils/ai/graphicsLoop.ts'));
const { GEMINI_FREE } = await import(await mod('src/utils/ai/geminiFree.ts'));
const review = await import(await mod('app/api/ai/graphics-agent/review/route.ts'));
const { takeFreeSlot } = await import(await mod('src/server/ai/geminiQuota.ts'));
const { extractCode } = await import(await mod('app/api/ai/graphics-agent/shared.ts'));
const { HELPERS_SRC } = await import(await mod('src/utils/ai/generatedCanvasSandbox.ts'));
const writeRoute = await import(await mod('app/api/ai/graphics-agent/route.ts'));
const refine = await import(await mod('app/api/ai/graphics-agent/refine/route.ts'));

process.env.GEMINI_QUOTA_FILE = join(mkdtempSync(join(tmpdir(), 'quota-')), 'q.json'); // never the real ledger
const ok = (value) => ({ ok: true, value, calls: 1 }), fail = (error, extra = {}) => ({ ok: false, error, calls: 1, ...extra });
const P = (part) => ({ part, wrong: part + ' is wrong', fix: 'fix ' + part });
const OPTS = { writers: ['w1', 'w2'], reviewers: ['r1', 'r2'], random: () => 0.9, wait: async () => {} };
/** Fake steps. Code and frames are 'c1', 'c2', ... in the order written. A higher score in `quality` is better. */
function fakes(quality = {}, over = {}) {
  const log = { write: [], blind: [], rank: [], review: [], compare: [] }, q = (f) => quality[f] ?? 0;
  return { log, steps: {
    write: async (input, model) => { log.write.push({ ...input, model }); return ok({ code: 'c' + log.write.length, changes: (input.problems ?? []).map(() => 'did it') }); },
    render: async (code) => ({ frames: code }),
    blind: async (...args) => { log.blind.push(args); return ok({ subject: 'a shape', sure: 50, motion: 'moves', unclear: '' }); },
    rank: async (list) => { log.rank.push(list); return ok({ order: list.map((_, i) => i).sort((a, b) => q(list[b]) - q(list[a])), why: 'clearest' }); },
    review: async (frames, info) => { log.review.push({ frames, tried: [...info.tried] }); return ok({ good: ['colour'], problems: [P('a' + log.review.length), P('b' + log.review.length), P('extra')] }); },
    compare: async (a, b) => { log.compare.push([a, b]); return ok({ better: q(a) === q(b) ? null : q(a) > q(b) ? 0 : 1, clearly: Math.abs(q(a) - q(b)) > 1, why: '' }); },
    ...over,
  } };
}

test('best of 3: every drawing gets a blind check without the request, and only the best one continues', async () => {
  for (const best of ['c1', 'c2', 'c3']) {
    const { log, steps } = fakes({ [best]: 5 });
    let k = 0; const r = await runGraphicsLoop(steps, { ...OPTS, random: () => [0.5, 0.9, 0.1][k++ % 3] });
    assert.equal(r.firsts.length, 3); assert.deepEqual(log.write.slice(0, 3).map((w) => w.take), [1, 2, 3]);
    assert.deepEqual(log.blind.slice(0, 3), [['c1', 'r1'], ['c2', 'r1'], ['c3', 'r1']]);
    assert.deepEqual(log.rank, [['c3', 'c1', 'c2']]); // shuffled
    assert.equal(r.first.code, best); assert.equal(r.ranking[0], `first ${best[1]}`);
    assert.equal(log.write[3].code, best); assert.deepEqual(log.write[3].good, ['colour']);
    assert.equal(log.write[3].problems.length, 2); assert.equal(log.write[3].frames, best);
  }
});

test('accept or reject: a clearly better fix continues, any other goes back and the next try avoids those problems', async () => {
  const { log, steps } = fakes({ c1: 5, c4: 3, c5: 9, c6: 10 });
  const r = await runGraphicsLoop(steps, OPTS);
  assert.deepEqual(r.rounds.map((x) => x.result), ['rejected', 'accepted', 'rejected']); // 10 is better than 9, but not clearly
  assert.deepEqual(log.write.slice(3).map((w) => w.code), ['c1', 'c1', 'c5']);
  assert.deepEqual(log.review.map((x) => x.tried.map((p) => p.part)), [[], ['a1', 'b1'], ['a1', 'b1']]);
  assert.equal(r.first.code, 'c1'); assert.equal(r.final.code, 'c5'); assert.equal(r.rounds.length, 3);
  assert.ok(log.compare.some(([a]) => a === 'c1') && log.compare.some(([a]) => a === 'c5'), 'asked in both orders');
});

test('loose parts: at most one small repair, through the same comparison, also when no other fixes are wanted', async () => {
  const loose = [P('wheel'), P('handle')], seen = (list) => ({ blind: async (f) => ok({ subject: 's', motion: '', unclear: '', ...(f === 'c1' || list === 'always' ? { loose } : {}) }) }), fast = { ...OPTS, takes: 1, maxRounds: 0 };
  for (const [quality, result, final] of [[{ c2: 5 }, 'accepted', 'c2'], [{ c1: 5 }, 'rejected', 'c1'], [{ c2: 1 }, 'rejected', 'c1']]) {
    const { log, steps } = fakes(quality, seen('always')), r = await runGraphicsLoop(steps, fast);
    assert.deepEqual(r.rounds.map((x) => [x.result, x.loose]), [[result, true]]); assert.equal(r.final.code, final); assert.equal(r.first.code, 'c1'); assert.equal(log.write.length, 2, 'one repair, even if something is still loose');
    assert.deepEqual([log.write[1].code, log.write[1].problems.map((p) => p.part)], ['c1', ['wheel', 'handle']]); assert.equal(log.review.length, 0, 'no extra review'); assert.equal(log.compare.length, result === 'accepted' ? 2 : 1);
  }
  const none = fakes(); await runGraphicsLoop(none.steps, fast); assert.equal(none.log.write.length, 1, 'nothing loose, no repair');
  // A repair that does not run is not repaired again; one that cannot be compared is not used.
  const broken = fakes({}, { ...seen(), render: async (code) => (code === 'c1' ? { frames: code } : { error: 'oops' }) }), b = await runGraphicsLoop(broken.steps, fast); assert.equal(b.rounds[0].result, 'broken'); assert.equal(broken.log.write.length, 2); assert.equal(b.final.code, 'c1');
  const alone = fakes({ c2: 5 }, { ...seen(), compare: async () => fail('down') }), a = await runGraphicsLoop(alone.steps, fast); assert.equal(a.rounds[0].result, 'not reviewed'); assert.equal(a.final.code, 'c1');
  // With other fixes wanted, the loose parts come first and count as one of the rounds.
  const best = fakes({ c1: 5, c4: 9 }, seen()), r = await runGraphicsLoop(best.steps, OPTS); assert.deepEqual(r.rounds.map((x) => !!x.loose), [true, false, false]); assert.equal(best.log.review.length, 2);
});

test('a reviewer that always prefers one side can never get a fix accepted', async () => {
  for (const side of [0, 1]) {
    const { steps } = fakes({ c1: 5 }, { compare: async () => ok({ better: side, clearly: true, why: '' }) });
    const r = await runGraphicsLoop(steps, OPTS);
    assert.ok(r.rounds.every((x) => x.result === 'rejected')); assert.equal(r.final.code, 'c1');
  }
});

test('reviewer failure: retried with longer pauses, then the other vision model', async () => {
  const waits = [], used = [];
  const { steps } = fakes({ c1: 5 }, { review: async (_f, _i, m) => { used.push(m); return m === 'r1' ? fail('busy', { busy: true }) : ok({ good: [], problems: [] }); } });
  const r = await runGraphicsLoop(steps, { ...OPTS, wait: async (ms) => waits.push(ms) });
  assert.deepEqual(used, ['r1', 'r1', 'r1', 'r2']); assert.ok(waits[1] > waits[0] && waits[0] >= 30000); assert.equal(r.stopped, undefined);
});

test('reviewer failure: a round without a review or a comparison never counts and never replaces the drawing', async () => {
  const dead = async () => fail('down');
  const a = await runGraphicsLoop(fakes({ c2: 5 }, { review: dead }).steps, OPTS);
  assert.deepEqual(a.rounds.map((x) => x.result), ['not reviewed']); assert.equal(a.final.code, 'c2'); assert.match(a.stopped, /did not answer/);
  let n = 0;
  const b = await runGraphicsLoop(fakes({ c2: 5, c4: 9 }, { compare: async (x) => (n++ ? fail('down') : ok({ better: x === 'c4' ? 0 : 1, clearly: true, why: '' })) }).steps, OPTS);
  assert.deepEqual(b.rounds.map((x) => x.result), ['not reviewed']); assert.equal(b.final.code, 'c2');
  const c = await runGraphicsLoop(fakes({}, { rank: dead }).steps, OPTS);
  assert.deepEqual(c.ranking, []); assert.match(c.stopped, /not ranked/); assert.equal(c.rounds.length, 0);
});

test('a writer whose day is over is not asked again; the next one is used and recorded', async () => {
  const asked = [];
  const { steps } = fakes({ c1: 5 }); const real = steps.write;
  steps.write = async (input, m) => { asked.push(m); return m === 'w1' && asked.length > 1 ? fail('Daily free limit', { stop: true }) : real(input, m); };
  const r = await runGraphicsLoop(steps, OPTS);
  assert.deepEqual(asked.slice(0, 4), ['w1', 'w1', 'w2', 'w2']); assert.deepEqual(r.firsts.map((d) => d.by), ['w1', 'w2', 'w2']);
  let slow = 0; const s = fakes(); s.steps.write = async (_i, m) => { slow++; return m === 'w1' ? fail('timeout', { slow: true }) : ok({ code: 'x' }); };
  await runGraphicsLoop(s.steps, { ...OPTS, takes: 1, maxRounds: 0 }); assert.equal(slow, 2, 'a timeout is not repeated on the same model');
});

test('broken code: one repair with the error, then it is left out or rejected', async () => {
  const one = fakes({ c1: 5 }, { render: async (c) => (c === 'c2' ? { error: 'boom' } : { frames: c }) });
  const a = await runGraphicsLoop(one.steps, OPTS);
  assert.equal(one.log.write[2].runError, 'boom'); assert.equal(one.log.write[2].code, 'c2'); assert.deepEqual(a.firsts.map((d) => d.code), ['c1', 'c3', 'c4']);
  const two = fakes({ c1: 5 }, { render: async (c) => (['c1', 'c2', 'c3'].includes(c) ? { frames: c } : { error: 'boom' }) });
  const b = await runGraphicsLoop(two.steps, OPTS);
  assert.ok(b.rounds.every((x) => x.result === 'broken')); assert.equal(b.final.code, 'c1'); assert.equal(two.log.compare.length, 0);
});

test('limits: at most 3 fix rounds, and failed calls count towards both call limits', async () => {
  const r = await runGraphicsLoop(fakes({ c1: 5 }).steps, { ...OPTS, takes: 9, maxRounds: 9 });
  assert.equal(r.firsts.length, 3); assert.equal(r.rounds.length, 3); assert.deepEqual(r.calls, { writer: 6, reviewer: 10 });
  for (const max of [0, 1, 4, 5]) {
    const { steps } = fakes({ c1: 5 }, { review: async () => fail('bad') }); let w = 0, v = 0;
    for (const k of Object.keys(steps)) if (k !== 'render') { const f = steps[k]; steps[k] = (...a) => { if (k === 'write') w++; else v++; return f(...a); }; }
    const x = await runGraphicsLoop(steps, { ...OPTS, maxWriterCalls: max, maxReviewerCalls: max });
    assert.deepEqual(x.calls, { writer: w, reviewer: v }); assert.ok(w <= max && v <= max);
  }
});

test('frames cover one repeat of the movement the writer declared', () => {
  assert.deepEqual(cycleTimes('// cycle: 0.8\nfunction draw(){}').map((t) => +t.toFixed(2)), [1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8]);
  for (const code of ['', '// cycle: 99', '// cycle: 0']) { const t = cycleTimes(code); assert.equal(t[0], 0); assert.equal(t.length, 8); assert.ok(t[7] < 3); }
  assert.deepEqual(readRanking(['b', 'C', 'A'], 3), [1, 2, 0]);
  for (const bad of [['A', 'A', 'B'], ['A', 'B'], ['AB', 'B', 'C'], ['A', 'B', 'D'], 'ABC']) assert.equal(readRanking(bad, 3), null);
  assert.deepEqual(readChanges('Plan.\n**CHANGED 2:** moved it\nCHANGED 1: made it longer', 3), ['made it longer', 'moved it', '']);
});

test('writer replies: code block, bare code and JSON are read; anything else is refused', () => {
  const code = 'const k = 1;\nfunction draw(ctx,t,w,h){ ctx.fillRect(0,0,k,k); }';
  for (const raw of ['Plan first.\n```js\n' + code + '\n```\nDone.', code, JSON.stringify({ code }), '```json\n' + JSON.stringify({ code }) + '\n```', '```js\nlet other;\n```\nthen\n```javascript\n' + code + '\n```']) assert.equal(extractCode(raw).code.trim(), code);
  for (const raw of ['I cannot draw that.', '```js\n' + code, '{"code":5}', '']) assert.throws(() => extractCode(raw), (e) => e.code === 'invalid_response', raw);
});

// --- Free list and quota ---
test('free only: OpenRouter :free and the Gemini free list, nothing else', () => {
  for (const name of ['openrouter::a/b:free', 'gemini::gemini-4-hydrogen', 'gemini::gemini-3.5-flash-lite']) assert.ok(isFreeModel(name), name);
  for (const name of ['openrouter::a/b', 'openrouter::openrouter/auto:free', 'gemini::gemini-4-carbon', 'gemini::gemini-4-neon', 'gemini::gemini-3.1-pro-preview', 'gemini::constructor', 'gemini::gemini-4-carbon:free', 'gemini-4-hydrogen', 'openai::gemini-4-hydrogen', '', undefined]) assert.ok(!isFreeModel(name), String(name));
});

test('quota: waits for a per-minute slot, refuses past the daily limit, starts again the next Pacific day', async () => {
  process.env.GEMINI_QUOTA_FILE = join(mkdtempSync(join(tmpdir(), 'quota-')), 'q.json');
  let now = Date.UTC(2026, 11, 29, 20); const waits = [], clock = { now: () => now, sleep: async (ms) => { waits.push(ms); now += ms; } }, signal = new AbortController().signal;
  const take = (m) => takeFreeSlot('gemini', m, signal, clock);
  for (let i = 0; i < 5; i++) await take('gemini-3.8-flash');
  assert.equal(waits.length, 0);
  await take('gemini-3.8-flash'); assert.equal(waits.length, 1); assert.ok(waits[0] >= 60000);
  await take('gemini-3.6-flash'); assert.equal(waits.length, 1, 'each model has its own limits');
  for (let i = 6; i < 20; i++) await take('gemini-3.8-flash');
  await assert.rejects(take('gemini-3.8-flash'), (e) => e.code === 'rate_limit' && /Daily free limit of 20/.test(e.message));
  now = Date.UTC(2026, 11, 30, 9); await take('gemini-3.8-flash');
  await assert.rejects(take('gemini-4-carbon'), (e) => e.code === 'model');
  await takeFreeSlot('openrouter', 'x', signal, clock);
  assert.deepEqual(GEMINI_FREE['gemini-3.5-flash-lite'], { perDay: 500, perMinute: 15 });
});

// --- Routes, with a fake provider ---
const SHEET = 'data:image/jpeg;base64,' + Buffer.from('sheet').toString('base64'), SET = Array(9).fill(SHEET);
const WRITER = 'gemini-4-hydrogen', REVIEWER = 'gemini-3.5-flash-lite', NEMOTRON = 'nvidia/nemotron-3.5-super-vl:free';
async function call(route, body, content, env = {}, reply) {
  const set = { GEMINI_API_KEY: 'fake-gemini-secret', GEMINI_MODELS: `${WRITER},${REVIEWER},gemini-4-carbon`, OPENROUTER_API_KEY: 'fake-secret', OPENROUTER_MODELS: `${NEMOTRON},a/b`, NODE_ENV: 'development', GEMINI_QUOTA_FILE: join(mkdtempSync(join(tmpdir(), 'quota-')), 'q.json'), ...env }, old = {}, sent = [];
  for (const k of Object.keys(set)) { old[k] = process.env[k]; process.env[k] = set[k]; }
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const text = typeof content === 'string' ? content : JSON.stringify(content); sent.push({ url: String(url), ...JSON.parse(init.body) });
    return reply?.() ?? Response.json(String(url).includes('googleapis') ? { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] } : { choices: [{ message: { content: text }, finish_reason: 'stop' }], model: 'x' });
  };
  try {
    const res = await route.POST(new Request('http://localhost:3000/api/ai/x', { method: 'POST', body: JSON.stringify(body) })), text = await res.text();
    return { status: res.status, out: text.startsWith('{') ? JSON.parse(text) : text, sent };
  } finally { globalThis.fetch = realFetch; for (const k of Object.keys(old)) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }
}
const BLIND = { mode: 'blind', reviewer: `gemini::${REVIEWER}`, sets: [SET], prompt: 'a purple kite' };
const FIX = { prompt: 'a purple kite', code: 'function draw(){}', model: `gemini::${WRITER}`, maxCalls: 1, good: ['the colour'], problems: [P('tail'), P('string'), P('third')], images: SET };
const FIXED = 'CHANGED 1: longer tail\n```js\nfunction draw(ctx,t,w,h){}\n```';

test('paid models are refused by every route before any call', async () => {
  for (const model of ['gemini::gemini-4-carbon', 'openrouter::a/b']) for (const [route, body] of [[review, { ...BLIND, reviewer: model }], [refine, { ...FIX, model }]]) {
    const r = await call(route, body, {}); assert.equal(r.status, 400, model); assert.equal(r.sent.length, 0);
  }
  const w = await call(writeRoute, { prompt: 'x', model: 'gemini::gemini-4-carbon' }, {}); assert.equal(w.status, 400); assert.equal(w.sent.length, 0);
  const p = await call(review, BLIND, {}, { NODE_ENV: 'production' }); assert.ok(p.status >= 400); assert.equal(p.sent.length, 0);
});

test('Gemini writer: thinking on, high limit, no forced JSON; versions differ; the key stays in the header', async () => {
  const one = await call(writeRoute, { prompt: 'a purple kite', model: `gemini::${WRITER}`, take: 1, maxCalls: 1 }, '```js\nfunction draw(ctx,t,w,h){}\n```');
  assert.equal(one.status, 200); assert.equal(one.out.apiCalls, 1);
  assert.deepEqual(one.sent[0].generationConfig, { maxOutputTokens: 60000, thinkingConfig: { thinkingLevel: 'medium', includeThoughts: true } });
  assert.equal(one.sent[0].contents[0].parts[0].text, 'a purple kite');
  assert.ok(!JSON.stringify([one.sent, one.out]).includes('secret'));
  const two = await call(writeRoute, { prompt: 'a purple kite', model: `gemini::${WRITER}`, take: 2 }, 'function draw(ctx,t,w,h){}');
  assert.match(two.sent[0].contents[0].parts[0].text, /second version/);
});

test('blind check: 9 pictures as inline data, never the request', async () => {
  const r = await call(review, BLIND, { subject: 'a blob', sure: 30, motion: 'slides', unclear: '' });
  assert.equal(r.status, 200); assert.equal(r.out.blind.subject, 'a blob'); assert.ok(r.sent[0].url.includes(REVIEWER));
  const images = r.sent[0].contents[0].parts.filter((p) => p.inlineData);
  assert.equal(images.length, 9); assert.deepEqual(images[0].inlineData, { mimeType: 'image/jpeg', data: SHEET.split(',')[1] });
  assert.ok(!JSON.stringify(r.sent[0]).includes('kite'));
  assert.equal((await call(review, { ...BLIND, sets: [[SHEET]] }, {})).status, 400);
});

test('review, rank and compare: answers are checked, and rejected problems are passed on', async () => {
  const r = await call(review, { ...BLIND, mode: 'review', tried: [P('old idea')] }, { good: ['head'], problems: [P('x'), P('y'), P('z')] });
  assert.equal(r.out.problems.length, 2); assert.deepEqual(r.out.good, ['head']); assert.match(JSON.stringify(r.sent[0]), /old idea is wrong/);
  const sets = [SET, SET, SET];
  assert.deepEqual((await call(review, { ...BLIND, mode: 'rank', sets }, { ranking: ['C', 'A', 'B'], why: 'w' })).out.order, [2, 0, 1]);
  assert.equal((await call(review, { ...BLIND, mode: 'rank', sets }, { ranking: ['C', 'C', 'B'] })).status, 502);
  const pair = { ...BLIND, mode: 'compare', sets: [SET, SET] };
  assert.deepEqual((await call(review, pair, { better: 'b', clearly: true, why: 'w' })).out.verdict, { better: 1, clearly: true, why: 'w' });
  assert.deepEqual((await call(review, pair, { better: 'same', clearly: false })).out.verdict, { better: null, clearly: false, why: '' });
  for (const bad of [{ better: 'C', clearly: true }, { better: 'A' }, {}]) assert.equal((await call(review, pair, bad)).status, 502);
});

test('fix step: at most 2 problems, what is good, and pictures for Gemini only', async () => {
  const g = await call(refine, FIX, FIXED);
  assert.equal(g.status, 200); assert.deepEqual(g.out.changes, ['longer tail', '']);
  const parts = g.sent[0].contents[0].parts, task = parts[0].text;
  assert.equal(parts.length, 10); assert.match(task, /GOOD, must stay as it is:\n- the colour/); assert.match(task, /2\. string/); assert.ok(!task.includes('third'));
  const n = await call(refine, { ...FIX, model: `openrouter::${NEMOTRON}` }, FIXED);
  assert.equal(n.status, 200); assert.ok(!JSON.stringify(n.sent[0]).includes('image_url'));
  assert.equal((await call(refine, { ...FIX, problems: [], good: [], runError: 'boom' }, FIXED)).sent[0].contents[0].parts[0].text.includes('boom'), true);
});

test('a daily limit from Google is recognised, without leaking the key, and closes that model for the day', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'quota-')), 'q.json'), env = { GEMINI_QUOTA_FILE: file };
  const limit = (id) => () => Response.json({ error: { code: 429, message: 'You exceeded your quota fake-gemini-secret', details: [{ violations: [{ quotaId: id }] }] } }, { status: 429 });
  const m = await call(review, BLIND, {}, env, limit('GenerateRequestsPerMinutePerProjectPerModel-FreeTier'));
  assert.equal(m.out.code, 'rate_limit'); assert.ok(!/daily|per.?day/i.test(JSON.stringify(m.out)));
  const d = await call(review, BLIND, {}, env, limit('GenerateRequestsPerDayPerProjectPerModel-FreeTier'));
  assert.match(d.out.debugUpstream.reason, /Daily free limit/); assert.ok(!JSON.stringify(d.out).includes('secret'));
  const after = await call(review, BLIND, {}, env); assert.equal(after.sent.length, 0); assert.equal(after.out.apiCalls, 0); assert.match(after.out.error, /Daily/);
});

test('Gemini streams: thoughts are counted, not returned; a cut-off stream is refused', async () => {
  const events = (...list) => () => new Response(list.map((e) => 'data: ' + JSON.stringify(e) + '\r\n\r\n').join(''), { headers: { 'content-type': 'text/event-stream' } });
  const part = (text, more = {}) => ({ candidates: [{ content: { parts: [{ text, ...more }] } }] }), body = { prompt: 'a kite', model: `gemini::${WRITER}`, maxCalls: 1 };
  const good = await call(writeRoute, body, '', {}, events(part('secret plan', { thought: true }), part('```js\nfunction draw('), part('ctx,t,w,h){}\n```'), { candidates: [{ finishReason: 'STOP' }], usageMetadata: { candidatesTokenCount: 9 } }));
  assert.equal(good.out.code, 'function draw(ctx,t,w,h){}'); assert.match(good.sent[0].url, /streamGenerateContent\?alt=sse$/); assert.equal(good.out.diagnostics.reasoningChars, 11); assert.equal(good.out.diagnostics.generatedTokens, 9);
  assert.equal((await call(writeRoute, body, '', {}, events(part('```js\nfunction draw(')))).status, 502);
  // An error in the middle of a stream keeps its meaning, so the loop can wait or change the model.
  const busy = await call(writeRoute, body, '', {}, events(part('```js'), { error: { code: 503, message: 'This model is currently experiencing high demand.' } })); assert.match(busy.out.error, /HTTP 503/); assert.match(busy.out.debugUpstream.reason, /high demand/);
  const over = await call(writeRoute, body, '', {}, events({ error: { code: 429, message: 'x', details: [{ violations: [{ quotaId: 'RequestsPerDay' }] }] } })); assert.equal(over.out.code, 'rate_limit'); assert.match(over.out.debugUpstream.reason, /Daily free limit/);
});

test('sandbox helpers: limb ends bulge outwards, open curves reach the last point', () => {
  const log = [], ctx = new Proxy({}, { get: (_t, name) => (...a) => log.push([name, ...a]) });
  const { roundedLimb, smoothPath } = new Function(HELPERS_SRC + ';return { roundedLimb, smoothPath };')();
  roundedLimb(ctx, 0, 0, 10, 0, 4);
  const arcs = log.filter((c) => c[0] === 'arc');
  assert.equal(arcs.length, 2); assert.ok(arcs.every((a) => a[6] === true));
  log.length = 0; smoothPath(ctx, [[0, 0], { x: 5, y: 5 }, [9, 1]], false);
  assert.deepEqual(log[log.length - 1], ['lineTo', 9, 1]);
});

test('streamed replies are joined; a timeout says how far the model got; only writers ask for it', async () => {
  const providers = await import(await mod('src/server/ai/providers.ts'));
  const old = [process.env.OPENROUTER_API_KEY, process.env.OPENROUTER_MODELS]; process.env.OPENROUTER_API_KEY = 'fake-secret'; process.env.OPENROUTER_MODELS = NEMOTRON;
  const line = (o) => new TextEncoder().encode('data: ' + JSON.stringify(o) + '\n\n');
  const run = async (parts, stop, stream = true) => {
    const abort = new AbortController(); let sent;
    const client = providers.createProvider('openrouter', abort.signal, async (_u, init) => { sent = JSON.parse(init.body); return new Response(new ReadableStream({ start(c) { parts.forEach((p) => c.enqueue(p)); if (stop) setTimeout(() => { abort.abort(); c.error(new DOMException('x', 'AbortError')); }, 5); else c.close(); } }), { headers: { 'content-type': 'text/event-stream' } }); });
    const events = []; for await (const e of client.generate({ model: NEMOTRON, messages: [{ role: 'user', content: 'x' }], maxTokens: 5, ...(stream ? { stream } : {}) })) events.push(e);
    return { events, sent };
  };
  try {
    const all = Buffer.concat([line({ choices: [{ delta: { reasoning: 'hmm' } }] }), line({ choices: [{ delta: { content: 'héllo ' } }] }), line({ choices: [{ delta: { content: 'you' }, finish_reason: 'stop' }], usage: { completion_tokens: 7 }, model: 'm' })]);
    const { events, sent } = await run([all.subarray(0, 95), all.subarray(95), new TextEncoder().encode(': comment\n\ndata: [DONE]\n\n')]);
    assert.equal(sent.stream, true); assert.equal(events[0].text, 'héllo you'); assert.equal(events[1].usage.outputTokens, 7); assert.equal(events[1].usage.reasoningChars, 3);
    await assert.rejects(run([line({ choices: [{ delta: { reasoning: 'thinking' } }] })], true), (e) => e.code === 'stopped' && /8 characters of reasoning and 0 characters of answer/.test(e.message));
    await assert.rejects(run([line({ error: { code: 429, message: 'busy' } })]), (e) => e.code === 'rate_limit');
    await assert.rejects(run([line({ choices: [{ delta: { content: 'cut off' } }] })]), (e) => e.code === 'incomplete');
  } finally { [process.env.OPENROUTER_API_KEY, process.env.OPENROUTER_MODELS] = old; for (const k of ['OPENROUTER_API_KEY', 'OPENROUTER_MODELS']) if (process.env[k] === 'undefined') delete process.env[k]; }
});

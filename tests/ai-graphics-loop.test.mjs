import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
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
const { runGraphicsLoop, isFreeModel, readChanges, readChecks, nextFixes } = await import(await mod('src/utils/ai/graphicsLoop.ts'));
const review = await import(await mod('app/api/ai/graphics-agent/review/route.ts'));
const { extractCode } = await import(await mod('app/api/ai/graphics-agent/shared.ts'));
const { HELPERS_SRC } = await import(await mod('src/utils/ai/generatedCanvasSandbox.ts'));
const refine = await import(await mod('app/api/ai/graphics-agent/refine/route.ts'));

const ok = (value) => ({ ok: true, value, calls: 1 }), fail = (error, extra = {}) => ({ ok: false, error, calls: 1, ...extra });
const PROBLEM = { part: 'left side', wrong: 'It is detached.', fix: 'Join it to the middle.' };
/** Fake steps. Frames are just the code that made them, so the order given to compare is visible. */
function fakes(over = {}) {
  const log = { write: [], blind: [], review: [], compare: [] };
  return { log, steps: {
    write: async (input) => { log.write.push(input); return ok({ code: 'code' + log.write.length, changes: (input.problems ?? []).map(() => 'did it') }); },
    render: async (code) => ({ frames: code }),
    blind: async (...args) => { log.blind.push(args); return ok({ subject: 'a shape', motion: 'moves', unclear: '' }); },
    review: async (...args) => { log.review.push(args); return ok({ problems: [PROBLEM], checks: args[2].map(() => ({ fixed: true, seen: '' })) }); },
    compare: async (frames) => { log.compare.push(frames); return ok({ best: 0, why: 'clearer' }); },
    ...over,
  } };
}

test('round limit: never more than 3 rounds, even if more are asked for', async () => {
  const { log, steps } = fakes();
  const result = await runGraphicsLoop(steps, { maxRounds: 10 });
  assert.equal(result.rounds.length, 3);
  assert.equal(log.write.length, 3);
  assert.equal(result.calls, 10); // 3 x (write, blind, review) + 1 comparison
  assert.deepEqual(log.write[0], {});
  assert.deepEqual(log.write[1], { code: 'code1', problems: [PROBLEM] });
});

test('call limit: failed calls count, and the limit is never passed', async () => {
  const { steps } = fakes({ review: async () => fail('bad JSON') });
  let made = 0;
  for (const name of ['write', 'blind', 'review', 'compare']) { const real = steps[name]; steps[name] = (...a) => { made++; return real(...a); }; }
  for (const maxCalls of [1, 2, 3, 4, 7]) {
    made = 0;
    const result = await runGraphicsLoop(steps, { maxCalls });
    assert.equal(result.calls, made);
    assert.ok(made <= maxCalls, `${made} > ${maxCalls}`);
  }
});

test('daily limit: stops at once, keeps the drawn round, asks nothing more', async () => {
  const { log, steps } = fakes({ blind: async () => fail('free-models-per-day', { stop: true }) });
  const result = await runGraphicsLoop(steps);
  assert.equal(result.calls, 2);
  assert.equal(result.best, 1);
  assert.equal(result.stopped, 'free-models-per-day');
  assert.equal(log.review.length + log.compare.length, 0);
});

test('broken code: the error goes back to the writer, uses a round, and is not reviewed', async () => {
  const { log, steps } = fakes({ render: async (code) => (code === 'code1' ? { error: 'x is not defined' } : { frames: code }) });
  const result = await runGraphicsLoop(steps);
  assert.equal(result.rounds.length, 3);
  assert.equal(result.rounds[0].error, 'x is not defined');
  assert.deepEqual(log.write[1], { code: 'code1', runError: 'x is not defined' });
  assert.equal(log.review.length, 2);
  assert.ok(!log.compare[0].includes('code1'));
  assert.notEqual(result.best, 1);
});

test('broken last round never replaces a working one', async () => {
  const { log, steps } = fakes({ render: async (code) => (code === 'code1' ? { frames: code } : { error: 'boom' }) });
  const result = await runGraphicsLoop(steps);
  assert.equal(result.best, 1);
  assert.equal(log.compare.length, 0);
});

test('best round: an earlier round wins when picked, and the shuffled answer maps back to it', async () => {
  for (const wanted of ['code1', 'code2', 'code3']) for (const keys of [[0.9, 0.5, 0.1], [0.5, 0.9, 0.1], [0.1, 0.5, 0.9]]) {
    let i = 0;
    const { steps } = fakes({ compare: async (frames) => ok({ best: frames.indexOf(wanted), why: '' }) });
    const result = await runGraphicsLoop(steps, { random: () => keys[i++] });
    assert.equal(result.rounds.length, 3); // all rounds are kept
    assert.equal(`code${result.best}`, wanted);
  }
});

test('best round: without a usable comparison the earliest working round is kept', async () => {
  const { steps } = fakes({ compare: async () => fail('no answer') });
  const result = await runGraphicsLoop(steps);
  assert.equal(result.best, 1);
  assert.match(result.chosenBy, /not compared/);
});

test('a temporary rate limit in one step does not skip the comparison', async () => {
  let n = 0;
  const { log, steps } = fakes({ review: async () => (++n === 1 ? ok({ problems: [PROBLEM] }) : fail('Rate or quota limit reached.')) });
  const result = await runGraphicsLoop(steps);
  assert.equal(result.rounds.length, 2);
  assert.equal(log.compare.length, 1);
});

test('temporary rate limit: waits before the single retry, and both calls count', async () => {
  let n = 0; const waits = [];
  const { steps } = fakes({ blind: async () => (++n === 1 ? fail('busy', { busy: true }) : ok({ subject: 's', motion: '', unclear: '' })) });
  const result = await runGraphicsLoop(steps, { maxRounds: 1, wait: async (ms) => { waits.push(ms); } });
  assert.equal(waits.length, 1); assert.ok(waits[0] >= 10000);
  assert.equal(result.calls, 4); assert.equal(result.rounds[0].blind.subject, 's');
});

test('blind check: gets only the frames', async () => {
  const { log, steps } = fakes();
  await runGraphicsLoop(steps);
  assert.deepEqual(log.blind[0], ['code1']);
});

// --- Routes, with a fake provider ---
const WRITER = 'nvidia/nemotron-3.5-super-vl:free', REVIEWER = 'fake-lab/eyes-1:free';
const SHEET = 'data:image/jpeg;base64,' + Buffer.from('sheet').toString('base64');
async function call(route, body, content, env = {}) {
  const set = { OPENROUTER_API_KEY: 'fake-secret', OPENROUTER_MODELS: `${WRITER},${REVIEWER}`, NODE_ENV: 'development', ...env }, old = {}, sent = [];
  for (const k of Object.keys(set)) { old[k] = process.env[k]; process.env[k] = set[k]; }
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => { sent.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 }, model: 'x' }); };
  try {
    const res = await route.POST(new Request('http://localhost:3000/api/ai/x', { method: 'POST', body: JSON.stringify(body) }));
    const text = await res.text();
    return { status: res.status, out: text.startsWith('{') ? JSON.parse(text) : text, sent };
  } finally { globalThis.fetch = realFetch; for (const k of Object.keys(old)) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }
}
const BLIND = { mode: 'blind', reviewer: `openrouter::${REVIEWER}`, images: [SHEET], prompt: 'a purple kite' };

test(':free only: reviewer and loop writer', async () => {
  assert.ok(isFreeModel('openrouter::a/b:free'));
  for (const name of ['openrouter::a/b', 'openrouter::openrouter/auto:free', 'openrouter::openrouter/free', 'groq::a/b:free', 'a/b:free', 'openrouter::a/b:free ', '', undefined]) assert.ok(!isFreeModel(name), String(name));
  for (const reviewer of ['openrouter::a/b', 'groq::a/b:free', undefined]) {
    const r = await call(review, { ...BLIND, reviewer }, {}, { OPENROUTER_MODELS: 'a/b' });
    assert.equal(r.status, 400); assert.equal(r.sent.length, 0); assert.equal(r.out.apiCalls, 0);
  }
  const w = await call(refine, { prompt: 'x', code: 'c', model: 'openrouter::a/b', problems: [PROBLEM] }, {}, { OPENROUTER_MODELS: 'a/b' });
  assert.equal(w.status, 400); assert.equal(w.sent.length, 0);
});

test('review route is closed in production', async () => {
  const r = await call(review, BLIND, {}, { NODE_ENV: 'production' });
  assert.ok(r.status >= 400); assert.equal(r.sent.length, 0);
});

test('separate reviewer: its own model sees the image; the blind check never carries the request', async () => {
  const r = await call(review, BLIND, { subject: 'a blob', motion: 'slides', unclear: '' });
  assert.equal(r.status, 200); assert.equal(r.out.blind.subject, 'a blob'); assert.equal(r.out.apiCalls, 1);
  assert.equal(r.sent[0].model, REVIEWER);
  assert.ok(JSON.stringify(r.sent[0]).includes(SHEET));
  assert.ok(!JSON.stringify(r.sent[0]).includes('kite'));
});

test('review: gets the request, returns at most 5 usable problems; compare returns a position', async () => {
  const r = await call(review, { ...BLIND, mode: 'review' }, { problems: [{ part: 'no fix' }, ...Array(7).fill(PROBLEM)] });
  assert.equal(r.out.problems.length, 5); assert.ok(JSON.stringify(r.sent[0]).includes('kite'));
  const c = await call(review, { ...BLIND, mode: 'compare', images: [SHEET, SHEET, SHEET] }, '```json\n{"best":"b","why":"clear"}\n```');
  assert.equal(c.out.best, 1);
  for (const best of ['', 'D', 'AB', undefined]) assert.equal((await call(review, { ...BLIND, mode: 'compare', images: [SHEET, SHEET, SHEET] }, { best })).status, 502, String(best));
});

test('writer fix step: text only, with the problems or the run error, on the writer model', async () => {
  const base = { prompt: 'a purple kite', code: 'function draw(){}', model: `openrouter::${WRITER}`, maxCalls: 1 };
  const p = await call(refine, { ...base, problems: [PROBLEM] }, { code: 'function draw(ctx,t,w,h){}' });
  assert.equal(p.status, 200); assert.equal(p.out.code, 'function draw(ctx,t,w,h){}'); assert.equal(p.out.apiCalls, 1);
  assert.equal(p.sent[0].model, WRITER);
  const text = JSON.stringify(p.sent[0]);
  assert.ok(text.includes(PROBLEM.fix) && text.includes('purple kite') && !text.includes('image_url'));
  const e = await call(refine, { ...base, runError: 'boom is not defined' }, { code: 'function draw(ctx,t,w,h){}' });
  assert.ok(JSON.stringify(e.sent[0]).includes('boom is not defined'));
  const empty = await call(refine, { ...base, problems: [PROBLEM] }, '');
  assert.equal(empty.sent.length, 1); assert.equal(empty.out.apiCalls, 1); // the loop owns retries
});

// --- Fix step: two problems per round, ignored ones first ---
const P = (part, more = {}) => ({ part, wrong: part + ' is wrong', fix: 'fix ' + part, ...more });

test('fix step: only 2 problems per round, and ignored ones go first', async () => {
  const asked = [];
  const { log, steps } = fakes({ review: async (_f, _b, a) => { asked.push(a); return ok({ problems: [P('new1'), P('new2'), P('new3')], checks: a.map((p, i) => ({ fixed: i === 0, seen: 'still bent' })) }); } });
  const result = await runGraphicsLoop(steps);
  assert.deepEqual(log.write[1].problems, [P('new1'), P('new2')]);
  assert.deepEqual(asked[1], log.write[1].problems);
  assert.deepEqual(log.write[2].problems, [{ ...P('new2'), wrong: 'still bent', again: true }, P('new1')]);
  assert.deepEqual(result.rounds[1].changes, ['did it', 'did it']);
  assert.deepEqual(result.rounds[1].checks.map((c) => c.fixed), [true, false]);
  assert.deepEqual(nextFixes([P('a'), P('b')], [], [P('c')]).map((p) => [p.part, p.again]), [['a', true], ['b', true]]);
});

test('fix step: code that breaks keeps its open problems, so they are still checked later', async () => {
  const { log, steps } = fakes({ render: async (code) => (code === 'code2' ? { error: 'boom' } : { frames: code }) });
  const result = await runGraphicsLoop(steps);
  assert.deepEqual(log.write[2], { code: 'code2', runError: 'boom', problems: [PROBLEM] });
  assert.deepEqual(log.review[1][2], [PROBLEM]);
  assert.equal(result.rounds[2].checks.length, 1);
});

test('the loop goes on while an old problem is open, even if no new one is listed', async () => {
  let n = 0;
  const { steps } = fakes({ review: async (_f, _b, a) => ok(n++ ? { problems: [], checks: a.map(() => ({ fixed: n > 2, seen: '' })) } : { problems: [PROBLEM] }) });
  assert.equal((await runGraphicsLoop(steps)).rounds.length, 3);
});

test('without a blind check step the loop still works and saves the call', async () => {
  const { steps } = fakes(); delete steps.blind;
  assert.equal((await runGraphicsLoop(steps)).calls, 7);
});

test('no clear answer about a fix counts as not fixed; writer statements are matched by number', () => {
  assert.deepEqual(readChecks([{ n: 2, fixed: true, seen: 'ok' }, { n: 1, fixed: 'yes' }], 3).map((c) => c.fixed), [false, true, false]);
  assert.deepEqual(readChecks(undefined, 1), [{ fixed: false, seen: '' }]);
  assert.deepEqual(readChanges('Plan.\n**CHANGED 2:** moved it\nCHANGED 1: made it longer', 3), ['made it longer', 'moved it', '']);
});

test('writer replies: code block, bare code and JSON are read; anything else is refused', () => {
  const code = 'const k = 1;\nfunction draw(ctx,t,w,h){ ctx.fillRect(0,0,k,k); }';
  for (const raw of ['Plan first.\n```js\n' + code + '\n```\nDone.', code, JSON.stringify({ code }), '```json\n' + JSON.stringify({ code }) + '\n```', '```js\nlet other;\n```\nthen\n```javascript\n' + code + '\n```']) assert.equal(extractCode(raw).code.trim(), code);
  for (const raw of ['I cannot draw that.', '```js\n' + code, '{"code":5}', '']) assert.throws(() => extractCode(raw), (e) => e.code === 'invalid_response', raw);
});

test('writer fix route: states its changes; marks repeats; reasoning on, no forced JSON', async () => {
  const r = await call(refine, { prompt: 'a purple kite', code: 'function draw(){}', model: `openrouter::${WRITER}`, maxCalls: 1, runError: 'boom', problems: [P('tail', { again: true }), P('string')] }, 'CHANGED 1: longer tail\n```js\nfunction draw(ctx,t,w,h){}\n```');
  assert.equal(r.status, 200); assert.deepEqual(r.out.changes, ['longer tail', '']);
  const user = r.sent[0].messages[1].content;
  assert.match(user, /boom/); assert.match(user, /1\. STILL NOT FIXED\. tail/); assert.match(user, /\n2\. string/);
  assert.deepEqual(r.sent[0].reasoning, { max_tokens: 4000 }); assert.equal(r.sent[0].response_format, undefined);
});

test('review route: checks what was asked, without the writer claims; several blind checks in one call', async () => {
  const r = await call(review, { ...BLIND, mode: 'review', previous: [P('tail')], changes: ['CLAIM'] }, { problems: [PROBLEM], checks: [{ n: 1, fixed: true, seen: 'long tail' }] });
  assert.deepEqual(r.out.checks, [{ fixed: true, seen: 'long tail' }]);
  assert.ok(JSON.stringify(r.sent[0]).includes('fix tail') && !JSON.stringify(r.sent[0]).includes('CLAIM'));
  const answers = [{ image: 2, subject: 'b', sure: 20 }, { image: 1, subject: 'a', sure: 140 }];
  const b = await call(review, { ...BLIND, images: [SHEET, SHEET] }, { answers });
  assert.deepEqual(b.out.blinds.map((x) => [x.subject, x.sure]), [['a', undefined], ['b', 20]]);
  assert.ok(!JSON.stringify(b.sent[0]).includes('kite'));
  assert.equal((await call(review, { ...BLIND, images: [SHEET, SHEET, SHEET] }, { answers })).status, 502);
  assert.equal((await call(review, { ...BLIND, images: Array(9).fill(SHEET) }, {})).status, 400);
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
  const old = [process.env.OPENROUTER_API_KEY, process.env.OPENROUTER_MODELS]; process.env.OPENROUTER_API_KEY = 'fake-secret'; process.env.OPENROUTER_MODELS = WRITER;
  const line = (o) => new TextEncoder().encode('data: ' + JSON.stringify(o) + '\n\n');
  const run = async (parts, stop, stream = true) => {
    const abort = new AbortController(); let sent;
    const client = providers.createProvider('openrouter', abort.signal, async (_u, init) => { sent = JSON.parse(init.body); return new Response(new ReadableStream({ start(c) { parts.forEach((p) => c.enqueue(p)); if (stop) setTimeout(() => { abort.abort(); c.error(new DOMException('x', 'AbortError')); }, 5); else c.close(); } }), { headers: { 'content-type': 'text/event-stream' } }); });
    const events = []; for await (const e of client.generate({ model: WRITER, messages: [{ role: 'user', content: 'x' }], maxTokens: 5, ...(stream ? { stream } : {}) })) events.push(e);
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

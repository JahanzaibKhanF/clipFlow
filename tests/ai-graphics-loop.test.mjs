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
const { runGraphicsLoop, isFreeModel } = await import(await mod('src/utils/ai/graphicsLoop.ts'));
const review = await import(await mod('app/api/ai/graphics-agent/review/route.ts'));
const refine = await import(await mod('app/api/ai/graphics-agent/refine/route.ts'));

const ok = (value) => ({ ok: true, value, calls: 1 }), fail = (error, extra = {}) => ({ ok: false, error, calls: 1, ...extra });
const PROBLEM = { part: 'left side', wrong: 'It is detached.', fix: 'Join it to the middle.' };
/** Fake steps. Frames are just the code that made them, so the order given to compare is visible. */
function fakes(over = {}) {
  const log = { write: [], blind: [], review: [], compare: [] };
  return { log, steps: {
    write: async (input) => { log.write.push(input); return ok('code' + log.write.length); },
    render: async (code) => ({ frames: code }),
    blind: async (...args) => { log.blind.push(args); return ok({ subject: 'a shape', motion: 'moves', unclear: '' }); },
    review: async (...args) => { log.review.push(args); return ok([PROBLEM]); },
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
  const { log, steps } = fakes({ review: async () => (++n === 1 ? ok([PROBLEM]) : fail('Rate or quota limit reached.')) });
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

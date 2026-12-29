import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Same TS -> ESM (data: URL) loader as the other tests. All model replies here are fake.
const require = createRequire(import.meta.url), cache = new Map();
const data = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function mod(file) {
  file = resolve(file);
  if (cache.has(file)) return cache.get(file);
  let code = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/import ['"]server-only['"];?/g, '');
  for (const m of [...code.matchAll(/from ["']([^"']+)["']/g)]) {
    const target = m[1] === 'ollama' ? data('export class Ollama {abort(){}async list(){return {models:[]}}}') : m[1].startsWith('.') ? await mod(resolve(dirname(file), m[1] + '.ts')) : pathToFileURL(require.resolve(m[1])).href;
    code = code.replace(m[0], 'from ' + JSON.stringify(target));
  }
  const url = data(code); cache.set(file, url); return url;
}
const { createAnimateJob, troubleOf, ERRORS } = await import(await mod('src/utils/ai/animateJob.ts'));
const { FREE_WRITERS, isFreeModel } = await import(await mod('src/utils/ai/graphicsLoop.ts'));
const refine = await import(await mod('app/api/ai/graphics-agent/refine/route.ts'));
const review = await import(await mod('app/api/ai/graphics-agent/review/route.ts'));
const [W1, W2] = FREE_WRITERS, R1 = 'gemini::gemini-3.5-flash-lite', R2 = 'openrouter::particle-ai/particle-1:free', ALL = [...FREE_WRITERS, R1, R2];

/** Fake server and sandbox. `over(path, body, n)` may return a reply; pictures are named after the code. */
function setup({ over = () => undefined, models = ALL, render, saved = [] } = {}) {
  const calls = [], saves = []; let written = 0;
  const reply = (path, body) => {
    if (path !== '/review') return { code: 'c' + ++written, changes: [] };
    return { blind: { blind: { subject: 'sees ' + body.sets[0][0], motion: '', unclear: '' } }, rank: { order: body.sets.map((_, i) => i).reverse(), why: '' }, review: { good: [], problems: [] }, change: { change: { done: true, kept: true, why: 'ok' } } }[body.mode];
  };
  const job = createAnimateJob({
    models: async () => models, random: () => 0.5, wait: async () => {}, load: () => saved, save: (d) => saves.push(d.map((x) => x.code)),
    render: render ?? (async (code) => ({ frames: { look: [code], thumb: 't' + code } })),
    post: async (path, body, signal) => { calls.push({ path, body, model: body.model ?? body.reviewer }); const said = await over(path, body, calls.length, signal); return said ?? { status: 200, data: { ...reply(path, body), apiCalls: 1 } }; },
  });
  return { job, calls, saves, steps: () => calls.map((c) => c.body.mode ?? (c.path ? 'refine' : 'write')) };
}
const BUSY = { status: 502, data: { error: 'gemini request failed (HTTP 503).', code: 'upstream', apiCalls: 1 } };
const DAILY = { status: 429, data: { error: 'Daily free limit of 20 calls reached.', code: 'rate_limit', apiCalls: 0 } };

test('Fast is one drawing and one check; Best is three drawings, a ranking and a review', async () => {
  const fast = setup(); await fast.job.make('x', 'fast', 6);
  assert.deepEqual(fast.steps(), ['write', 'blind']);
  const s = fast.job.get(); assert.equal(s.busy, false); assert.equal(s.error, ''); assert.equal(s.drawings.length, 1);
  assert.equal(s.picked, s.best); assert.equal(s.drawings[0].seconds, 6); assert.equal(s.drawings[0].said, 'sees c1');
  const best = setup(); await best.job.make('x', 'best', 3);
  assert.deepEqual(best.steps(), ['write', 'blind', 'write', 'blind', 'write', 'blind', 'rank', 'review']);
  const b = best.job.get(); assert.equal(b.drawings.length, 3); assert.equal(b.picked, b.best); assert.equal(b.drawings.find((d) => d.id === b.best).code, 'c3');
  assert.ok(best.calls.every((c) => isFreeModel(c.model) && c.body.maxCalls === 1));
});

test('a busy or used-up model is replaced by the next free one, and the user is told', async () => {
  for (const [bad, times, words] of [[BUSY, 2, /is busy. Using/], [DAILY, 1, /today's free limit. Using/]]) {
    const { job, calls } = setup({ over: (p, b) => (b.model === W1 ? bad : undefined) }), seen = new Set();
    job.subscribe(() => seen.add(job.get().notice)); await job.make('x', 'fast', 3);
    assert.equal(calls.filter((c) => c.model === W1).length, times); assert.ok(calls.some((c) => c.model === W2));
    assert.ok([...seen].some((n) => words.test(n)), [...seen].join('|')); assert.equal(job.get().drawings.length, 1); assert.equal(job.get().error, '');
  }
});

test('clear errors: no key, daily limit, busy, broken code, server gone', async () => {
  const none = setup({ models: ['qwen:7b', 'gemini::gemini-4-carbon'] }); await none.job.make('x', 'fast', 3);
  assert.equal(none.job.get().error, ERRORS.key); assert.equal(none.calls.length, 0, 'a paid or local model is never used');
  for (const [bad, message] of [[DAILY, ERRORS.daily], [BUSY, ERRORS.busy], [{ status: 503, data: { error: 'gemini is not configured on this server.', code: 'configuration', apiCalls: 0 } }, ERRORS.key]]) {
    const { job } = setup({ over: () => bad }); await job.make('x', 'fast', 3); assert.equal(job.get().error, message); assert.equal(job.get().busy, false);
  }
  const broken = setup({ render: async () => ({ error: 'oops' }) }); await broken.job.make('x', 'fast', 3);
  assert.equal(broken.job.get().error, ERRORS.code); assert.deepEqual(broken.steps(), ['write', 'refine'], 'one repair is tried');
  const gone = setup({ over: () => { throw new TypeError('fetch failed'); } }); await gone.job.make('x', 'fast', 3); assert.equal(gone.job.get().error, ERRORS.offline);
  assert.equal(troubleOf(502, { error: 'x', debugUpstream: { reason: 'Daily free limit reached (perDay)' } }), 'daily'); assert.equal(troubleOf(502, { code: 'stopped' }), 'slow');
});

test('finished drawings are never lost: writer stops, reviewer fails, a new run, a reload', async () => {
  let writes = 0;
  const stops = setup({ over: (p) => (p === '' && ++writes > 1 ? DAILY : undefined) }); await stops.job.make('x', 'best', 3);
  assert.equal(stops.job.get().drawings.length, 1); assert.equal(stops.job.get().error, '');
  const blind = setup({ over: (p) => (p === '/review' ? BUSY : undefined) }); await blind.job.make('x', 'best', 3);
  assert.equal(blind.job.get().drawings.length, 3); assert.match(blind.job.get().notice, /your drawings are kept/); assert.ok(blind.job.get().picked);
  await blind.job.make('y', 'fast', 3); assert.equal(blind.job.get().drawings.length, 4); assert.equal(blind.job.get().drawings[0].prompt, 'y');
  assert.equal(blind.saves.at(-1).length, 4);
  const again = setup({ saved: blind.job.get().drawings }); assert.equal(again.job.get().drawings.length, 4); assert.equal(again.job.get().picked, blind.job.get().drawings[0].id);
});

test('cancel stops at once, asks nothing more and keeps what is finished', async () => {
  let writes = 0, aborted = false, job;
  const s = setup({ over: (p, b, n, signal) => (p === '' && ++writes === 2 ? new Promise((_, fail) => { signal.addEventListener('abort', () => { aborted = true; fail(new Error('aborted')); }); setTimeout(() => job.cancel(), 5); }) : undefined) });
  job = s.job; await job.make('x', 'best', 3); const asked = s.calls.length;
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(aborted); assert.equal(s.calls.length, asked); assert.equal(job.get().busy, false); assert.equal(job.get().drawings.length, 1);
  assert.equal(job.get().error, ''); assert.match(job.get().notice, /Stopped/);
  await job.make('z', 'fast', 3); assert.equal(job.get().drawings.length, 2, 'a new run works after a cancel');
});

test('the user can pick another drawing while the job goes on', async () => {
  const { job } = setup(); let chosen;
  job.subscribe(() => { const s = job.get(); if (!chosen && s.drawings.length === 2) { chosen = s.drawings[1].id; queueMicrotask(() => job.pick(chosen)); } });
  await job.make('x', 'best', 3); assert.equal(job.get().picked, chosen); assert.notEqual(job.get().best, chosen);
});

test('change: edits the existing code, waits for the user, and says whether it worked', async () => {
  const layer = { id: 'L', code: 'OLD', prompt: 'a ball', seconds: 4 }, { job, calls } = setup();
  await job.change(layer, 'make it blue');
  assert.deepEqual(calls.map((c) => c.path), ['/refine', '/review']);
  assert.deepEqual([calls[0].body.code, calls[0].body.change, calls[0].body.images], ['OLD', 'make it blue', ['OLD']]);
  assert.deepEqual(calls[1].body.sets, [['OLD'], ['c1']]);
  const { change, drawings } = job.get(); assert.equal(change.oldCode, 'OLD'); assert.equal(change.drawing.code, 'c1'); assert.match(change.verdict, /visible/); assert.equal(change.drawing.prompt, 'a ball. make it blue');
  assert.equal(drawings[0].code, 'c1'); job.closeChange(); assert.equal(job.get().change, undefined); assert.equal(job.get().drawings.length, 1, 'refusing keeps the new version in the list');
  const down = setup({ over: () => DAILY }); await down.job.change(layer, 'x'); assert.equal(down.job.get().error, ERRORS.daily); assert.equal(down.job.get().change, undefined);
  const unchecked = setup({ over: (p) => (p === '/review' ? BUSY : undefined) }); await unchecked.job.change(layer, 'x'); assert.match(unchecked.job.get().change.verdict, /could not be checked/); assert.ok(unchecked.job.get().change.drawing);
});

test('routes: a change request reaches the model with the code; the check gets both versions; limits hold', async () => {
  const SET = Array(9).fill('data:image/jpeg;base64,AAAA'), sent = [], realFetch = globalThis.fetch, env = { GEMINI_API_KEY: 'fake-secret', GEMINI_MODELS: 'gemini-4-hydrogen,gemini-3.5-flash-lite', NODE_ENV: 'development', GEMINI_QUOTA_FILE: join(mkdtempSync(join(tmpdir(), 'q-')), 'q.json') }, old = {};
  for (const k in env) { old[k] = process.env[k]; process.env[k] = env[k]; }
  let text = '';
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body); sent.push(JSON.stringify(body)); const out = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }], usageMetadata: {} };
    return String(url).includes('stream') ? new Response('data: ' + JSON.stringify(out) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } }) : Response.json(out);
  };
  const call = async (route, body) => { const r = await route.POST(new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, out: await r.json() }; };
  try {
    text = 'CHANGED 1: blue now\n```js\n// cycle: 1\nfunction draw(ctx,t,w,h){}\n```';
    const base = { prompt: 'a ball', code: 'function draw(){/*old*/}', model: 'gemini::gemini-4-hydrogen' };
    const r = await call(refine, { ...base, change: 'make it blue', images: SET });
    assert.equal(r.status, 200, JSON.stringify(r.out)); assert.deepEqual(r.out.changes, ['blue now']); assert.match(sent[0], /Change the user wants now: make it blue/); assert.match(sent[0], /\/\*old\*\//); assert.match(sent[0], /Make exactly that change/);
    assert.equal((await call(refine, { ...base, change: 'x'.repeat(501) })).status, 400);
    assert.equal((await call(refine, { ...base, model: 'gemini::gemini-4-carbon', change: 'x' })).status, 400);
    text = '{"done":true,"kept":false,"why":"legs moved"}';
    const check = { mode: 'change', reviewer: R1, prompt: 'a ball', change: 'make it blue', sets: [SET, SET] };
    assert.deepEqual((await call(review, check)).out.change, { done: true, kept: false, why: 'legs moved' });
    assert.equal((await call(review, { ...check, change: '' })).status, 400); assert.equal((await call(review, { ...check, sets: [SET] })).status, 400);
    assert.equal(sent.length, 2, 'refused requests never reach the provider');
  } finally { globalThis.fetch = realFetch; for (const k in old) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

test('transparent background: asked for everywhere; a painted backdrop goes back once, then is kept and reported', async () => {
  const draw = (filled) => async (code) => ({ frames: { look: [code], thumb: code, filled: filled(code) } });
  const good = setup({ render: draw((c) => c === 'c1') }); await good.job.make('x', 'fast', 3, 'none');
  assert.deepEqual(good.steps(), ['write', 'refine', 'blind']); assert.match(good.calls[1].body.runError, /must stay transparent/); assert.ok(good.calls.every((c) => c.path === '/refine' || c.body.background === 'none'));
  assert.equal(good.job.get().drawings[0].code, 'c2'); assert.equal(good.job.get().notice, '');
  const stubborn = setup({ render: draw(() => true) }); await stubborn.job.make('x', 'fast', 3, 'none');
  assert.equal(stubborn.job.get().drawings.length, 1); assert.match(stubborn.job.get().notice, /drew a background/);
  const scene = setup({ render: draw(() => true) }); await scene.job.make('x', 'fast', 3); assert.deepEqual(scene.steps(), ['write', 'blind']); assert.equal(scene.calls[0].body.background, 'scene');
});

test('export: temporal layers only for drawn projects and only where the encoder has them; footage stays as it was', async () => {
  const { pickVideoEncoderConfig } = await import(await mod('src/utils/videoCodecSelect.ts')), old = globalThis.VideoEncoder; let layers = true;
  globalThis.VideoEncoder = { isConfigSupported: async (c) => ({ supported: c.hardwareAcceleration === 'prefer-software' && (!c.scalabilityMode || layers) }) };
  try {
    const footage = await pickVideoEncoderConfig(1280, 720, 30), drawn = await pickVideoEncoderConfig(1280, 720, 30, true); layers = false; const without = await pickVideoEncoderConfig(1280, 720, 30, true);
    assert.equal(footage.scalabilityMode, undefined); assert.ok(!footage.drawn); assert.equal(drawn.scalabilityMode, 'L1T2'); assert.equal(drawn.bitrate, footage.bitrate); assert.equal(drawn.codec, footage.codec);
    assert.equal(without.scalabilityMode, undefined); assert.equal(without.hardwareAcceleration, 'prefer-software');
  } finally { globalThis.VideoEncoder = old; }
});

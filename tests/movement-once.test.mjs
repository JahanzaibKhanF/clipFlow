// A movement with a beginning and an end: its length in the code, on the timeline, in the plan, and in what the AIs hear.
// Model replies are fake; the routes, the plan, the job and the 3D worker are the real ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url), cache = new Map(), data = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function mod(file) {
  file = resolve(file); if (cache.has(file)) return cache.get(file);
  let code = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/import ['"]server-only['"];?/g, '');
  for (const m of [...code.matchAll(/from ["']([^"']+)["']/g)]) {
    const target = m[1] === 'ollama' ? data('export class Ollama {abort(){}async list(){return {models:[]}}}') : m[1].startsWith('.') ? await mod(resolve(dirname(file), m[1] + '.ts')) : pathToFileURL(require.resolve(m[1])).href;
    code = code.replace(m[0], 'from ' + JSON.stringify(target));
  }
  const url = data(code); cache.set(file, url); return url;
}
const S = await import(await mod('src/utils/ai/generatedCanvasSandbox.ts')), three = await import(await mod('src/utils/ai/threeSandbox.ts'));
const { onceSeconds, onceLength, markOnce, layerTime, passSeconds, WORKER_SRC } = S;
const { loopPhase } = await import(await mod('app/experiments/graphics-agent/loop.ts')), { cycleTimes } = await import(await mod('src/utils/ai/graphicsLoop.ts'));
const { readPlan, PLANNER_RULES, PLAN_SCHEMA } = await import(await mod('src/utils/ai/assistantPlan.ts')), { createAnimateJob } = await import(await mod('src/utils/ai/animateJob.ts'));
const shared = await import(await mod('app/api/ai/graphics-agent/shared.ts'));
const routes = { '': await import(await mod('app/api/ai/graphics-agent/route.ts')), '/refine': await import(await mod('app/api/ai/graphics-agent/refine/route.ts')), '/review': await import(await mod('app/api/ai/graphics-agent/review/route.ts')) };
const SOLID = 'function build(THREE, w, h) { return {}; }', FLAT = 'function draw(ctx, t, w, h) {}', FREE = 'openrouter::a/b:free', PICTURES = Array(9).fill('data:image/jpeg;base64,AA');

test('the first line of the code says the length; anything else repeats', () => {
  assert.equal(onceSeconds(markOnce(FLAT, 8)), 8); assert.equal(onceSeconds(markOnce(FLAT, 4.5)), 4.5);
  for (const code of [FLAT, `${FLAT}\n// once: 8`, '// once: 2\n' + FLAT, '// once: 99\n' + FLAT, '// once: 8 seconds\n' + FLAT, '// cycle: 3\n' + FLAT, '']) assert.equal(onceSeconds(code), undefined, code);
  assert.equal(markOnce(markOnce(FLAT, 8), 5), '// once: 5\n' + FLAT); assert.equal(markOnce(markOnce(FLAT, 8)), FLAT); assert.equal(markOnce(FLAT), FLAT);
  assert.deepEqual([onceLength(1), onceLength(60), onceLength(7.26), onceLength('8'), onceLength(NaN)], [3, 12, 7.3, undefined, undefined]);
});

test('on the timeline: a repeating drawing is as before; one that plays once is cut when shorter and rests when longer', () => {
  const loop = { code: FLAT, startTime: 1.3, endTime: 20 };
  for (const period of [undefined, 3, 2.5]) for (let t = 0; t < 15; t += 0.137) assert.equal(layerTime({ ...loop, periodSeconds: period }, t), loopPhase(t * 1000, 1300, period ?? 3));
  assert.equal(passSeconds(loop), 3);
  const once = { code: markOnce(FLAT, 8), startTime: 2, endTime: 10, periodSeconds: 3 };
  assert.equal(passSeconds(once), 8); assert.deepEqual([2, 5, 9.5, 10, 14].map((t) => layerTime(once, t)), [0, 3, 7.5, 8, 8], 'after the end the last picture stays');
  // Cut 1.5 s at the left: what remains is shown at the same moment of the video as before.
  const cut = { ...once, startTime: 3.5, movementStart: 1.5 }; for (const t of [3.5, 6, 9.9]) assert.equal(layerTime(cut, t), layerTime(once, t));
  // Pulled out to the left: the first picture waits.
  const early = { ...once, startTime: 1, movementStart: -1 }; assert.deepEqual([1, 1.5, 2, 5].map((t) => layerTime(early, t)), [0, 0, 0, 3]);
});

test('the reviewer sees one pass: the first and the last moment of a movement that plays once', () => {
  const t = cycleTimes(markOnce('// cycle: 1\n' + FLAT, 7)); assert.equal(t.length, 8); assert.deepEqual([t[0], t[7]], [0, 7]); assert.ok(t.every((v, i) => !i || v > t[i - 1]));
  assert.deepEqual(cycleTimes('// cycle: 1\n' + FLAT), [1, 1.125, 1.25, 1.375, 1.5, 1.625, 1.75, 1.875]); assert.equal(cycleTimes(FLAT)[7], 2.625);
});

test('the 3D check for pictures that depend on the order runs over the whole length', async () => {
  const source = three.threeWorkerSource(WORKER_SRC.slice(WORKER_SRC.indexOf('const BLOCK'), WORKER_SRC.indexOf('let ctx')));
  const check = source.match(/async function repeats\(k\)[\s\S]*?\n}/)[0], at = async (k) => { const seen = []; await vm.runInNewContext(`${check}; repeats(${k})`, { pose: (t) => seen.push(+t.toFixed(3)), snapshot: () => new Float32Array(1), Math, Number, Error, RangeError }); return seen; };
  assert.deepEqual(await at(1), [0.7, 1.9, 2.6, 0.7]); assert.deepEqual(await at(4), [2.8, 7.6, 10.4, 2.8]);
});

/** Sends one request to a real route: the reply, and what the model would have been told. */
async function told(path, body, text) {
  const env = { NODE_ENV: 'development', OPENROUTER_API_KEY: 'fake', OPENROUTER_MODELS: 'a/b:free' }, old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]])), real = globalThis.fetch; let sent;
  Object.assign(process.env, env);
  globalThis.fetch = async (_url, init) => { sent = JSON.parse(init.body); return Response.json({ choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: {}, model: 'a/b:free' }); };
  try { const r = await routes[path].POST(new Request('http://localhost:3000/api/ai/graphics-agent' + path, { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, out: await r.json(), system: sent?.messages[0].content, user: JSON.stringify(sent?.messages.slice(1) ?? '') }; }
  finally { globalThis.fetch = real; for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
const fenced = (code) => 'CHANGED 1: it\n```js\n' + code + '\n```';
/** What must not reach a writer whose movement plays once: it would ask for a movement of 3 seconds that repeats. */
const LOOPING = /\bloop|every 3 seconds|t < 3\b|\/ 3\b|update\(3\)|,3,w,h|\(3 if/i;

test('no writer hears about a loop when the movement plays once, and a loop is described as before', async () => {
  for (const [dimension, code] of [[undefined, FLAT], ['3d', SOLID]]) {
    const kinds = { make: ['', { prompt: 'x' }], change: ['/refine', { prompt: 'x', code: markOnce(code, 8), change: 'bluer' }], repair: ['/refine', { prompt: 'x', code: markOnce(code, 8), runError: 'it broke' }],
      fix: ['/refine', { prompt: 'x', code: markOnce(code, 8), problems: [{ part: 'a', wrong: 'b', fix: 'c' }] }], ...(dimension ? { lift: ['/refine', { prompt: 'x', code: markOnce(FLAT, 8), change: 'make it 3D' }] } : {}) };
    for (const [kind, [path, body]] of Object.entries(kinds)) {
      const r = await told(path, { ...body, model: FREE, ...(dimension ? { dimension } : {}), ...(path ? {} : { once: 8 }) }, fenced(code)), name = `${kind} ${dimension ?? 'flat'}`;
      assert.equal(r.status, 200, name + JSON.stringify(r.out)); assert.equal(r.out.code, markOnce(code, 8), name + ': the length stays in the code');
      assert.ok(!LOOPING.test(r.system), `${name}: ${r.system.match(new RegExp('.{50}(?:' + LOOPING.source + ').{50}', 'i'))?.[0]}`); assert.match(r.system, /8 seconds/, name); assert.doesNotMatch(r.user, /once: 8/, 'the writer does not see the mark');
    }
    const loop = await told('', { prompt: 'x', model: FREE, ...(dimension ? { dimension } : {}) }, fenced(code)); assert.match(loop.system, LOOPING); assert.equal(loop.out.code, code);
    assert.equal(shared.timed(loop.system), loop.system);
  }
});

test('a change can give another length, a beginning and an end, or a loop again', async () => {
  const change = (code, once) => told('/refine', { prompt: 'x', model: FREE, code, change: 'do it', ...(once === undefined ? {} : { once }) }, fenced(FLAT));
  const longer = await change(markOnce(FLAT, 5), 10); assert.equal(onceSeconds(longer.out.code), 10); assert.match(longer.user, /over 10 seconds.*plays once over 5 seconds/);
  const begins = await change(FLAT, 8); assert.equal(onceSeconds(begins.out.code), 8); assert.match(begins.user, /repeats every 3 seconds: plan its movement anew/); assert.doesNotMatch(begins.system, LOOPING);
  const again = await change(markOnce(FLAT, 5), 0); assert.equal(again.out.code, FLAT); assert.match(again.user, /must now repeat every 3 seconds/); assert.match(again.system, LOOPING);
  const same = await change(markOnce(FLAT, 5)); assert.equal(onceSeconds(same.out.code), 5); assert.doesNotMatch(same.user, /must now/);
  assert.equal((await change(FLAT, 999)).out.code, markOnce(FLAT, 12), 'never longer than allowed');
});

test('the reviewer does not call a journey a broken loop', async () => {
  const ask = (more) => told('/review', { mode: 'blind', reviewer: FREE, sets: [PICTURES], ...more }, JSON.stringify({ subject: 'a thing', motion: '', unclear: '' }));
  const once = await ask({ once: 8 }); assert.equal(once.status, 200); const said = JSON.stringify(once.system) + once.user; assert.match(said, /plays ONCE for 8 seconds/); assert.doesNotMatch(said, /looping animation/);
  const loop = await ask({}); assert.match(JSON.stringify(loop.system) + loop.user, /looping animation/);
});

test('the planner decides; without a clear "once" the movement repeats', () => {
  const drawing = { ref: 'drawing1', id: 'd', kind: 'drawing', name: 'x', start: 0, end: 5 }, one = (step) => readPlan({ steps: [step] }, [drawing]).steps[0];
  const draw = (more) => one({ kind: 'draw', text: 'x', ...more });
  assert.deepEqual([draw({ movement: 'once' }).seconds, draw({ movement: 'once', seconds: 1 }).seconds, draw({ movement: 'once', seconds: 11 }).seconds], [8, 3, 11]); assert.equal(draw({ movement: 'once' }).movement, 'once');
  for (const movement of [undefined, 'loop', 'ONCE', true, null]) { assert.equal('movement' in draw({ movement }), false); assert.equal(draw({ movement }).seconds, 6); }
  const change = (movement) => one({ kind: 'change', doing: 'change', text: 'x', layer: 'drawing1', movement }); assert.deepEqual([change('once').movement, change('loop').movement, 'movement' in change('x')], ['once', 'loop', false]);
  assert.equal('movement' in one({ kind: 'edit', doing: 'add', text: 'a title', movement: 'once' }), false);
  assert.deepEqual(PLAN_SCHEMA.properties.steps.items.properties.movement.enum, ['loop', 'once']); assert.match(PLANNER_RULES, /"movement":"once" if what the user describes has a beginning and an end/); assert.match(PLANNER_RULES, /between 3 and 12/);
});

test('the job passes the length to every step and leaves repeating drawings as they were', async () => {
  const job = (code) => { const calls = []; return { calls, j: createAnimateJob({ models: async () => ['gemini::gemini-4-hydrogen', 'gemini::gemini-3.5-flash-lite'], random: () => 0.5, wait: async () => {}, render: async (c) => ({ frames: { look: [c], thumb: c, ...(onceSeconds(c) ? { once: onceSeconds(c) } : {}) } }),
    post: async (path, body) => { calls.push([path, body.once]); return { status: 200, data: { apiCalls: 1, code, blind: { subject: 's', motion: '', unclear: '' }, change: { done: true, kept: true, why: '' } } }; } }) }; };
  const a = job(markOnce(FLAT, 8)); await a.j.make('x', 'fast', 8, 'scene', undefined, 8); assert.deepEqual(a.calls, [['', 8], ['/review', 8]]);
  const b = job(FLAT); await b.j.make('x', 'fast', 8); assert.deepEqual(b.calls, [['', undefined], ['/review', undefined]]);
  const c = job(markOnce(FLAT, 5)); await c.j.change({ id: 'l', code: FLAT, seconds: 5 }, 'x', undefined, 5); assert.deepEqual(c.calls, [['/refine', 5], ['/review', 5]]);
  const d = job(FLAT); await d.j.change({ id: 'l', code: markOnce(FLAT, 5), seconds: 5 }, 'x', undefined, 0); assert.deepEqual(d.calls, [['/refine', 0], ['/review', undefined]]);
});

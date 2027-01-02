// 3D drawings: which code counts as 3D, the bundled Three.js, and the worker's isolation. No network.
// Real rendering is checked in Chrome by tests/ai-three.browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

const load = async (file) => import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(await readFile(file, 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64'));
const { isThreeCode, WORKER_SRC, buildIframeSrcDoc } = await load('src/utils/ai/generatedCanvasSandbox.ts');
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
const three = await import(await mod('src/utils/ai/threeSandbox.ts'));
const BLOCK = WORKER_SRC.slice(WORKER_SRC.indexOf('const BLOCK'), WORKER_SRC.indexOf('let ctx'));

test('only code that defines build(THREE, ...) is 3D', () => {
  assert.equal(isThreeCode('function build(THREE, w, h) { return {}; }'), true);
  assert.equal(isThreeCode('const a = 1;\nfunction build ( THREE ) {}'), true);
  assert.equal(isThreeCode('function draw(ctx, t, w, h) {}'), false);
  assert.equal(isThreeCode('// function build(THREE, w, h)\nfunction draw(ctx, t, w, h) {}'), false);
  assert.equal(isThreeCode('/* function build(THREE) */ function draw(ctx) {}'), false);
  assert.equal(isThreeCode('function build(x) {} function draw(ctx) {}'), false);
});

test('the bundled Three.js has the version of package.json and the lock file, and keeps its licence', async () => {
  const pkg = JSON.parse(await readFile('package.json', 'utf8')), lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
  assert.equal(pkg.dependencies.three, three.THREE_VERSION);
  assert.equal(lock.packages['node_modules/three'].version, three.THREE_VERSION);
  const source = await readFile('public' + three.THREE_URL, 'utf8');
  assert.match(source, /var THREE=/); assert.match(source, /Three\.js Authors/); assert.match(source, /SPDX-License-Identifier: MIT/);
  const lib = new Function(source + '\n;return THREE;')();
  assert.equal('0.' + lib.REVISION + '.0', three.THREE_VERSION);
});

test('the 3D frame has the same content policy as the 2D frame', () => {
  const policy = (html) => html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  const doc = buildIframeSrcDoc(640, 360, { worker: three.threeWorkerSource(BLOCK), loadMs: 1, frameMs: 1 });
  assert.equal(policy(doc), policy(buildIframeSrcDoc(640, 360)));
  assert.match(policy(doc), /default-src 'none'.*connect-src 'none'/);
});

function worker(context = null) {
  const posted = [], self = { performance: { now: () => 5 }, setTimeout, setInterval, requestAnimationFrame() {}, postMessage: (m) => posted.push(m) };
  for (const k of ['fetch', 'document', 'window', 'localStorage', 'importScripts', 'Worker', 'indexedDB', 'WebSocket', 'XMLHttpRequest']) self[k] = () => 'leak';
  self.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; } getContext(kind) { return kind === 'webgl2' ? context : {}; } addEventListener() {} };
  self.self = self; vm.createContext(self); vm.runInContext(three.threeWorkerSource(BLOCK), self);
  return { self, posted };
}

test('the 3D worker has no network, page, timers or clock, and texture canvases are limited', () => {
  const { self } = worker();
  for (const k of ['fetch', 'document', 'window', 'localStorage', 'importScripts', 'Worker', 'indexedDB', 'WebSocket', 'XMLHttpRequest', 'setTimeout', 'setInterval', 'requestAnimationFrame']) assert.equal(vm.runInContext(`typeof ${k}`, self), 'undefined', k);
  assert.equal(vm.runInContext('Date.now() + performance.now()', self), 0);
  assert.throws(() => vm.runInContext('new OffscreenCanvas(4096, 10)', self), /at most 2048/);
  assert.throws(() => vm.runInContext('new OffscreenCanvas(10, 10).getContext("webgl2")', self), /2d/);
});

test('without WebGL2 the answer is a clear sentence, marked as not the fault of the code', async () => {
  const { self, posted } = worker();
  self.onmessage({ data: { cmd: 'load', id: 1, w: 640, h: 360, lib: 'var THREE={}', code: 'function build(THREE){}' } }); await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual({ ...posted[0] }, { id: 1, ok: false, error: three.NO_WEBGL, unavailable: true });
});

test('a failed download of Three.js is a clear sentence and is tried again', async (t) => {
  let calls = 0; const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async () => ({ ok: ++calls > 1, text: async () => 'var THREE=1' });
  await assert.rejects(three.threeSource(), { message: three.NO_THREE });
  assert.equal(await three.threeSource(), 'var THREE=1'); await three.threeSource();
  assert.equal(calls, 2);
});

// ---- The way from the words to the code. Model replies are fake; the routes, the plan and the job are the real ones.
const { readPlan, styleOf, withStyle, PLANNER_RULES, PLAN_SCHEMA } = await import(await mod('src/utils/ai/assistantPlan.ts'));
const { createAnimateJob } = await import(await mod('src/utils/ai/animateJob.ts')), { roughCode } = await import(await mod('src/utils/ai/roughCode.ts'));
const shared = await import(await mod('app/api/ai/graphics-agent/shared.ts'));
const routes = { '': await import(await mod('app/api/ai/graphics-agent/route.ts')), '/refine': await import(await mod('app/api/ai/graphics-agent/refine/route.ts')), '/review': await import(await mod('app/api/ai/graphics-agent/review/route.ts')) };
const SOLID = 'function build(THREE, w, h) { return {}; }', FLAT = 'function draw(ctx, t, w, h) {}', FREE = 'openrouter::a/b:free', PICTURES = Array(9).fill('data:image/jpeg;base64,AA');

test('a step is 3D only when the plan says "3d"; everything else stays flat', () => {
  const drawing = { ref: 'drawing1', id: 'd', kind: 'drawing', name: 'x', start: 0, end: 5 };
  const one = (step, layers = []) => readPlan({ steps: [step] }, layers).steps[0];
  assert.equal(one({ kind: 'draw', text: 'x', dimension: '3d' }).dimension, '3d');
  for (const dimension of [undefined, '2d', '3D!', 3, null]) assert.equal('dimension' in one({ kind: 'draw', text: 'x', dimension }), false);
  assert.equal(one({ kind: 'change', doing: 'change', text: 'x', layer: 'drawing1', dimension: '3d' }, [drawing]).dimension, '3d');
  assert.equal('dimension' in one({ kind: 'edit', doing: 'add', text: 'x', dimension: '3d' }), false);
  assert.deepEqual(PLAN_SCHEMA.properties.steps.items.properties.dimension.enum, ['2d', '3d']); assert.match(PLANNER_RULES, /must never need it/);
  for (const dimension of ['2d', '3d']) assert.equal(one({ kind: 'change', doing: 'change', text: 'x', layer: 'drawing1', dimension }, [drawing]).dimension, dimension, 'the style can be switched both ways');
});

test('a planner that forgets the style: real things are 3D, drawings and signs are flat, also with wrong spelling', () => {
  for (const said of ['a tree with honey bee home and a snack in tree', 'car driving in jungel', 'perfume bottle on table', 'draw a horse that runs', 'a 3d logo that turns', 'cartoon look but in 3 d', 'the moon', '']) assert.equal(styleOf(said), '3d', said);
  for (const said of ['a cartoon cat', 'cartton dog runing', 'flat car', 'sketh of a house', 'a skecth of a boat', 'logo for my shop', 'bar chart of sales', 'an icon of a bell', 'a drawing of my house', '2D ball', 'hand drawn flower', 'ilustration of a river']) assert.equal(styleOf(said), '2d', said);
  const plan = withStyle({ steps: [{ kind: 'draw', text: 'x' }, { kind: 'draw', text: 'x', dimension: '2d' }, { kind: 'edit', text: 'x' }] }, 'a river');
  assert.deepEqual(plan.steps.map((s) => s.dimension), ['3d', '2d', undefined]); assert.equal(withStyle(null, 'x'), null);
});

test('the 3D instructions are general and name the limits the sandbox really has', () => {
  const all = [shared.CRAFT_3D, shared.CODE_RULES_3D, shared.CODE_FORMAT_3D, shared.NO_BACKGROUND_3D].join('\n');
  for (const word of ['cat', 'dog', 'fish', 'bird', 'car', 'butterfly', 'person', 'tree', 'planet', 'house', 'robot', 'ball']) assert.ok(!new RegExp(`\\b${word}s?\\b`, 'i').test(all), word);
  const { triangles, objects, lights, shadowLights, texture, textures } = three.THREE_LIMITS;
  for (const said of [`${triangles} triangles`, `${objects} objects`, `${lights} lights, ${shadowLights} of them with castShadow`, `${texture} px`, `${textures} textures`]) assert.ok(all.includes(said), said);
  assert.ok(all.includes(`release ${three.THREE_VERSION.split('.')[1]}`));
});

test('the 3D advice says how glass, different materials and rich colours are made', () => {
  for (const said of [/Glass and window panes seen from outside are dark and reflective/, /told apart at one glance/, /No washed-out surfaces/, /nearly black colour/, /LIB\.environment is the whole light/, /no empty and no dark scenes/, /EVERYTHING else that the request names/, /a free line of sight/, /The ground is the one such a place really has/, /The air is clear/]) assert.match(shared.CRAFT_3D, said);
  assert.doesNotMatch(shared.CRAFT, /LIB/, 'flat drawings hear nothing of it');
});

test('code is found in a reply for both kinds; a 3D drawing in progress has no rough preview', () => {
  const block = (code) => 'Here:\n```js\n' + code + '\n```\n';
  assert.equal(shared.extractCode(block(SOLID)).code, SOLID); assert.equal(shared.extractCode(SOLID).code, SOLID); assert.equal(shared.extractCode(block(FLAT)).code, FLAT);
  assert.throws(() => shared.extractCode(block('const x = 1;'))); assert.equal(roughCode(block('function build(THREE) { const draw = 1; }')), null);
});

/** Sends one request to a real route and returns what the model would have been told. */
async function told(path, body, text) {
  const env = { NODE_ENV: 'development', OPENROUTER_API_KEY: 'fake', OPENROUTER_MODELS: 'a/b:free' }, old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]])), real = globalThis.fetch; let sent;
  Object.assign(process.env, env);
  globalThis.fetch = async (_url, init) => { sent = JSON.parse(init.body); const reply = { choices: [{ delta: { content: text }, message: { content: text }, finish_reason: 'stop' }], usage: {}, model: 'a/b:free' }; return sent.stream ? new Response(`data: ${JSON.stringify(reply)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }) : Response.json(reply); };
  try { const r = await routes[path].POST(new Request('http://localhost:3000/api/ai/graphics-agent' + path, { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, out: await r.json(), said: JSON.stringify(sent?.messages ?? '') }; }
  finally { globalThis.fetch = real; for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
const fenced = (code) => 'CHANGED 1: it\n```js\n' + code + '\n```';

test('writers hear the 3D rules for 3D and only then', async () => {
  const solid = await told('', { prompt: 'x', model: FREE, dimension: '3d', background: 'none' }, fenced(SOLID));
  assert.equal(solid.out.code, SOLID, JSON.stringify(solid.out)); assert.match(solid.said, /function build\(THREE, w, h, LIB\)/); assert.match(solid.said, /no ground, walls, sky/); assert.doesNotMatch(solid.said, /draw\(ctx/);
  const flat = await told('', { prompt: 'x', model: FREE }, fenced(FLAT)); assert.equal(flat.out.code, FLAT); assert.doesNotMatch(flat.said, /THREE/);
  assert.equal((await told('', { prompt: 'x', model: FREE, dimension: '3d' }, fenced(FLAT))).status, 502, 'a flat drawing is no answer to a 3D request');
});

test('changes and repairs of 3D code stay 3D, and a flat drawing can become 3D', async () => {
  const change = await told('/refine', { prompt: 'x', model: FREE, code: SOLID, change: 'bluer' }, fenced(SOLID));
  assert.equal(change.out.code, SOLID, JSON.stringify(change.out)); assert.match(change.said, /Make exactly that change/); assert.match(change.said, /3D animation with Three\.js/); assert.doesNotMatch(change.said, /draw\(ctx|Canvas 2D animation|fillEllipse/);
  const repair = await told('/refine', { prompt: 'x', model: FREE, code: SOLID, runError: 'Too many lights' }, fenced(SOLID)); assert.match(repair.said, /small, careful repair/); assert.match(repair.said, /Three\.js/); assert.doesNotMatch(repair.said, /draw\(ctx|fillEllipse/);
  const lift = await told('/refine', { prompt: 'x', model: FREE, code: FLAT, change: 'make it 3D', dimension: '3d' }, fenced(SOLID)); assert.equal(lift.out.code, SOLID); assert.match(lift.said, /real 3D scene with the change applied/);
  const flat = await told('/refine', { prompt: 'x', model: FREE, code: FLAT, change: 'bluer' }, fenced(FLAT)); assert.equal(flat.out.code, FLAT); assert.doesNotMatch(flat.said, /THREE/);
});

test('the reviewer knows that a moving camera is no fault, and the blind check still hears no request', async () => {
  const text = JSON.stringify({ subject: 'a thing', motion: '', unclear: '' }), ask = (more) => told('/review', { mode: 'blind', reviewer: FREE, sets: [PICTURES], prompt: 'SECRET', ...more }, text);
  const solid = await ask({ dimension: '3d' }); assert.equal(solid.status, 200, JSON.stringify(solid.out)); assert.match(solid.said, /the camera, not a fault/); assert.doesNotMatch(solid.said, /SECRET/);
  assert.doesNotMatch((await ask({})).said, /3D scene/);
});

function job(ports = {}) {
  const calls = [];
  const j = createAnimateJob({ models: async () => ['gemini::gemini-4-hydrogen', 'gemini::gemini-3.5-flash-lite'], random: () => 0.5, wait: async () => {}, render: async (code) => ({ frames: { look: [code], thumb: code } }),
    post: async (path, body) => { calls.push({ path, body }); return { status: 200, data: { apiCalls: 1, code: SOLID, blind: { subject: 's', motion: '', unclear: '' }, change: { done: true, kept: true, why: '' } } }; }, ...ports });
  return { j, calls };
}
test('the job passes 3D to every step, checks the browser before it spends a call, and leaves 2D requests as they were', async () => {
  const a = job(); await a.j.make('x', 'fast', 3, 'scene', '3d'); assert.deepEqual(a.calls.map((c) => [c.path, c.body.dimension]), [['', '3d'], ['/review', '3d']]);
  const b = job(); await b.j.make('x', 'fast', 3); assert.ok(b.calls.length === 2 && b.calls.every((c) => !('dimension' in c.body)));
  const c = job({ no3d: async () => three.NO_WEBGL }); await c.j.make('x', 'fast', 3, 'scene', '3d'); assert.equal(c.calls.length, 0); assert.equal(c.j.get().error, three.NO_WEBGL); assert.equal(c.j.get().busy, false);
  const d = job(); await d.j.change({ id: 'l', code: SOLID, seconds: 3 }, 'bluer'); assert.ok(d.calls.length === 2 && d.calls.every((x) => x.body.dimension === '3d'));
  const e = job(); await e.j.change({ id: 'l', code: FLAT, seconds: 3 }, 'bluer'); assert.ok(e.calls.length === 2 && e.calls.every((x) => !('dimension' in x.body)));
  const f = job({ render: async () => ({ error: three.NO_WEBGL, unavailable: true }) }); await f.j.change({ id: 'l', code: SOLID, seconds: 3 }, 'x'); assert.equal(f.j.get().error, three.NO_WEBGL); assert.equal(f.calls.length, 0);
});

test('the writer, "change it" and the review know the library; flat drawings do not', async () => {
  const { LIBRARY_FILES } = await import(await mod('src/utils/ai/libraryList.ts')), { ABOUT, LIBRARY_3D, MODEL_NAMES, SHOWN, library3d } = await import(await mod('src/utils/ai/libraryPrompt.ts'));
  for (const [name, f] of Object.entries(LIBRARY_FILES)) { assert.match(LIBRARY_3D, new RegExp(`\\b${SHOWN[name] ?? name}\\b`), name); if (f.kind === 'model') assert.ok(name in ABOUT, name + ' needs a description, or an empty one if the name says it all'); }
  // Names that can be misread stand there under their clear name, with what they are for.
  assert.match(LIBRARY_3D, /fallen_leaves \(brown, lying on the ground ONLY, never on a plant\)/); assert.doesNotMatch(LIBRARY_3D, /(?<![_\w])(leaves|person) \(|, leaves,/); for (const said of [/LIB\.copies\("foliage"/, /never a solid, lumpy shape as a crown/, /tree\.hang\(thing, 0\)/, /water \(one large flat plane/]) assert.match(LIBRARY_3D, said);
  // Only what can matter is described: the choice of the planner, what the words name, what the code uses. The rest is there by name.
  const few = library3d(['bird'], 'a sailboat at sunset'); assert.ok(few.length < LIBRARY_3D.length - 700, 'shorter: ' + few.length); for (const n of MODEL_NAMES) assert.match(few, new RegExp(`\\b${n}\\b`), n); assert.match(few, /bird \([^)]*fly/); assert.match(few, /sailboat \([^)]*m/); assert.doesNotMatch(few, /horse \(/);
  const all = shared.withLibrary('x ' + LIBRARY_3D + ' y', undefined, 'z'); assert.equal(all, 'x ' + LIBRARY_3D + ' y', 'nobody chose: everything'); assert.match(shared.withLibrary(LIBRARY_3D, ['nonsense', 7], ''), /There are, in natural size: car_1/);
  assert.deepEqual(readPlan({ steps: [{ kind: 'draw', text: 'x', dimension: '3d', library: ['bird', 'nonsense', 'bird'] }] }, []).steps[0].library, ['bird']); assert.equal(readPlan({ steps: [{ kind: 'draw', text: 'x', dimension: '2d', library: ['bird'] }] }, []).steps[0].library, undefined);
  assert.match(shared.CRAFT_3D, /Natural sizes/); assert.match(shared.CRAFT, /natural sizes/); assert.ok(shared.CRAFT_3D.length < 3100, 'short: ' + shared.CRAFT_3D.length);
  assert.match(LIBRARY_3D, /ONLY when the request asks for fog/); assert.ok(LIBRARY_3D.length < 4000, 'short: ' + LIBRARY_3D.length); assert.match(LIBRARY_3D, /never show one of its models in place of a different thing/);
  const said = [
    await told('', { prompt: 'x', model: FREE, dimension: '3d' }, fenced(SOLID)),
    await told('/refine', { prompt: 'x', code: SOLID, change: 'bluer', model: FREE }, fenced(SOLID)),
    await told('/refine', { prompt: 'x', code: SOLID, problems: [{ part: 'a', wrong: 'b', fix: 'c' }], model: FREE }, fenced(SOLID)),
    await told('/refine', { prompt: 'x', code: FLAT, change: 'make it 3D', dimension: '3d', model: FREE }, fenced(SOLID)),
  ];
  for (const r of said) { assert.equal(r.status, 200, JSON.stringify(r.out)); assert.ok(r.said.includes('LIB.copies(name')); }
  assert.match(said[1].said, /keep its own light and materials/);
  for (const r of [await told('', { prompt: 'x', model: FREE }, fenced(FLAT)), await told('/refine', { prompt: 'x', code: FLAT, change: 'bluer', model: FREE }, fenced(FLAT))]) assert.doesNotMatch(r.said, /LIB/);
  const look = await told('/review', { mode: 'blind', reviewer: FREE, sets: [PICTURES], dimension: '3d' }, '{"subject":"x","motion":"y","unclear":""}'); assert.match(look.said, /ready-made set/); assert.match(look.said, /empty or dark/);
});

test('"make it a cartoon" turns a 3D scene into a flat drawing, and the check knows that everything looks new', async () => {
  const flat = await told('/refine', { prompt: 'x', model: FREE, code: SOLID, change: 'make it a cartoon', dimension: '2d' }, fenced(FLAT));
  assert.equal(flat.out.code, FLAT, JSON.stringify(flat.out)); assert.match(flat.said, /again as a flat Canvas 2D drawing/); assert.doesNotMatch(flat.said, /LIB\./);
  assert.equal((await told('/refine', { prompt: 'x', model: FREE, code: SOLID, change: 'make it a cartoon', dimension: '2d' }, fenced(SOLID))).status, 502, 'still 3D is no answer');
  const a = job(); await a.j.change({ id: 'l', code: SOLID, seconds: 3 }, 'make it a cartoon', '2d'); assert.deepEqual(a.calls.map((c) => [c.body.dimension, c.body.restyled]), [['2d', undefined], [undefined, true]]);
  const b = job(); await b.j.change({ id: 'l', code: FLAT, seconds: 3 }, 'make it look real', '3d'); assert.deepEqual(b.calls.map((c) => [c.body.dimension, c.body.restyled]), [['3d', undefined], ['3d', true]]);
  const c = job(); await c.j.change({ id: 'l', code: FLAT, seconds: 3 }, 'a softer cartoon', '2d'); assert.ok(c.calls.every((x) => !('dimension' in x.body) && !('restyled' in x.body)));
  assert.match((await told('/review', { mode: 'change', reviewer: FREE, prompt: 'x', change: 'a cartoon', restyled: true, sets: [PICTURES, PICTURES] }, '{"done":true,"kept":true,"why":"x"}')).said, /whole new style/);
});

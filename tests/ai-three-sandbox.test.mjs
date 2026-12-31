// 3D drawings: which code counts as 3D, the bundled Three.js, and the worker's isolation. No network.
// Real rendering is checked in Chrome by tests/ai-three.browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const load = async (file) => import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(await readFile(file, 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64'));
const { isThreeCode, WORKER_SRC, buildIframeSrcDoc } = await load('src/utils/ai/generatedCanvasSandbox.ts');
const three = await load('src/utils/ai/threeSandbox.ts');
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

test('without WebGL2 the answer is a clear sentence, marked as not the fault of the code', () => {
  const { self, posted } = worker();
  self.onmessage({ data: { cmd: 'load', id: 1, w: 640, h: 360, lib: 'var THREE={}', code: 'function build(THREE){}' } });
  assert.deepEqual({ ...posted[0] }, { id: 1, ok: false, error: three.NO_WEBGL, unavailable: true });
});

test('a failed download of Three.js is a clear sentence and is tried again', async (t) => {
  let calls = 0; const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async () => ({ ok: ++calls > 1, text: async () => 'var THREE=1' });
  await assert.rejects(three.threeSource(), { message: three.NO_THREE });
  assert.equal(await three.threeSource(), 'var THREE=1'); await three.threeSource();
  assert.equal(calls, 2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

// generatedCanvasSandbox.ts (Milestone 3) is the shared sandbox promoted from
// app/experiments/graphics-agent/sandbox.ts (Milestone 1/2) so a generated-canvas
// layer on the real editor timeline gets the exact same isolation. It has no external
// imports, so it transpiles directly like loop.ts's test does.
const code = ts.transpileModule(
  await readFile('src/utils/ai/generatedCanvasSandbox.ts', 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
).outputText;
const { WORKER_SRC, buildIframeSrcDoc } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

// Condition (Milestone 3 approval): "Model code must never run in the editor's own
// page or origin... Add a test that model code in the sandbox cannot reach document,
// localStorage, fetch, or the parent page." This runs the REAL WORKER_SRC string (not
// a reimplementation) inside a vm context standing in for the Worker's global scope
// (self === globalThis in a real Worker), with those APIs pre-populated so stripping
// them is actually exercised, then loads a "draw" function — the same position model
// code is in — and proves it observes them as undefined rather than throwing or
// leaking a real reference.
function buildWorkerContext() {
  const leaked = {};
  const sandbox = {
    fetch: () => { throw new Error('should never be called'); },
    XMLHttpRequest: function () {},
    WebSocket: function () {},
    document: { createElement: () => ({}) },
    localStorage: { getItem: () => null },
    sessionStorage: { getItem: () => null },
    window: {},
    importScripts: () => {},
    indexedDB: {},
    caches: {},
    Worker: function () {},
    SharedWorker: function () {},
    BroadcastChannel: function () {},
    WebTransport: function () {},
    OffscreenCanvas: function (w, h) {
      return {
        width: w, height: h,
        getContext: () => ({
          save() {}, restore() {}, setTransform() {}, clearRect() {},
        }),
        transferToImageBitmap: () => ({ __fakeBitmap: true }),
      };
    },
    postMessage: (msg) => { leaked.posted = leaked.posted ?? []; leaked.posted.push(msg); },
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  return { sandbox, leaked };
}

test('WORKER_SRC strips fetch/document/localStorage/window/etc. from its own global scope', () => {
  const { sandbox } = buildWorkerContext();
  vm.runInContext(WORKER_SRC, sandbox);
  for (const key of ['fetch', 'document', 'localStorage', 'sessionStorage', 'window', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker', 'BroadcastChannel', 'WebTransport']) {
    assert.equal(sandbox[key], undefined, `expected ${key} to be stripped`);
  }
});

test('model ("draw") code loaded into the sandbox observes document/localStorage/fetch/window as undefined, not a real reference', () => {
  const { sandbox, leaked } = buildWorkerContext();
  vm.runInContext(WORKER_SRC, sandbox);

  const modelCode = `
    function draw(ctx, t, w, h) {
      self.postMessage({
        observed: {
          doc: typeof document,
          ls: typeof localStorage,
          fe: typeof fetch,
          win: typeof window,
          ws: typeof WebSocket,
        },
      });
    }
  `;
  sandbox.onmessage({ data: { cmd: 'load', id: 1, w: 10, h: 10, code: modelCode } });
  sandbox.onmessage({ data: { cmd: 'render', id: 2, t: 0 } });

  const withObserved = leaked.posted?.find(m => m.observed);
  const observed = withObserved?.observed ?? {};
  assert.equal(observed.doc, 'undefined');
  assert.equal(observed.ls, 'undefined');
  assert.equal(observed.fe, 'undefined');
  assert.equal(observed.win, 'undefined');
  assert.equal(observed.ws, 'undefined');
});

test('model code cannot reach the parent page: no reference to it exists anywhere in the sandbox global scope', () => {
  const { sandbox } = buildWorkerContext();
  vm.runInContext(WORKER_SRC, sandbox);
  // A Worker's global scope has no `parent`/`top`/`opener` at all (those are
  // window-only) — assert the worker script never introduces one itself.
  assert.equal(sandbox.parent, undefined);
  assert.equal(sandbox.top, undefined);
  assert.equal(sandbox.opener, undefined);
});

test('buildIframeSrcDoc embeds a network-blocking CSP and the requested canvas size', () => {
  const html = buildIframeSrcDoc(800, 450);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /var W = 800, H = 450/);
});

test('buildIframeSrcDoc clamps non-finite/invalid dimensions instead of templating garbage into the page', () => {
  const html = buildIframeSrcDoc(NaN, -5);
  assert.match(html, /var W = 640, H = 1/);
});

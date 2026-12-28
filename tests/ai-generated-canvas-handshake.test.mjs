// Handshake between GeneratedCanvasSandbox and its iframe: ready -> load -> render -> frame.
// The host class, the srcdoc script and WORKER_SRC are the REAL sources. Node has no
// iframe, Worker or OffscreenCanvas, so those are stand-ins here; the stand-in iframe
// reproduces the browser behaviour that matters: until srcdoc has loaded, posted
// messages go to about:blank and are lost. The same flow in real Chrome is covered by
// tests/ai-generated-canvas.browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(
  await readFile(new URL('../src/utils/ai/generatedCanvasSandbox.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
).outputText;
const { GeneratedCanvasSandbox } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const GOOD = 'function draw(ctx, t, w, h) { ctx.fillRect(0, 0, w, h); }';

function fakeWorkerClass(blobs) {
  return class {
    constructor(url) {
      const scope = {
        OffscreenCanvas: function (w, h) {
          return {
            getContext: () => ({ save() {}, restore() {}, setTransform() {}, clearRect() {}, fillRect() {} }),
            transferToImageBitmap: () => ({ width: w, height: h, close() {} }),
          };
        },
        postMessage: (data) => setTimeout(() => { if (!this.dead) this.onmessage?.({ data }); }, 0),
      };
      scope.self = scope;
      vm.runInNewContext(blobs.get(url), scope);
      this.scope = scope;
    }
    postMessage(data) { setTimeout(() => { if (!this.dead) this.scope.onmessage({ data }); }, 0); }
    terminate() { this.dead = true; }
  };
}

function installBrowser(t, { loads = true } = {}) {
  const hostListeners = new Set();
  const iframes = [];
  const errors = [];

  function createIframe() {
    const frameListeners = [];
    const frame = {
      style: {}, attached: false, lost: [], setAttribute() {},
      contentWindow: {
        postMessage(data) {
          setTimeout(() => {
            if (!frameListeners.length) { frame.lost.push(data); return; }
            for (const fn of frameListeners) fn({ data });
          }, 0);
        },
      },
      start() { // srcdoc navigation finishes well after appendChild returns
        if (!frame.attached) return;
        const blobs = new Map();
        const window = {
          addEventListener: (_type, fn) => frameListeners.push(fn),
          parent: {
            postMessage: (data) => setTimeout(() => {
              for (const fn of [...hostListeners]) fn({ data, source: frame.contentWindow });
            }, 0),
          },
        };
        vm.runInNewContext(frame.srcdoc.match(/<script>([\s\S]*)<\/script>/)[1], {
          window, setTimeout, clearTimeout,
          Blob: class { constructor(parts) { this.text = parts.join(''); } },
          URL: { createObjectURL: (b) => { const u = `blob:${blobs.size}`; blobs.set(u, b.text); return u; }, revokeObjectURL() {} },
          Worker: fakeWorkerClass(blobs),
        });
      },
      remove() { frame.attached = false; frameListeners.length = 0; },
    };
    iframes.push(frame);
    return frame;
  }

  const saved = { document: globalThis.document, window: globalThis.window, error: console.error };
  globalThis.document = {
    createElement: createIframe,
    body: { appendChild(f) { f.attached = true; if (loads) setTimeout(() => f.start(), 20); } },
  };
  globalThis.window = {
    addEventListener: (_t, fn) => hostListeners.add(fn),
    removeEventListener: (_t, fn) => hostListeners.delete(fn),
  };
  console.error = (...args) => errors.push(args.join(' '));
  t.after(() => { globalThis.document = saved.document; globalThis.window = saved.window; console.error = saved.error; });
  return { iframes, errors, hostListeners };
}

test('ready -> load -> render returns a frame even though load() is called before the iframe has loaded', async (t) => {
  const { iframes, errors } = installBrowser(t);
  const sandbox = new GeneratedCanvasSandbox(320, 180);
  assert.equal((await sandbox.load(GOOD)).ok, true);
  const frame = await sandbox.render(0.5);
  assert.equal(frame.ok, true);
  assert.deepEqual([frame.bmp.width, frame.bmp.height], [320, 180]);
  assert.deepEqual(iframes[0].lost, [], 'no message may be posted before the iframe is listening');
  assert.deepEqual(errors, []);
  sandbox.dispose();
});

test('StrictMode mount -> unmount -> mount: the second sandbox renders, the first settles silently', async (t) => {
  const { iframes, errors, hostListeners } = installBrowser(t);
  const first = new GeneratedCanvasSandbox(320, 180);
  const firstLoad = first.load(GOOD);
  first.dispose();
  const second = new GeneratedCanvasSandbox(320, 180);
  const secondLoad = second.load(GOOD);

  assert.equal((await firstLoad).ok, false);
  assert.equal((await secondLoad).ok, true);
  assert.equal((await second.render(0)).ok, true);
  assert.equal(iframes[0].attached, false);
  assert.equal(hostListeners.size, 1, 'the disposed sandbox must not leave a listener behind');
  assert.deepEqual(errors, [], 'a normal unmount is not an error');
  second.dispose();
});

test('a ready message from any window other than the sandbox iframe is ignored', async (t) => {
  const { iframes, hostListeners } = installBrowser(t, { loads: false });
  const sandbox = new GeneratedCanvasSandbox(10, 10);
  let settled = false;
  const load = sandbox.load(GOOD).then(() => { settled = true; });
  for (const fn of hostListeners) fn({ data: { ready: true }, source: {} });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(settled, false);
  assert.deepEqual(iframes[0].lost, []);
  sandbox.dispose();
  await load;
});

test('an iframe that never becomes ready fails with exactly one console error', async (t) => {
  const { errors } = installBrowser(t, { loads: false });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sandbox = new GeneratedCanvasSandbox(10, 10);
  const load = sandbox.load(GOOD);
  t.mock.timers.tick(10000);
  assert.equal((await load).ok, false);
  assert.equal((await sandbox.render(0)).ok, false);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\[generated-canvas\] Sandbox load failed: .*ready/);
  sandbox.dispose();
});

test('code that throws on every frame logs one console error, not one per frame', async (t) => {
  const { errors } = installBrowser(t);
  const sandbox = new GeneratedCanvasSandbox(10, 10);
  assert.equal((await sandbox.load('function draw() { throw new Error("boom"); }')).ok, true);
  for (let i = 0; i < 3; i++) assert.equal((await sandbox.render(i)).ok, false);
  assert.deepEqual(errors, ['[generated-canvas] Sandbox render failed: boom']);
  sandbox.dispose();
});

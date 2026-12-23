import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Condition (Milestone 3 approval): "Close every replaced or unused ImageBitmap
// (.close()) in the preview cache and in the export loop. No leaks." Both
// CompositorCanvas.tsx (preview) and webCodecsRender.ts (export) go through this
// one shared class — tested directly here with a fake bitmap that counts its own
// close() calls, so a leak or a double-close would show up as a wrong count.
const code = ts.transpileModule(
  await readFile('src/utils/ai/generatedCanvasBitmapCache.ts', 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
).outputText;
const { GeneratedCanvasBitmapCache } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

function fakeBitmap() {
  const bmp = { closed: 0 };
  bmp.close = () => { bmp.closed += 1; };
  return bmp;
}

test('get() returns null for an id that was never set', () => {
  const cache = new GeneratedCanvasBitmapCache();
  assert.equal(cache.get('missing'), null);
});

test('set() closes the previously cached bitmap exactly once when replaced', () => {
  const cache = new GeneratedCanvasBitmapCache();
  const first = fakeBitmap(), second = fakeBitmap();
  cache.set('gc-1', first);
  cache.set('gc-1', second);
  assert.equal(first.closed, 1);
  assert.equal(second.closed, 0);
  assert.equal(cache.get('gc-1'), second);
});

test('set() does not close anything on the very first assignment', () => {
  const cache = new GeneratedCanvasBitmapCache();
  const bmp = fakeBitmap();
  cache.set('gc-1', bmp);
  assert.equal(bmp.closed, 0);
});

test('delete() closes and removes the bitmap for that id only', () => {
  const cache = new GeneratedCanvasBitmapCache();
  const a = fakeBitmap(), b = fakeBitmap();
  cache.set('gc-a', a); cache.set('gc-b', b);
  cache.delete('gc-a');
  assert.equal(a.closed, 1);
  assert.equal(b.closed, 0);
  assert.equal(cache.has('gc-a'), false);
  assert.equal(cache.has('gc-b'), true);
});

test('disposeAll() closes every cached bitmap exactly once and clears the cache', () => {
  const cache = new GeneratedCanvasBitmapCache();
  const a = fakeBitmap(), b = fakeBitmap();
  cache.set('gc-a', a); cache.set('gc-b', b);
  cache.disposeAll();
  assert.equal(a.closed, 1);
  assert.equal(b.closed, 1);
  assert.equal(cache.has('gc-a'), false);
  assert.equal(cache.has('gc-b'), false);
});

test('a never-set id survives disposeAll() without error (no spurious close on null)', () => {
  const cache = new GeneratedCanvasBitmapCache();
  assert.doesNotThrow(() => { cache.delete('never-existed'); cache.disposeAll(); });
});

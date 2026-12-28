import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// generatedCanvasHandoff.ts has no external imports besides a type-only import
// (erased by the transpiler), so it transpiles directly.
const code = ts.transpileModule(
  await readFile('src/utils/ai/generatedCanvasHandoff.ts', 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
).outputText;
const { restoreGeneratedCanvases, mergeHandoff, fitToComposition, writePendingHandoff, readPendingHandoff, clearPendingHandoff } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const layer = { id: 'gc-1', code: 'function draw(){}', x: 0, y: 0, width: 100, height: 100, startTime: 0, endTime: 5 };

test('mergeHandoff appends the pending layer once', () => {
  assert.deepEqual(mergeHandoff([], layer), [layer]);
});

test('mergeHandoff is a no-op when there is nothing pending', () => {
  const current = [layer];
  assert.equal(mergeHandoff(current, null), current);
});

test('mergeHandoff never duplicates — re-applying the same pending layer by id is a no-op', () => {
  const current = [layer];
  const result = mergeHandoff(current, layer);
  assert.equal(result, current);
  assert.equal(result.length, 1);
});

test('restoreGeneratedCanvases defaults to [] for an old project with no saved field', () => {
  assert.deepEqual(restoreGeneratedCanvases({}), []);
});

test('restoreGeneratedCanvases returns the saved array when present', () => {
  assert.deepEqual(restoreGeneratedCanvases({ generatedCanvases: [layer] }), [layer]);
});

// Condition (Milestone 3 approval): "The 'Add to timeline' handoff must insert the
// layer only AFTER the editor's saved project has finished restoring, so autosave
// restore cannot overwrite it." These two tests demonstrate the actual ordering
// contract ClipFlowApp.tsx's EditorWithSetup relies on: restore must run BEFORE the
// handoff merges, because restore sets the array wholesale (it has no concept of
// "preserve whatever's already there") while the handoff always builds on top of
// whatever is already present.
test('ordering contract: restore-then-handoff preserves the handed-off layer', () => {
  const savedProjectJson = { generatedCanvases: [] }; // old project, no generated-canvas layers saved
  let state = restoreGeneratedCanvases(savedProjectJson); // step 1: restore (what EditorWithSetup's hydrate effect does)
  state = mergeHandoff(state, layer); // step 2: handoff (a LATER effect, gated on `restored`)
  assert.deepEqual(state, [layer]);
});

test('ordering contract: the reverse order (handoff-then-restore) is the exact bug condition 2 forbids — restore silently wipes the handed-off layer', () => {
  const savedProjectJson = { generatedCanvases: [] };
  let state = mergeHandoff([], layer); // handoff applied first (wrong order)
  state = restoreGeneratedCanvases(savedProjectJson); // restore then overwrites it wholesale
  assert.deepEqual(state, []); // the layer is gone — this is why the real code must never do this
});

const box = ({ x, y, width, height }) => ({ x, y, width, height });
const wide = { ...layer, width: 640, height: 360 };

test('fitToComposition fills a composition of the same aspect ratio', () => {
  assert.deepEqual(box(fitToComposition(wide, 1280, 720)), { x: 0, y: 0, width: 1280, height: 720 });
});

test('fitToComposition centres and keeps the aspect ratio when the composition differs, scaling down if needed', () => {
  assert.deepEqual(box(fitToComposition(wide, 720, 1280)), { x: 0, y: 438, width: 720, height: 405 });
  assert.deepEqual(box(fitToComposition(wide, 720, 720)), { x: 0, y: 158, width: 720, height: 405 });
  assert.deepEqual(box(fitToComposition(wide, 320, 180)), { x: 0, y: 0, width: 320, height: 180 });
  assert.deepEqual(box(fitToComposition({ ...wide, width: 100, height: 200 }, 1280, 720)), { x: 460, y: 0, width: 360, height: 720 });
});

test('fitToComposition changes only geometry and leaves a layer with unusable dimensions alone', () => {
  const fitted = fitToComposition(wide, 1280, 720);
  assert.deepEqual({ ...fitted, ...box(wide) }, wide);
  const broken = { ...wide, width: 0, height: 0 };
  assert.equal(fitToComposition(broken, 1280, 720), broken);
});

test('reading the pending handoff keeps it until it is explicitly cleared', (t) => {
  const store = new Map();
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
  } });
  t.after(() => { if (saved) Object.defineProperty(globalThis, 'sessionStorage', saved); else delete globalThis.sessionStorage; });
  writePendingHandoff(layer);
  assert.deepEqual(readPendingHandoff(), layer);
  assert.deepEqual(readPendingHandoff(), layer);
  clearPendingHandoff();
  assert.equal(readPendingHandoff(), null);
});

test('the authoring size survives fitting and a save/load round trip', () => {
  const saved = { generatedCanvases: [fitToComposition({ ...wide, authorWidth: 640, authorHeight: 360 }, 1280, 720)] };
  const [restored] = restoreGeneratedCanvases(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual([restored.authorWidth, restored.authorHeight, restored.width, restored.height], [640, 360, 1280, 720]);
});

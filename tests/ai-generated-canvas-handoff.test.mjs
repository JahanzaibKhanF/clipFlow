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
const { restoreGeneratedCanvases, mergeHandoff } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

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

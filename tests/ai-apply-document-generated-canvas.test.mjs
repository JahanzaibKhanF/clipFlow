import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Condition (Milestone 3 approval): "applyAiDocument and the AI Director stay blind
// to this layer type and must never delete it." mergeAiDocument is the exact merge
// useAppContext.tsx's applyAiDocument uses — this proves the CURRENT
// generatedCanvases value always survives an AI-plan apply, regardless of what (or
// how little) the plan itself contains.
const code = ts.transpileModule(
  await readFile('src/utils/ai/applyAiDocument.ts', 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
).outputText;
const { mergeAiDocument } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const editorDoc = {
  clips: [], texts: [{ id: 't1' }], images: [], blurs: [], shapes: [], brushes: [],
  audio: [], effects: [], layerOrder: [], totalTime: 10,
};

test('mergeAiDocument preserves the CURRENT generatedCanvases array untouched', () => {
  const current = [{ id: 'gc1', code: 'function draw(){}', x: 0, y: 0, width: 100, height: 100, startTime: 0, endTime: 10 }];
  const result = mergeAiDocument(editorDoc, current);
  assert.equal(result.generatedCanvases, current); // same reference — never cloned/rebuilt/dropped
  assert.deepEqual(result.texts, editorDoc.texts);
  assert.equal(result.totalTime, 10);
});

test('mergeAiDocument never invents generatedCanvases from the AI plan, even if the plan object happens to carry a same-named field', () => {
  const maliciousPlan = { ...editorDoc, generatedCanvases: [{ id: 'should-be-ignored' }] };
  const current = [{ id: 'real-layer' }];
  const result = mergeAiDocument(maliciousPlan, current);
  assert.deepEqual(result.generatedCanvases, current);
});

test('mergeAiDocument preserves an EMPTY current array as empty, not undefined', () => {
  const result = mergeAiDocument(editorDoc, []);
  assert.deepEqual(result.generatedCanvases, []);
});

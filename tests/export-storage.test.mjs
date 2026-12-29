import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
const source = (await readFile(new URL('../src/utils/recentVideosStore.ts', import.meta.url), 'utf8')).replace(/^import .*formatVideoSize.*$/m, 'const formatVideoSize = (n) => n + " B";');
const { exportsToRemove, storageState, lowStorageText, MAX_EXPORTS } = await import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText).toString('base64'));

test('only the exports beyond the last five have to go, the oldest ones', () => {
  assert.equal(MAX_EXPORTS, 5); assert.deepEqual(exportsToRemove(['d', 'c', 'b', 'a']), []); assert.deepEqual(exportsToRemove(['e', 'd', 'c', 'b', 'a']), ['a']); assert.deepEqual(exportsToRemove(['g', 'f', 'e', 'd', 'c', 'b', 'a']), ['c', 'b', 'a']);
});
test('low space is less than 500 MB left or more than 90 % used; an unknown size is no warning', () => {
  const GB = 1024 ** 3; assert.equal(storageState({ usage: 1 * GB, quota: 10 * GB }).low, false); assert.equal(storageState({ usage: 9.2 * GB, quota: 10 * GB }).low, true); assert.equal(storageState({ usage: .1 * GB, quota: .5 * GB }).low, true); assert.equal(storageState({}), null); assert.equal(storageState(null), null);
  assert.match(lowStorageText({ usage: 12, quota: 10, low: true }), /: 0 B left/);
});

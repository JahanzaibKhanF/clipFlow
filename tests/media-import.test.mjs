import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Files the user adds: what they are and where they go. The import itself runs in tests/simple-view.browser.mjs (files).
const load = async (file) => import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64'));
const { mediaKind, fitInside, placeMusic } = await load('src/utils/mediaKind.ts'), { compositionSize } = await load('src/utils/aspectRatios.ts');

test('the kind of a file comes from its type, and from its name when the type is missing', () => {
  const kinds = [['a.mp3', 'audio/mpeg', 'audio'], ['a.bin', 'image/png', 'image'], ['A.MP4', '', 'video'], ['song.M4A', '', 'audio'], ['logo.svg', '', 'image'], ['notes.txt', 'text/plain', 'other'], ['noname', '', 'other']];
  for (const [name, type, kind] of kinds) assert.equal(mediaKind({ name, type }), kind, name);
});
test('a picture is seen whole and in the middle', () => {
  assert.deepEqual(fitInside(1080, 1920, { width: 1280, height: 720 }), { scale: 0.375, x: 437.5, y: 0 });
  assert.equal(fitInside(100, 50, { width: 1280, height: 720 }, 0.6, 1).scale, 1, 'a small picture is not blown up');
  assert.equal(fitInside(4000, 1000, { width: 1000, height: 1000 }, 0.6, 1).scale, 0.15);
});
test('music is never longer than the video, and follows other music', () => {
  assert.deepEqual(placeMusic(180, 0, 6), { start: 0, end: 6 }); assert.deepEqual(placeMusic(2, 0, 6), { start: 0, end: 2 }); assert.deepEqual(placeMusic(180, 2, 6), { start: 2, end: 6 });
  assert.deepEqual(placeMusic(180, 6, 6), { start: 0, end: 6 }, 'no room left: together with the other music');
  assert.deepEqual(placeMusic(30, 0, 0), { start: 0, end: 30 }, 'nothing else there: all of it');
});
test('the first video decides the size in the chosen shape', () => {
  assert.deepEqual(compositionSize('original', { width: 360, height: 640 }), { width: 360, height: 640 }); assert.deepEqual(compositionSize('16:9', { width: 1080, height: 1920 }), { width: 1080, height: 608 });
  assert.deepEqual(compositionSize('9:16', { width: 0, height: 0 }), { width: 1280, height: 2276 });
});
test('a frame of one colour is no picture of a project', async () => {
  const source = (await readFile('src/hooks/useProjectPictures.ts', 'utf8')).match(/export function isBlank[\s\S]*?\n}/)[0];
  const { isBlank } = await import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64'));
  assert.equal(isBlank([0, 0, 0, 255, 5, 5, 5, 255]), true); assert.equal(isBlank([0, 0, 0, 255, 0, 0, 0, 255, 0, 90, 0, 255]), false);
});

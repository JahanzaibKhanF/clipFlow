// The animation while the AI works: colours, words, pixels, and when it gives way to the real picture. No browser, no model calls.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
const load = async (file) => import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64'));
const { LEVELS, QUIET, createMaking, fillCells, levelAt, makingWords, readColors, rgb } = await load('src/utils/ai/making.ts');

test('only real, different colours are used, and never fewer than three', () => {
  assert.deepEqual(readColors(['#2F6B3A', 'aabbcc', '#fff', 'green', '#2f6b3a']), ['#2f6b3a', '#aabbcc', '#ffffff']); assert.equal(readColors(['#111111', '#222222']), undefined);
  for (const bad of [undefined, 'red', [1, null, {}], ['red', 'url(x)', '#12']]) assert.equal(readColors(bad), undefined); assert.equal(readColors(Array.from({ length: 9 }, (_, i) => `#00000${i}`)).length, 5); assert.ok(readColors(QUIET));
});

test('the words are plain and have no number', () => {
  const at = (kind, step, label, stage) => makingWords({ kind, step, label, writing: stage ? [{ stage }] : [] });
  const all = [at('make', 'draw', 'Drawing…', 'waiting'), at('make', 'draw', 'Drawing…', 'writing'), at('make', 'look', 'x'), at('make', 'fix', 'Repairing the code…', 'writing'), at('change', 'fix', 'Changing the drawing…', 'thinking'), at('change', 'fix', 'Changing the drawing…', 'writing')];
  assert.deepEqual(all, ['Planning the scene', 'Building the scene', 'Checking the picture', 'Finishing the details', 'Planning the change', 'Changing the picture']); for (const w of all) assert.doesNotMatch(w, /\d|%|code/i);
});

test('pixels: in the given colours, slowly moving, finer with time, see-through only over a picture, gone at the end', () => {
  const [w, h] = [48, 27], cells = (t, colors, more) => { const d = new Uint8ClampedArray(w * h * 4); fillCells(d, w, h, t, colors.map(rgb), more); return d; };
  const mean = (d, c) => { let n = 0; for (let i = c; i < d.length; i += 4) n += d[i]; return n / (w * h); }, apart = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
  const green = cells(3, ['#123a1c', '#2f8f45', '#a5d86a']), sand = cells(3, ['#1d5f8a', '#58b7d6', '#f2d9a0']); assert.ok(mean(green, 1) > mean(green, 2) * 1.5); assert.ok(mean(sand, 2) > mean(green, 2) * 1.5, 'another request looks different');
  assert.deepEqual(cells(3, QUIET), cells(3, QUIET)); const step = apart(cells(3, QUIET), cells(3.083, QUIET)), long = apart(cells(3, QUIET), cells(9, QUIET)); assert.ok(step > 0 && step < 3, 'soft: ' + step); assert.ok(long > step * 3);
  assert.ok(green.every((v, i) => i % 4 !== 3 || v === 255)); const over = cells(3, QUIET, { over: true }); assert.ok(mean(over, 3) > 60 && mean(over, 3) < 190);
  const gone = [0.01, 0.3, 0.6, 1].map((g) => mean(cells(3, QUIET, { gone: g }), 3)); assert.ok(gone[0] > 200 && gone[3] < 2 && gone.every((v, i) => !i || v < gone[i - 1]), gone.join());
  assert.deepEqual([0, 8, 21, 50, 1000].map((s) => levelAt(s).level), [0, 1, 2, 3, 4]); assert.equal(levelAt(1).next, 0); assert.ok(levelAt(6).next > 0.5); assert.equal(levelAt(1000).next, 0); assert.ok(LEVELS.every((n, i) => !i || n > LEVELS[i - 1]));
});

test('it stays until the first picture of exactly this drawing, and a picture that never comes holds nothing up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); let played = 0; const m = createMaking(() => 0), play = () => played++;
  m.begin(false, 'a'); assert.deepEqual([m.get().phase, m.get().colors], ['on', QUIET]); m.begin(true, 'b', ['#111111', '#222222', '#333333']); assert.deepEqual([m.get().over, m.get().words, m.get().colors.length], [false, 'b', 3], 'the plan only brings the colours');
  m.ready('1', 'code', play); m.end(); assert.equal(m.get().phase, 'on', 'it waits for the picture'); m.shown('1', 'old code'); m.shown('2', 'code'); assert.equal(played, 0);
  m.shown('1', 'code'); assert.deepEqual([played, m.get().phase], [1, 'end']); m.shown('1', 'code'); assert.equal(played, 1); t.mock.timers.tick(2000); assert.equal(m.get().phase, 'off');
  m.ready('1', 'never', play); t.mock.timers.tick(8001); assert.equal(played, 2); m.begin(true, 'c'); assert.equal(m.get().over, true); m.end(); assert.equal(m.get().phase, 'end'); m.begin(false, 'd'); t.mock.timers.tick(5000); assert.equal(m.get().phase, 'on', 'a new one is not switched off by the last'); m.end(); m.end(); t.mock.timers.tick(2000); assert.equal(m.get().phase, 'off');
});

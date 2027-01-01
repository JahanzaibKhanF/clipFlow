// The frames of drawings in the live preview: drawn ahead, kept, limited, sharp when paused. Fake drawings, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const code = ts.transpileModule(await readFile('src/utils/ai/previewFrames.ts', 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { PreviewFrames, GRID, BUDGET, PLAY_EDGES } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const flush = () => new Promise((r) => setImmediate(r));
const layer = (more = {}) => { const l = { id: 'a', code: 'x', width: 1280, height: 720, start: 0, end: 9, pass: 3, repeats: true, three: true, ready: true, ...more }; return { local: (t) => (l.repeats ? (t - l.start) % l.pass : Math.min(l.pass, Math.max(0, t - l.start))), ...l }; };
/** A browser where one frame takes `ms`. `run` plays or rests for some seconds and says which pictures were shown. */
function setup({ ms = 10, budget, fail } = {}) {
  const s = { time: 0, asked: [], open: new Set(), max: 0, pictures: 0, unavailable: [], ms };
  const work = [];
  s.frames = new PreviewFrames({
    budget, now: () => s.time, onPicture: () => { s.pictures++; }, onDone: () => { s.again?.(); }, onUnavailable: (id, e) => s.unavailable.push([id, e]),
    render: (id, t, width, height) => { s.asked.push({ id, t, width, height }); return new Promise((done) => work.push({ at: s.time + s.ms, done: () => {
      const bad = fail?.(t); if (bad) return done({ ok: false, error: 'x', ...bad });
      const bmp = { t, width, height, close() { assert.ok(s.open.delete(bmp), 'closed twice'); } }; s.open.add(bmp); done({ ok: true, bmp });
    } })); },
  });
  s.run = async (layers, from, seconds, playing, scale = 1) => {
    const shown = []; let t = from; const end = s.time + seconds * 1000; s.again = playing ? () => s.frames.pump(layers, t, true, scale) : undefined;
    for (; s.time < end; s.time++) {
      if (playing) t = from + (s.time - (end - seconds * 1000)) / 1000;
      for (const w of work.filter((w) => w.at <= s.time)) { work.splice(work.indexOf(w), 1); w.done(); await flush(); }
      if (s.time % 33 === 0) { s.frames.pump(layers, t, playing, scale); await flush(); const bmp = layers[0] && s.frames.get(layers[0], t, playing); if (bmp) assert.ok(s.open.has(bmp), 'a closed picture is shown'); shown.push([t, bmp]); s.max = Math.max(s.max, s.frames.used()); }
    }
    return shown;
  };
  return s;
}
const different = (shown) => new Set(shown.map(([, b]) => b)).size;

test('a repeating movement is drawn once and then reused; every moment shows its own frame', async () => {
  const s = setup(), l = layer(), first = await s.run([l], 0, 3, true), asked = s.asked.length, second = await s.run([l], 3, 3, true);
  assert.ok(different(first) >= 85, `${different(first)} pictures in the first round`); assert.ok(different(second) >= 88);
  assert.ok(s.asked.length - asked <= 2, 'the second round draws nothing new');
  for (const [t, b] of second) { const gap = Math.abs(((t % 3) - b.t + 4.5) % 3 - 1.5); assert.ok(gap <= 1 / GRID, `${t} shows ${b.t}`); }
  assert.ok(Math.max(...s.asked.map((a) => a.width)) <= PLAY_EDGES[0], '3D is smaller while playing');
});

test('a slow drawing skips frames evenly, gets smaller, and is smooth in the second round', async () => {
  const s = setup({ ms: 70 }), l = layer(), first = await s.run([l], 0, 3, true);
  assert.ok(different(first) > 30); assert.equal(Math.min(...s.asked.map((a) => a.width)), PLAY_EDGES.at(-1));
  for (const [t, b] of first.slice(20)) assert.ok(Math.abs(t - b.t) < 0.25, `${t} shows ${b.t}`);
  await s.run([l], 3, 3, true); assert.ok(different(await s.run([l], 6, 3, true)) >= 85);
});

test('paused: one sharp frame of the exact moment, then frames ahead of Play, then nothing', async () => {
  const s = setup(), l = layer(); await s.run([l], 1.234, 0.2, false);
  assert.deepEqual(s.asked.map((a) => [+a.t.toFixed(3), a.width, a.height]), [[1.234, 1280, 720]]); assert.equal(s.pictures, 1);
  await s.run([l], 1.234, 5, false); const n = s.asked.length; assert.equal(n, 1 + 90, 'one whole repeat');
  const shown = await s.run([l], 1.234, 2, false); assert.equal(s.asked.length, n, 'a resting video costs nothing'); assert.equal(shown.at(-1)[1].t, 1.234); assert.equal(shown.at(-1)[1].width, 1280);
  // Resizing needs a new sharp frame; stopping after playing also ends sharp.
  await s.run([layer({ width: 640, height: 360 })], 1.234, 0.1, false); assert.equal(s.asked.at(-1).width, 640);
  await s.run([l], 1.5, 0.5, true); assert.equal((await s.run([l], 2.01, 0.3, false)).at(-1)[1].width, 1280);
});

test('flat drawings keep their size while playing', async () => {
  const s = setup(); await s.run([layer({ three: false })], 0, 1, true, 0.3); assert.deepEqual([...new Set(s.asked.map((a) => a.width))], [1280]);
  const big = setup(); await big.run([layer({ three: false, width: 3840, height: 2160 })], 0, 0.5, true, 0.4); assert.ok(big.asked.every((a) => a.width === 1536), 'not smaller than on the screen');
});

test('memory stays inside the budget, also for long movements and several drawings, and all of it is given back', async () => {
  const s = setup({ ms: 5 }), long = layer({ pass: 12, end: 12, repeats: false }); await s.run([long], 0, 12, true); assert.ok(s.max <= BUDGET + 1280 * 720 * 4, `${s.max}`);
  const many = Array.from({ length: 5 }, (_, i) => layer({ id: 'm' + i, start: i * 2, end: i * 2 + 4, three: i % 2 === 0 })), m = setup({ ms: 5 });
  await m.run(many, 0, 12, true); assert.ok(m.max <= BUDGET * 1.3, `${m.max}`);
  for (const x of [s, m]) { x.frames.dispose(); await x.run([], 0, 0.1, false); assert.equal(x.open.size, 0, 'nothing is left open'); }
});

test('new code: the old picture stays until the new one is there, and a late old frame is dropped', async () => {
  const s = setup(), l = layer(); await s.run([l], 0.5, 1, false); const old = s.frames.get(l, 0.5, false), next = layer({ code: 'y', ready: false });
  await s.run([next], 0.5, 0.3, false); assert.equal(s.frames.get(next, 0.5, false), old); assert.ok(s.open.has(old)); assert.equal(s.open.size, 1, 'old frames are gone');
  const shown = await s.run([layer({ code: 'y' })], 0.5, 0.3, false); assert.notEqual(shown.at(-1)[1], old); assert.ok(!s.open.has(old));
});

test('a frame that fails is asked for once and keeps the last good picture; no 3D is reported', async () => {
  const s = setup({ fail: (t) => t > 1 && t < 1.2 && {} }), l = layer(), shown = await s.run([l], 0, 6, true); assert.ok(shown.slice(5).every(([, b]) => b));
  const times = s.asked.filter((a) => a.t > 1 && a.t < 1.2).map((a) => a.t); assert.equal(new Set(times).size, times.length);
  const no = setup({ fail: () => ({ unavailable: true }) }); await no.run([l], 0, 0.02, false); assert.deepEqual(no.unavailable[0], ['a', 'x']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const load = async (file) => import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64'));
const { validatePlan, describePlan, contrastRatio, PlanError } = await load('app/api/ai/graphics-agent/plan.ts');
const { measureFrames, measurementReport, pieces, PAD } = await load('app/experiments/graphics-agent/measure.ts');
const { HELPERS_SRC } = await load('src/utils/ai/generatedCanvasSandbox.ts');

// ── Plan ──
const part = (name, x, y, w, h, attachedTo = null, extra = {}) => ({ name, shape: 'rounded', x, y, w, h, attachedTo, color: '#cc4400', motion: '', kind: 'fixed', phase: 0, ...extra });
const good = () => ({
  subject: 'a thing', view: 'side', facing: 'right', travel: 'right', heightFraction: 0.5, aspect: 2, bodyMotion: 'none', cycles: 3, features: ['f1', 'f2'],
  parts: [part('core', 0.5, 0.5, 0.6, 0.5), part('tip', 0.85, 0.4, 0.2, 0.2, 'core')], layerOrder: ['tip', 'core'],
  background: { description: 'plain', colors: ['#ffffff'] },
});
const closeTo = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, `${m ?? ''} ${a} vs ${b}`);
const extent = (parts) => [Math.min(...parts.map((p) => p.x - p.w / 2)), Math.max(...parts.map((p) => p.x + p.w / 2)), Math.min(...parts.map((p) => p.y - p.h / 2)), Math.max(...parts.map((p) => p.y + p.h / 2))];
test('a valid plan keeps its layout; parts are scaled to fill the subject box, and validating twice changes nothing', () => {
  const plan = validatePlan(good()), [core, tip] = plan.parts;
  assert.deepEqual(plan.layerOrder, ['tip', 'core']);
  extent(plan.parts).forEach((v, i) => closeTo(v, i % 2));
  closeTo(plan.aspect, 2, 'stated proportions kept'); assert.ok(tip.x > core.x);
  const again = validatePlan(JSON.parse(JSON.stringify(plan)));
  again.parts.forEach((p, i) => ['x', 'y', 'w', 'h'].forEach((k) => closeTo(p[k], plan.parts[i][k]))); closeTo(again.aspect, plan.aspect);
});
test('plan: a part that does not reach its parent is moved until it overlaps; children follow a moved parent', () => {
  const p = good(); p.parts = [part('core', 0.3, 0.5, 0.2, 0.2), part('a', 0.8, 0.5, 0.2, 0.2, 'core'), part('b', 1, 0.5, 0.1, 0.1, 'a')];
  const [core, a, b] = validatePlan(p).parts;
  const overlap = (u, v) => (u.w + v.w) / 2 - Math.abs(u.x - v.x);
  assert.ok(overlap(core, a) > 0); assert.ok(overlap(a, b) > 0);
});
test('plan: a moving part buried in its parent is pushed out until it shows, staying attached', () => {
  for (const [kind, x, y, axis] of [['flap', 0.4, 0.5, 'x'], ['flap', 0.5, 0.45, 'y'], ['limb', 0.4, 0.5, 'y']]) {
    const p = good(); p.parts = [part('core', 0.5, 0.5, 0.9, 0.9), part('a', x, y, 0.3, 0.3, 'core', { kind })];
    const [core, a] = validatePlan(p).parts, size = axis === 'x' ? 'w' : 'h';
    const inside = (core[size] + a[size]) / 2 - Math.abs(a[axis] - core[axis]); closeTo(inside / a[size], 0.35, kind);
    if (kind === 'limb') assert.ok(a.y > core.y);
  }
});
test('plan: four limbs bunched at one spot are spread to both ends; limbs already spread are left alone', () => {
  const legs = (xs) => validatePlan({ ...good(), parts: [part('core', 0.5, 0.3, 1, 0.5), ...xs.map((x, i) => part('l' + i, x, 0.75, 0.08, 0.5, 'core', { kind: 'limb' }))] }).parts.slice(1).map((p) => p.x);
  const spread = legs([0.4, 0.42, 0.41, 0.44]); assert.ok(spread[0] < 0.3 && spread[2] < 0.3 && spread[1] > 0.7 && spread[3] > 0.7);
  legs([0.2, 0.8, 0.25, 0.85]).forEach((x, i) => closeTo(x, [0.2, 0.8, 0.25, 0.85][i]));
});
test('point lists: [x, y] pairs draw the same as {x, y}, and keyless {1,2} is repaired but other code is not touched', async () => {
  const { repairCode } = await load('app/api/ai/graphics-agent/shared.ts');
  const run = (points) => { const { h, ctx, log } = helpers(); h.paintShape(ctx, points, '#808080', null); return log; };
  assert.deepEqual(run([[0, 0], [9, 0], [9, 9]]), run([{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }]));
  assert.equal(repairCode('f([{-1.5,2},{ 3, -.4 }])'), 'f([{x:-1.5,y:2},{x:3,y:-.4}])');
  assert.equal(repairCode("g.addColorStop(0.5,#a8d8ff);c=[#fff,'#000']"), "g.addColorStop(0.5,'#a8d8ff');c=['#fff','#000']");
  for (const ok of ['if(a){b(1,2)}', "f('#a8d8ff', '#fff')", 'x.#abc', '`#fff`', '[1,2]', '{x:1,y:2}', '{a,b}']) assert.equal(repairCode(ok), ok);
});
test('plan: a layout drawn back to front is mirrored so the front part leads, for either direction', () => {
  for (const [facing, x, flipped] of [['right', 0.1, true], ['right', 0.9, false], ['left', 0.9, true], ['left', 0.1, false], ['viewer', 0.1, false]]) {
    const p = { ...good(), facing, front: 'nose' }; p.parts = [part('core', 0.5, 0.5, 0.8, 0.5), part('nose', x, 0.5, 0.2, 0.2, 'core')];
    const nose = validatePlan(p).parts[1]; assert.equal(nose.x > 0.5, flipped ? x < 0.5 : x > 0.5, `${facing} ${x}`);
  }
});
test('plan: turning parts come out round in pixels, and something on them does not leap', () => {
  const p = { ...good(), bodyMotion: 'bounce', support: 'ground' }; p.parts = [part('core', 0.5, 0.4, 0.9, 0.6), part('disc', 0.2, 0.9, 0.2, 0.2, 'core', { kind: 'spin' })];
  const plan = validatePlan(p), disc = plan.parts[1];
  closeTo(disc.w * plan.aspect, disc.h); assert.equal(plan.bodyMotion, 'none');
});
test('plan: a subject resting on a surface touches the ground line the background is told about', () => {
  for (const heightFraction of [0.2, 0.5, 0.9]) {
    const out = describePlan(validatePlan({ ...good(), aspect: 1, support: 'ground', heightFraction }));
    const H = +/Subject box: \d+x(\d+)/.exec(out)[1], cy = +/cy = ([\d.]+)/.exec(out)[1], ground = +/touches it at y = (\d+)/.exec(out)[1];
    assert.ok(Math.abs(cy + H / 2 - ground) <= 1, `${cy} ${H} ${ground}`); assert.ok(cy - H / 2 >= 0 && ground <= 360);
  }
  assert.match(describePlan(validatePlan({ ...good(), support: 'none' })), /not on the ground/);
});
test('plan: labelling slips are repaired instead of losing the plan', () => {
  const p = good(); p.parts = [part('core', 0.5, 0.5, 0.6, 0.5), part('', 0.6, 0.5, 0.2, 0.2, 'core'), part('core', 0.4, 0.5, 0.2, 0.2, 'core'), part('x', 0.4, 0.4, 0.2, 0.2, 'nothing'), part('drop shadow', 0.5, 1, 0.9, 0.05, 'core')];
  const { parts, layerOrder } = validatePlan(p);
  assert.deepEqual(parts.map((q) => q.name), ['core', 'part 2', 'core (3)', 'x']); assert.equal(parts[3].attachedTo, 'core'); assert.equal(parts[0].attachedTo, null);
  assert.deepEqual([...layerOrder].sort(), parts.map((q) => q.name).sort());
});
test('plan: layerOrder drops unknown names and keeps every part exactly once; numbers are clamped; #rgb expands', () => {
  const p = good(); p.layerOrder = ['ghost', 'core', 'core']; p.heightFraction = 9; p.parts[0].color = '#f80';
  const plan = validatePlan(p);
  assert.deepEqual(plan.layerOrder, ['core', 'tip']); assert.equal(plan.heightFraction, 0.95); assert.equal(plan.parts[0].color, '#ff8800');
});
test('plan: malformed plans are rejected with a reason', () => {
  const bad = {
    'not an object': [], 'no parts': { ...good(), parts: [] }, 'unknown view': { ...good(), view: 'sideways' }, 'text number': { ...good(), aspect: '2' },
    'colour name': { ...good(), parts: [part('core', 0, 0, 1, 1, null, { color: 'red' })] },
    'attachment loop': { ...good(), parts: [part('a', 0, 0, 1, 1, 'b'), part('b', 0, 0, 1, 1, 'a')] },
    'no features': { ...good(), features: [] }, 'no background colours': { ...good(), background: { description: '', colors: [] } },
  };
  for (const [name, value] of Object.entries(bad)) assert.throws(() => validatePlan(value), PlanError, name);
});
test('plan description flags weak contrast and lists parts in drawing order', () => {
  const p = good(); p.background.colors = ['#cc4500'];
  const out = describePlan(validatePlan(p));
  assert.ok(out.indexOf('- tip') < out.indexOf('- core')); assert.ok(out.indexOf('// tip') < out.indexOf('// core')); assert.match(out, /too close to background/);
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.01);
});
const skeleton = (out) => /function drawSubject[\s\S]*?\n}/.exec(out)[0];
test('the plan skeleton is runnable code that loops seamlessly', () => {
  for (const facing of ['left', 'right']) for (const [bodyMotion, support] of [['bob', 'ground'], ['hover', 'none'], ['bounce', 'ground']]) {
    const p = { ...good(), facing, bodyMotion, support, cycles: 5 };
    p.parts = [part('core', 0.5, 0.4, 0.6, 0.5), part('leg', 0.4, 0.8, 0.1, 0.4, 'core', { kind: 'limb', phase: 0.5 }), part('disc', 0.6, 0.8, 0.2, 0.3, 'core', { kind: bodyMotion === 'bounce' ? 'fixed' : 'spin' }), part('fin', 0.2, 0.3, 0.3, 0.1, 'core', { kind: 'flap' })];
    const code = skeleton(describePlan(validatePlan(p)));
    const run = (t) => { const { h, ctx, log } = helpers(); vm.runInContext(code, h); h.drawSubject(ctx, t, 640, 360); return log.flat(); };
    const a = run(0), b = run(3); assert.ok(a.length > 20); assert.equal(a.length, b.length);
    // Angles may differ by whole turns; everything else must be equal.
    a.forEach((v, i) => typeof v === 'number' && assert.ok(Math.abs(v - b[i]) < 1e-3 || Math.abs(Math.sin(v) - Math.sin(b[i])) < 1e-6, `${v} ${b[i]}`));
  }
});
test('a bouncing subject stays inside the frame for the whole bounce', () => {
  const p = { ...good(), bodyMotion: 'bounce', cycles: 2, heightFraction: 0.6, aspect: 1 };
  const out = describePlan(validatePlan(p)), H = +/Subject box: \d+x(\d+)/.exec(out)[1], [, low, room] = /cy = (\d+) - (\d+)\*4/.exec(out).map(Number);
  assert.ok(low + H / 2 <= 360 && low - room - H / 2 >= 0 && room > 60);
});
test('missing motion details fall back instead of rejecting the plan', () => {
  const p = good(); delete p.cycles; p.bodyMotion = 'wobble'; delete p.parts[0].kind;
  const plan = validatePlan(p); assert.equal(plan.cycles, 3); assert.equal(plan.bodyMotion, 'none'); assert.equal(plan.parts[0].kind, 'fixed');
});

// ── Helpers ──
function helpers() {
  const log = [];
  const ctx = new Proxy({}, { get: (o, k) => o[k] ?? ((...a) => { log.push([k, ...a]); return { addColorStop: (...s) => log.push(['stop', ...s]) }; }), set: (o, k, v) => { o[k] = v; return true; } });
  const scope = { Math }; vm.createContext(scope); vm.runInContext(HELPERS_SRC, scope);
  return { h: scope, ctx, log };
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
test('smoothShape passes through every point and closes', () => {
  const { h, ctx, log } = helpers(), pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  h.smoothShape(ctx, pts);
  const ends = log.filter((c) => c[0] === 'bezierCurveTo').map((c) => [c[5], c[6]]);
  assert.deepEqual(ends, [[10, 0], [10, 10], [0, 10], [0, 0]]); assert.equal(log.at(-1)[0], 'closePath');
});
test('paintShape and paintEllipse fill and outline by themselves, and leave fillStyle alone', () => {
  for (const draw of [(h, c) => h.paintShape(c, [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }], '#808080', '#000000'), (h, c) => h.paintPolygon(c, [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }], 2, '#808080', '#000000'), (h, c) => h.paintEllipse(c, 5, 5, 3, 2, 0, '#808080', '#000000')]) {
    const { h, ctx, log } = helpers(); draw(h, ctx); const names = log.map((c) => c[0]);
    assert.ok(names.includes('fill') && names.includes('stroke') && names.indexOf('fill') < names.indexOf('stroke')); assert.equal(names.filter((n) => n === 'save').length, names.filter((n) => n === 'restore').length);
  }
  assert.equal(helpers().h.tint('#000000', 0.5), 'rgb(128,128,128)');
});
test('jointedLimb returns where the joint and the end really are', () => {
  const { h, ctx } = helpers();
  const straight = h.jointedLimb(ctx, 5, 5, 0, 10, 0, 10, 4, 2); near(straight.endX, 5); near(straight.endY, 25);
  const bent = h.jointedLimb(ctx, 0, 0, Math.PI / 2, 10, -Math.PI / 2, 10, 4, 2); near(bent.jointX, 10); near(bent.jointY, 0); near(bent.endX, 10); near(bent.endY, 10);
});
test('gait is seamless, stays on the ground for the back-swing and lifts for the return', () => {
  const { h } = helpers();
  for (const period of [3, 1, 0.6]) for (const offset of [0, 0.5]) {
    const a = h.gait(0, period, offset), b = h.gait(3, period, offset); assert.ok(Math.abs(a.swing - b.swing) < 1e-6 && Math.abs(a.lift - b.lift) < 1e-6);
  }
  assert.equal(h.gait(0.2, 1, 0).lift, 0); assert.ok(h.gait(0.75, 1, 0).lift > 0.9); near(h.gait(0, 1, 0).swing, 1); near(h.gait(0.5, 1, 0).swing, -1);
});
test('ease clamps and is symmetric; gradients space their colours evenly', () => {
  const { h, ctx, log } = helpers();
  assert.deepEqual([h.ease(-1), h.ease(0.5), h.ease(2)], [0, 0.5, 1]);
  h.linearFill(ctx, 0, 0, 0, 1, ['a', 'b', 'c']); assert.deepEqual(log.filter((c) => c[0] === 'stop').map((c) => c[1]), [0, 0.5, 1]);
});

// ── Measurements ──
const W = 320, H = 180;
const image = (w, h, rects, bg) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(bg, i * 4);
  for (const [x, y, rw, rh, c] of rects) for (let yy = Math.max(0, y); yy < Math.min(h, y + rh); yy++) for (let xx = Math.max(0, x); xx < Math.min(w, x + rw); xx++) data.set(c, (yy * w + xx) * 4);
  return { width: w, height: h, data };
};
const RED = [200, 0, 0, 255];
const sample = (rects, bg = [255, 255, 255, 255]) => ({
  frame: image(W, H, rects.map((r) => [...r, RED]), bg),
  subject: image(W * (1 + 2 * PAD), H * (1 + 2 * PAD), rects.map(([x, y, w, h]) => [x + W * PAD, y + H * PAD, w, h, RED]), [0, 0, 0, 0]),
});
test('measures size, position, contrast and travel of a clean subject, with no false problems', () => {
  const m = measureFrames([sample([[80, 45, 160, 90]]), sample([[100, 45, 160, 90]])]);
  assert.equal(m.method, 'subject layer'); assert.equal(m.heightPercent, 50); assert.equal(m.widthPercent, 50);
  assert.ok(Math.abs(m.centerYPercent - 50) < 1); assert.equal(m.outOfFramePercent, 0); assert.equal(m.detachedPieces, 0);
  assert.ok(Math.abs(m.travelXPercent - 6.3) < 0.2); assert.equal(m.poseChangePercent, 0); assert.ok(m.contrast > 5);
  assert.deepEqual(measurementReport(m).problems, []);
});
test('reports a tiny subject, unconnected pieces, parts outside the frame, low contrast and no motion', () => {
  const problems = (samples) => measurementReport(measureFrames(samples)).problems.join('\n');
  assert.match(problems([sample([[150, 80, 20, 18]])]), /too small: 10% .*Scale it by about 5\.0/);
  assert.match(problems([sample([[80, 45, 100, 90], [200, 60, 30, 30]])]), /1 piece\(s\)/);
  assert.match(problems([sample([[-80, 45, 160, 90]])]), /50% of the subject is outside/);
  assert.match(problems([sample([[80, 45, 160, 90]], [205, 10, 10, 255])]), /Low contrast/);
  const still = sample([[80, 45, 160, 90]]); assert.match(problems([still, still]), /Almost no motion/);
});
test('a pose change is told apart from sliding', () => {
  assert.ok(measureFrames([sample([[80, 45, 100, 90]]), sample([[80, 45, 60, 90]])]).poseChangePercent > 10);
});
test('falls back to estimating the subject from a banded background; an empty frame measures as nothing', () => {
  const s = sample([[80, 45, 100, 90]]); s.subject = null;
  const m = measureFrames([s]); assert.equal(m.method, 'estimated from background'); assert.equal(m.heightPercent, 50);
  assert.equal(measureFrames([sample([])]), null);
});
test('pieces counts diagonal contact as connected', () => {
  assert.deepEqual(pieces({ w: 3, h: 3, on: Uint8Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]) }), [3]);
  assert.deepEqual(pieces({ w: 3, h: 1, on: Uint8Array.from([1, 0, 1]) }), [1, 1]);
});

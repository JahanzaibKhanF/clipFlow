// The camera helper of 3D drawings: soft starts and stops, and what may be blurred. Real Three.js, no browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
const code = ts.transpileModule(await readFile('src/utils/ai/cameraWorker.ts', 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { CAMERA_WORKER } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const T = new Function((await readFile('public/vendor/three-sandbox-0.188.0.js', 'utf8')) + '\n;return THREE;')(), helper = () => new Function('T', CAMERA_WORKER)(T);
const way = (move, { seconds = 6, once = true, parent } = {}) => { const scene = new T.Scene(), camera = new T.PerspectiveCamera(40, 16 / 9, 0.1, 200); (parent ?? scene).add(camera); const set = (t) => { camera.position.set(0, 1, 5); camera.quaternion.identity(); move(camera, t); }, soft = helper().path(camera, seconds, once, set); return soft && ((t) => { set(t); soft(t); return camera.position.clone(); }); };
const speed = (at, t) => at(t + 0.02).distanceTo(at(t)) / 0.02;

test('a camera that starts and stops at once does it softly, and stays near its way', () => {
  const at = way((c, t) => { c.position.x = Math.min(4, Math.max(0, t - 1) * 2); }); assert.ok(at);
  assert.ok(speed(at, 0.9) > 0.01, 'begins a little earlier'); assert.ok(speed(at, 1) < 1.3, 'not at full speed at once'); assert.ok(Math.abs(speed(at, 2) - 2) < 0.05, 'the same speed in the middle');
  for (let t = 0; t <= 6; t += 0.1) assert.ok(Math.abs(at(t).x - Math.min(4, Math.max(0, t - 1) * 2)) < 0.25, 'near its way at ' + t);
});
test('a film that plays once begins and ends at rest', () => { const at = way((c, t) => { c.position.x = t; }); assert.ok(speed(at, 0) < 0.25); assert.ok(speed(at, 5.97) < 0.25); assert.ok(Math.abs(at(3).x - 3) < 1e-3); });
test('a loop still closes, and an even way is not touched', () => {
  const round = way((c, t) => { const a = Math.abs((t / 3) % 1 * 2 - 1); c.position.x = a * 2; }, { seconds: 3, once: false }); assert.ok(round); assert.ok(round(0).distanceTo(round(3)) < 1e-6);
  assert.equal(way((c, t) => { c.position.z = -8 * t; }, { seconds: 3, once: false }), null);
});
test('a cut, a camera on another thing and a resting camera stay as they are', () => {
  assert.equal(way((c, t) => { c.position.x = t < 3 ? t * 0.1 : 20; }), null); assert.equal(way(() => {}), null); assert.equal(way((c, t) => { c.position.x = t; }, { parent: new T.Group() }), null);
});
const scene = (things) => { const s = new T.Scene(), camera = new T.PerspectiveCamera(40, 16 / 9, 0.1, 400); camera.position.set(0, 1, 6); s.add(camera); const list = things.map(([x, y, z, size, move]) => { const m = new T.Mesh(new T.BoxGeometry(size, size, size)); m.position.set(x, y, z); s.add(m); return [m, move]; }); const floor = new T.Mesh(new T.PlaneGeometry(400, 400)); floor.rotation.x = -Math.PI / 2; s.add(floor); return helper().star(s, camera, 3, (t) => list.forEach(([m, move]) => move && move(m, t)))?.(camera); };
test('only what lies far behind the star is blurred', () => {
  const alone = scene([[0, 1, 0, 2], [9, 1, -60, 2]]); assert.ok(alone.x > 8 && alone.x < 16, 'starts behind the star: ' + alone.x); assert.ok(alone.y > alone.x);
  const two = scene([[0, 1, 0, 2], [3, 1, -9, 1, (m, t) => { m.position.x = 3 - t; }]]); assert.ok(two.x > 16, 'something that moves stays sharp too: ' + two.x);
  assert.equal(scene([[0, 1, 0, 2], [3, 6, -60, 1, (m, t) => { m.position.x = 3 - t; }]]), undefined, 'moving things far away: no blur at all');
  assert.equal(scene([[-9, 1, -30, 1], [9, 1, -30, 1]]), undefined, 'no star'); assert.equal(scene([[0, 1, -8, 3], [-3, 2, -20, 7]]).x > 30, true, 'a second large thing stays sharp');
});

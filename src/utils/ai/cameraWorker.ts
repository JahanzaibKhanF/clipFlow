/**
 * The camera helper of 3D drawings that use LIB. This text runs inside the closed 3D worker and is asked once, when a
 * drawing is loaded: which thing is the star of the picture (then what lies far behind it may be a little blurred), and
 * how the camera moves (then sudden starts and stops become soft). It plays the movement at fixed moments and looks at
 * the scene only, so the answer follows from the code alone: the same in preview, export and a reopened project.
 */
export const CAMERA_WORKER = String.raw`
const V = () => new T.Vector3(), centre = V(), size = V(), eye = V(), ahead = V(), p = V(), q = new T.Quaternion();
const inView = (camera, box) => { // part of the picture's height and width, distance and place of a box
  box.getCenter(centre); box.getSize(size); const r = size.length() / 2; camera.getWorldPosition(eye); camera.getWorldDirection(ahead); const d = p.copy(centre).sub(eye).dot(ahead); if (!(d > r * 0.3)) return null;
  const c = centre.clone().project(camera), e = camera.projectionMatrix.elements; return { x: c.x, y: c.y, d, r, tall: size.y * e[5] / d / 2, wide: Math.hypot(size.x, size.z) * 0.75 * e[0] / d / 2 };
};
/** Things that stand for themselves: direct parts of the scene, without lights, floors, skies and the many copies of plants. */
const things = (scene) => scene.children.filter((o) => o.visible && !o.isLight && !o.isCamera && !/ copies$/.test(o.name) && !(o.isMesh && o.isInstancedMesh));
return {
  /** look(t) sets the scene to a moment. The answer gives the blur of a moment: { near, far, size }, or is null: then everything stays sharp. */
  star(scene, camera, seconds, look) {
    const seen = new Map(), times = [0.06, 0.28, 0.5, 0.72, 0.94]; if (!camera.isPerspectiveCamera) return null;
    for (const at of times) { look(at * seconds); scene.updateMatrixWorld(true); camera.updateWorldMatrix(true, false); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      for (const o of things(scene)) { const box = new T.Box3().setFromObject(o); if (box.isEmpty()) continue; const v = inView(camera, box), list = seen.get(o) || []; if (v) v.at = o.getWorldPosition(V()).clone(); list.push(v); seen.set(o, list); } }
    const area = (v) => Math.min(1, v.tall) * Math.min(1, v.wide), all = [...seen].map(([o, list]) => ({ o, list, moves: list.some((v) => v && list[0] && v.at.distanceTo(list[0].at) > 0.02 * v.r) || !!o.animated }));
    const stars = all.filter(({ list }) => list.length === times.length && list.every((v) => v && Math.abs(v.x) < 0.62 && Math.abs(v.y) < 0.62 && Math.max(v.tall, v.wide) > 0.24 && v.tall < 1.15 && v.wide < 1.3 && v.r < 12)).sort((a, b) => area(b.list[2]) - area(a.list[2]));
    const star = stars[0]; if (!star) return null;
    // Whatever moves by itself, or is nearly as large in the picture, is part of the story too and stays sharp.
    const sharp = all.filter((x) => x === star || x.list.some((v, i) => v && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && (x.moves || v.r < 12 && area(v) > 0.3 * area(star.list[i])))), reach = Math.max(...star.list.map((v) => v.d + v.r));
    if (sharp.some((x) => x !== star && x.list.some((v) => v && v.d - v.r > reach * 3))) return null;
    const parts = sharp.map(({ o }) => { const box = new T.Box3().setFromObject(o), inner = o.worldToLocal(box.getCenter(V())); return { o, inner, r: box.getSize(V()).length() / 2 }; });
    return (cam) => { let far = 0; cam.getWorldPosition(eye); cam.getWorldDirection(ahead); for (const { o, inner, r } of parts) { o.updateWorldMatrix(true, false); far = Math.max(far, p.copy(inner).applyMatrix4(o.matrixWorld).sub(eye).dot(ahead) + r); } return new T.Vector4(far * 1.5 + 0.3, far * 5 + 1, 0.0055, 0); };
  },
  /** Soft starts and stops: how far the camera is moved at a moment, or null when its way is soft already, has cuts, or hangs on another thing. */
  path(camera, seconds, once, look) {
    if (camera.parent && !camera.parent.isScene) return null;
    const n = Math.min(160, Math.max(30, Math.round(seconds * 24))), gap = seconds / n, P = [], Q = [], reach = Math.max(1, Math.round(0.3 / gap));
    for (let i = 0; i <= n; i++) { look(i * gap); P.push(camera.position.clone()); Q.push(camera.quaternion.clone()); if (i && Q[i].dot(Q[i - 1]) < 0) Q[i].set(-Q[i].x, -Q[i].y, -Q[i].z, -Q[i].w); }
    const steps = P.slice(1).map((v, i) => v.distanceTo(P[i])), turns = Q.slice(1).map((v, i) => v.angleTo(Q[i])), sum = (a) => a.reduce((x, y) => x + y, 0); if (!(sum(steps) > 1e-4) && !(sum(turns) > 1e-4)) return null;
    if (steps.some((s) => s > 0.05 && s > 0.35 * sum(steps)) || turns.some((s) => s > 0.35)) return null; // a cut is meant
    // Before the beginning and after the end: a film that plays once rests there; a loop goes on.
    const closed = !once && P[0].distanceTo(P[n]) < 1e-3 && Q[0].angleTo(Q[n]) < 1e-3, mirror = (i) => (closed ? [((i % n) + n) % n, 0] : i < 0 ? [-i, once ? 0 : -1] : i > n ? [2 * n - i, once ? 0 : 1] : [i, 0]);
    const at = (i, v, r) => { const [k, side] = mirror(i); v.copy(P[k]); r.copy(Q[k]); if (side) { const e = side < 0 ? 0 : n; v.multiplyScalar(-1).addScaledVector(P[e], 2); r.copy(Q[e]).multiply(Q[k].clone().invert()).multiply(Q[e]); } };
    const moved = [], turned = [], a = V(), r = new T.Quaternion(); let most = 0;
    for (let i = 0; i <= n; i++) { const c = V(), s = [0, 0, 0, 0]; let w = 0; for (let k = -reach; k <= reach; k++) { const g = Math.cos(k / (reach + 1) * Math.PI / 2) ** 2; at(i + k, a, r); const sign = r.dot(Q[i]) < 0 ? -g : g; c.addScaledVector(a, g); s[0] += r.x * sign; s[1] += r.y * sign; s[2] += r.z * sign; s[3] += r.w * sign; w += g; }
      c.multiplyScalar(1 / w).sub(P[i]); const t = new T.Quaternion(...s).normalize().multiply(Q[i].clone().invert()); moved.push(c); turned.push(t); most = Math.max(most, c.length(), 2 * Math.acos(Math.min(1, Math.abs(t.w)))); }
    if (most < 0.002) return null;
    return (t) => { const f = Math.min(n, Math.max(0, t / gap)), i = Math.min(n - 1, Math.floor(f)); camera.position.add(p.lerpVectors(moved[i], moved[i + 1], f - i)); camera.quaternion.premultiply(q.slerpQuaternions(turned[i], turned[i + 1], f - i)); };
  },
};`;

/**
 * The 3D half of the generated-canvas sandbox. Loaded only when a drawing is 3D (see isThreeCode in
 * generatedCanvasSandbox.ts), so 2D drawings never pay for it.
 *
 * Same isolation as 2D: a Worker in the same opaque-origin iframe with the same CSP (no network, no DOM).
 * The editor page fetches the Three.js file and hands its TEXT to the worker, which runs it only after the
 * dangerous globals are gone. The code defines `build(THREE, w, h, LIB)` and returns { scene, camera, update }.
 * LIB is there only for code that uses it: the page hands in the library files too (library.ts, libraryWorker.ts).
 * An error does not end a drawing at once: the sandbox then loads the same code with every statement guarded
 * (threeSoften.ts). Code that adds to earlier values is played in equal steps from the beginning (see pose()).
 */
import { MOST_SKIPPED, SOFTEN_WORKER } from "./threeSoften";

export const THREE_VERSION = "0.188.0";
export const THREE_URL = `/vendor/three-sandbox-${THREE_VERSION}.js`;

/** Loading compiles shaders and test-renders; a frame may be large and have soft shadows. */
export const THREE_LOAD_MS = 12000, THREE_FRAME_MS = 4000;
/** Longest edge a 3D frame is rendered at; a larger layer is upscaled from this. */
export const THREE_MAX_EDGE = 2560;
export const THREE_LIMITS = { triangles: 300_000, objects: 3000, lights: 8, shadowLights: 3, shadowMap: 2048, texture: 2048, textures: 32 };

export const NO_WEBGL = "3D drawings cannot be shown here: WebGL2 is missing or stopped working. Turn on hardware acceleration in the browser settings or use another browser, then reload the page.";
export const TOO_SLOW = "3D drawings cannot be shown smoothly here: this one is too heavy for this computer. Make it smaller or ask for a simpler scene.";
export const NO_THREE = "The 3D part of the editor could not be loaded. Check the connection and try again.";

let source: Promise<string> | null = null;
/** The Three.js text, fetched once. A failure is forgotten, so the next try asks again. */
export function threeSource(): Promise<string> {
  return source ??= fetch(THREE_URL).then(async (r) => {
    const text = r.ok ? await r.text() : "";
    if (!text.includes("var THREE=")) throw new Error(NO_THREE);
    return text;
  }).catch(() => { source = null; throw new Error(NO_THREE); });
}

export const threeWorkerSource = (blocked: string) => `
const post = self.postMessage.bind(self);
const OC = OffscreenCanvas, LIMIT = ${JSON.stringify(THREE_LIMITS)}, NO_WEBGL = ${JSON.stringify(NO_WEBGL)};
${blocked}
// Pictures may depend on t only: no timers, the clock shows t, and random numbers repeat (see seed()).
for (const k of ['setTimeout','setInterval','requestAnimationFrame']) { try { Object.defineProperty(self, k, { value: undefined, writable: false, configurable: false }); } catch (e) {} }
let clockMs = 0; const realNow = self.performance.now.bind(self.performance);
try { Date.now = () => clockMs; } catch (e) {}
try { Object.defineProperty(self.performance, 'now', { value: () => clockMs }); } catch (e) {}
let state = 1;
const seed = (n) => { state = 0x2f6e2b1 + (n || 0) * 7919; };
Math.random = () => { state = (state + 0x6d2b79f5) | 0; let r = Math.imul(state ^ (state >>> 15), 1 | state); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
// Canvases the code makes are for textures only.
self.OffscreenCanvas = class OffscreenCanvas extends OC {
  constructor(w, h) { if (!(w <= LIMIT.texture && h <= LIMIT.texture)) throw new Error('A texture canvas may be at most ' + LIMIT.texture + ' px wide and high'); super(w, h); }
  getContext(kind, options) { if (kind !== '2d') throw new Error('A texture canvas only has a "2d" context'); return super.getContext(kind, options); }
};
let T = null, canvas = null, gl = null, renderer = null, made = null, W = 0, H = 0, lost = false, shaderError = '', library = null, film = null, soften_ = null, star = null, rest = null;
class Unavailable extends Error {}

function start(text) {
  canvas = new OC(W, H);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
  try { gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, depth: true, stencil: false }); } catch (e) { gl = null; }
  if (!gl) throw new Unavailable(NO_WEBGL);
  T = new Function(text + '\\n;return THREE;')();
  try { renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true }); } catch (e) { throw new Unavailable(NO_WEBGL); }
  renderer.setClearColor(0, 0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
  renderer.debug.onShaderError = (g, program, vs, fs) => { broken.add(program); shaderError = String(g.getShaderInfoLog(fs) || g.getShaderInfoLog(vs) || g.getProgramInfoLog(program) || 'unknown').replace(/[^ -~]+/g, ' ').trim().slice(0, 300); };
}

const materials = (o) => o.material ? [].concat(o.material) : [];
function texturesOf(scene) {
  const all = new Set(), add = (v) => { if (v && v.isTexture) all.add(v); };
  add(scene.background); add(scene.environment);
  scene.traverse((o) => { for (const m of materials(o)) if (m) {
    for (const k in m) add(m[k]);
    for (const k in m.uniforms || {}) { const v = m.uniforms[k] && m.uniforms[k].value; if (Array.isArray(v)) v.forEach(add); else add(v); }
  } if (o.isSpotLight) add(o.map); });
  return all;
}
// What was left out or added so that the picture can be shown. The page may ask the AI to repair it.
const problems = new Set(), skipped = new Map(), broken = new Set(); let places = [], soft = false;
const skip$ = (i, e) => { if (!skipped.has(i)) skipped.set(i, 'Line ' + places[i].line + ', ' + places[i].text + ': ' + String(e && e.message || e).slice(0, 160)); };
function check(scene) {
  let triangles = 0, objects = 0; const lights = [];
  scene.traverseVisible((o) => {
    objects++;
    if (o.isLight) { lights.push(o); return; }
    if (!o.isMesh && !o.isLine && !o.isPoints) return;
    const g = o.geometry, m = materials(o); if (!g || !g.isBufferGeometry || !m.length || m.some((x) => !x || !x.isMaterial)) { o.visible = false; problems.add('An object has no real geometry or material and was left out'); return; }
    if (!g.attributes.position) return;
    const n = (g.index || g.attributes.position).count, times = o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry && isFinite(g.instanceCount) ? g.instanceCount : 1;
    triangles += n / 3 * times;
  });
  // Too many lights would be slow: the wide ones stay, and the same ones in every picture.
  const wide = (o) => (o.isDirectionalLight ? 0 : o.isSpotLight ? 2 : o.isPointLight ? 3 : 1); lights.sort((a, b) => wide(a) - wide(b)); let shadows = 0;
  lights.forEach((o, i) => {
    if (i >= LIMIT.lights) { o.visible = false; problems.add('Only ' + LIMIT.lights + ' lights are used'); return; }
    if (o.castShadow && o.shadow) { if (shadows++ >= LIMIT.shadowLights) { o.castShadow = false; return; } const s = o.shadow.mapSize, most = o.userData.fine ? 4096 : LIMIT.shadowMap; s.set(Math.min(s.x, most), Math.min(s.y, most)); }
  });
  const over = (what, n, max) => { if (n > max) throw new Error('Too many ' + what + ': ' + Math.round(n) + ', the limit is ' + max); };
  over('triangles', triangles, LIMIT.triangles); over('objects', objects, LIMIT.objects);
  const all = texturesOf(scene); over('textures', all.size, LIMIT.textures);
  for (const x of all) { const i = x.image; if (i && (i.width > LIMIT.texture || i.height > LIMIT.texture)) throw new Error('A texture may be at most ' + LIMIT.texture + ' px wide and high'); }
}

// ---- Building the scene. What build forgot to return is found or added.
let code = '', lib = null, scenes = [], cameras = [];
function complete(r) {
  const out = r && typeof r === 'object' && !r.isObject3D ? r : {}, got = r && r.isObject3D ? r : out.scene;
  let scene = got && got.isScene ? got : scenes[0]; if (got && got.isObject3D && !got.isScene && !scene) { scene = new T.Scene(); scene.add(got); }
  if (!scene) throw new Error('build must return { scene, camera, update } with a THREE.Scene');
  let camera = out.camera && out.camera.isCamera ? out.camera : cameras[0];
  if (!camera) { // the whole scene from the front, a little from above
    const box = new T.Box3().setFromObject(scene), middle = new T.Vector3(), r = box.isEmpty() ? 2 : Math.min(30, box.getBoundingSphere(new T.Sphere()).radius || 2); if (!box.isEmpty()) box.getCenter(middle);
    camera = new T.PerspectiveCamera(40, W / H, 0.05, 400); camera.position.copy(middle).add(new T.Vector3(0.5, 0.35, 1).normalize().multiplyScalar(r * 2.8)); camera.lookAt(middle); problems.add('build returned no camera');
  }
  const move = [typeof r === 'function' ? r : null, out.update, out.animate, out.tick, out.frame, out.render].find((f) => typeof f === 'function'); if (!move) problems.add('build returned no update(t), so nothing moves');
  return { scene, camera, update: move ? (t) => { if (!soft) { move.call(out, t); return; } try { move.call(out, t); } catch (e) { problems.add('update: ' + String(e && e.message || e).slice(0, 160)); } } : () => {} };
}
async function create() {
  clockMs = 0; seed(); scenes = []; cameras = []; if (library) library.begin(0);
  const build = new Function('LIB', 'skip$', code + '\\n;return (typeof build === "function") ? build : null;')(library && library.LIB, skip$);
  if (!build) throw new Error('Code must define function build(THREE, w, h)');
  seed(); made = complete(await build(lib, W, H, library && library.LIB));
  if (library) library.settle(made.scene);
  check(made.scene);
}
function drop(m) {
  const mine = (x) => !library || !library.owns(x); // files and shapes of the library stay for the next scene
  try { for (const x of texturesOf(m.scene)) if (mine(x)) x.dispose(); m.scene.traverse((o) => { if (o.geometry && mine(o.geometry)) o.geometry.dispose(); for (const x of materials(o)) x && x.dispose && x.dispose(); if (o.dispose) o.dispose(); }); } catch (e) {}
}
let old = []; // earlier scenes: given back after the next picture, so that its shaders are used again
async function again() { const last = made, rest = library && library.reset(); if (old.length > 1) old.splice(0).forEach((f) => f()); old.push(() => { drop(last); if (rest) rest(); }); made = null; await create(); at = -1; }

// Most code gives the picture of any t directly. Code that adds to earlier values does not: it is played from the
// beginning in equal steps, always the same ones, so every t has one picture in preview, export and a reopened project.
const STEPS = 60; let stepped = false, at = -1;
async function pose(t) {
  if (stepped) {
    const k = Math.max(0, Math.round(t * STEPS)); if (k < at || !made) await again();
    for (let i = at + 1; i <= k; i++) { seed(i); clockMs = i * 1000 / STEPS; if (library) library.begin(i / STEPS); made.update(i / STEPS); } at = k;
  } else { seed(); clockMs = t * 1000; if (library) library.begin(t); const c = made.camera; if (rest) { c.position.copy(rest.p); c.quaternion.copy(rest.q); } made.update(t); if (soften_) { rest = { p: c.position.clone(), q: c.quaternion.clone() }; soften_(t); } }
  const camera = made.camera;
  if (camera.isPerspectiveCamera) camera.aspect = W / H;
  camera.updateProjectionMatrix();
  if (library) library.frame(camera);
}
// With LIB the picture gets its light and air from filmWorker.ts. Whatever fails there gives the normal picture.
function shoot(w, h, quality) {
  const light = film && library.film(made.scene, made.camera);
  if (light) { try { film.render(made.scene, made.camera, w, h, film.slow ? 'quick' : quality, light, star && star(made.camera), realNow); return; } catch (e) { film = null; } }
  renderer.setRenderTarget(null); renderer.render(made.scene, made.camera);
}
async function paint(t, w, h, quality) {
  await pose(t); check(made.scene);
  if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
  shoot(w, h, quality);
  if (lost || gl.isContextLost()) throw new Unavailable(NO_WEBGL);
  if (shaderError) {
    const e = shaderError; shaderError = ''; if (!soft) throw new Error('A shader does not compile: ' + e);
    problems.add('A shader does not compile: ' + e); made.scene.traverse((o) => { if (materials(o).some((m) => { const p = renderer.properties.get(m).currentProgram; return p && broken.has(p.program); })) o.visible = false; });
    shoot(w, h, quality); shaderError = '';
  }
  if (old.length) old.splice(0).forEach((f) => f());
}
// Everything update() can change in the scene, as numbers. Used once per load to find code that depends on
// earlier calls (rotation += ...): scrubbing and export jump in time.
function snapshot() {
  const out = []; made.scene.updateMatrixWorld(true); made.camera.updateMatrixWorld(true);
  out.push(...made.camera.matrixWorld.elements, ...made.camera.projectionMatrix.elements);
  made.scene.traverse((o) => {
    out.push(...o.matrixWorld.elements, o.visible ? 1 : 0);
    if (o.isLight) out.push(o.intensity, o.color.r, o.color.g, o.color.b);
    if (o.isInstancedMesh) for (let i = 0; i < o.instanceMatrix.array.length; i += 7) out.push(o.instanceMatrix.array[i]);
    const p = o.geometry && o.geometry.attributes && o.geometry.attributes.position; if (p && p.array) for (let i = 0; i < p.array.length; i += 37) out.push(p.array[i]);
    for (const m of materials(o)) if (m) { out.push(m.opacity); if (m.color) out.push(m.color.r, m.color.g, m.color.b); if (m.map && m.map.offset) out.push(m.map.offset.x, m.map.offset.y); }
  });
  return out;
}
async function repeats(k) { // k: 1 for a movement of 3 seconds
  await pose(0.7 * k); const a = snapshot(); await pose(1.9 * k); await pose(2.6 * k); await pose(0.7 * k); const b = snapshot();
  return a.length === b.length && !a.some((v, i) => Math.abs(v - b[i]) > 1e-4 * Math.max(1, Math.abs(v)));
}
async function playInSteps(seconds) {
  stepped = true; await again(); const began = realNow(); await pose(seconds); check(made.scene);
  if (realNow() - began > 2500) throw new Error('update(t) must set everything from t alone: calling it again with the same t gave another picture. Do not add to earlier values and do not create or remove objects in update.');
}
function free() {
  for (const f of old.splice(0)) try { f(); } catch (e) {}
  if (made) drop(made);
  try { if (film) film.free(); if (library) library.free(); } catch (e) {}
  try { if (renderer) { renderer.dispose(); renderer.forceContextLoss(); } } catch (e) {}
  made = renderer = gl = canvas = T = library = film = null;
}
const fail = (id, e) => post({ id, ok: false, error: String(e && e.message || e), unavailable: e instanceof Unavailable });
${SOFTEN_WORKER}
// level: what this page has decided before (full, quick or off), so that preview and export of a drawing always look alike.
function openFilm(source, level) {
  const card = gl.getExtension('WEBGL_debug_renderer_info'); if (level === 'off' || !gl.getExtension('EXT_color_buffer_float') || card && /swiftshader|llvmpipe|softpipe|basic render/i.test(gl.getParameter(card.UNMASKED_RENDERER_WEBGL))) return;
  try { film = new Function('T', 'renderer', 'gl', source)(T, renderer, gl); const ms = film.ready(realNow); if (shaderError || gl.getError() || !level && ms > 120) { film.free(); film = null; } else film.slow = level ? level === 'quick' : ms > 40; } catch (e) { film = null; }
  shaderError = ''; renderer.setRenderTarget(null);
}
// Once per load: the star of the picture, and a softer way for the camera. Without an answer everything stays as it is.
function lookAround(source, seconds, once) {
  const look = (t) => { seed(); clockMs = t * 1000; library.begin(t); made.update(t); made.camera.updateProjectionMatrix(); };
  try { made.camera.aspect = W / H; const helper = new Function('T', source)(T); soften_ = helper.path(made.camera, seconds, once, look); star = helper.star(made.scene, made.camera, seconds, look); } catch (e) { star = soften_ = null; }
}
let queued = 0;
async function answer(m) {
  if (m.cmd === 'load') {
    try {
      W = m.w; H = m.h; star = soften_ = rest = null; start(m.lib); code = m.code;
      // Remembered, in case the code does not return them.
      lib = Object.assign({}, T); delete lib.WebGLRenderer; for (const k of ['Scene', 'PerspectiveCamera', 'OrthographicCamera']) lib[k] = class extends T[k] { constructor(...a) { super(...a); (k === 'Scene' ? scenes : cameras).push(this); } };
      if (m.soft) { const box = {}; new Function('exports', 'module', m.soft)(box, {}); const r = soften(box, code); code = r.code; places = r.places; soft = true; }
      if (m.library) { library = new Function('T', 'input', m.library.source)(T, { items: m.library.items, seconds: m.seconds || 3, loops: !m.seconds, w: W, h: H }); await library.open(); openFilm(m.library.film, m.film); }
      const seconds = m.seconds || 3; await create(); if (!(await repeats(seconds / 3))) await playInSteps(seconds); if (library && !stepped) lookAround(m.library.camera, seconds, !!m.seconds);
      if (library) await library.warm(renderer, made.scene, () => paint(0, 64, 36, 'play')); await paint(0, 64, 36, 'play');
      if (soft) { let parts = 0; made.scene.traverseVisible((o) => { if (o.isMesh || o.isLine || o.isPoints || o.isSprite) parts++; }); if (!parts || skipped.size > ${MOST_SKIPPED}) throw new Error('Too much of the code does not run'); }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the GPU, so slow scenes meet the time limit here
      post({ id: m.id, ok: true, stepped, ...(library ? { film: film ? film.slow ? 'quick' : 'full' : 'off' } : {}), notes: [...skipped.values(), ...problems, ...(library ? library.notes : [])].slice(0, 8) });
    } catch (e) { free(); fail(m.id, e); }
  } else if (m.cmd === 'render') {
    try {
      if (lost) throw new Unavailable(NO_WEBGL);
      if (!renderer) throw new Error('No 3D code is loaded');
      await paint(m.t, m.ow || W, m.oh || H, m.q);
      // Pictures drawn ahead must not pile up in the graphics card, or the page stands still until all are done.
      if (m.q === 'play' && queued++ % 2) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      const bmp = canvas.transferToImageBitmap();
      post({ id: m.id, ok: true, bmp }, [bmp]);
    } catch (e) { fail(m.id, e); }
  } else if (m.cmd === 'free') { free(); post({ id: m.id, ok: true }); }
}
// One after the other: making a picture may take several steps.
let line = Promise.resolve();
self.onmessage = (ev) => { line = line.then(() => answer(ev.data)); };
`;

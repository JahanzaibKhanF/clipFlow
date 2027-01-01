/**
 * The 3D half of the generated-canvas sandbox. Loaded only when a drawing is 3D (see isThreeCode in
 * generatedCanvasSandbox.ts), so 2D drawings never pay for it.
 *
 * Same isolation as 2D: a Worker in the same opaque-origin iframe with the same CSP (no network, no DOM).
 * The editor page fetches the Three.js file and hands its TEXT to the worker, which runs it only after the
 * dangerous globals are gone. The code defines `build(THREE, w, h, LIB)` and returns { scene, camera, update }.
 * LIB is there only for code that uses it: the page hands in the library files too (library.ts, libraryWorker.ts).
 */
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
// Pictures may depend on t only: no timers and no clock, and random numbers repeat (see seed()).
for (const k of ['setTimeout','setInterval','requestAnimationFrame']) { try { Object.defineProperty(self, k, { value: undefined, writable: false, configurable: false }); } catch (e) {} }
try { Date.now = () => 0; } catch (e) {}
try { Object.defineProperty(self.performance, 'now', { value: () => 0 }); } catch (e) {}
let state = 1;
const seed = () => { state = 0x2f6e2b1; };
Math.random = () => { state = (state + 0x6d2b79f5) | 0; let r = Math.imul(state ^ (state >>> 15), 1 | state); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
// Canvases the code makes are for textures only.
self.OffscreenCanvas = class OffscreenCanvas extends OC {
  constructor(w, h) { if (!(w <= LIMIT.texture && h <= LIMIT.texture)) throw new Error('A texture canvas may be at most ' + LIMIT.texture + ' px wide and high'); super(w, h); }
  getContext(kind, options) { if (kind !== '2d') throw new Error('A texture canvas only has a "2d" context'); return super.getContext(kind, options); }
};
let T = null, canvas = null, gl = null, renderer = null, made = null, W = 0, H = 0, lost = false, shaderError = '', library = null;
class Unavailable extends Error {}

function start(lib) {
  canvas = new OC(W, H);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
  try { gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, depth: true, stencil: false }); } catch (e) { gl = null; }
  if (!gl) throw new Unavailable(NO_WEBGL);
  T = new Function(lib + '\\n;return THREE;')();
  try { renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true }); } catch (e) { throw new Unavailable(NO_WEBGL); }
  renderer.setClearColor(0, 0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
  renderer.debug.onShaderError = (g, program, vs, fs) => { shaderError = String(g.getShaderInfoLog(fs) || g.getShaderInfoLog(vs) || g.getProgramInfoLog(program) || 'unknown').trim().slice(0, 300); };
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
function check(scene) {
  let triangles = 0, objects = 0, lights = 0, shadows = 0;
  scene.traverseVisible((o) => {
    objects++;
    if (o.isLight) { lights++; if (o.castShadow && o.shadow) { shadows++; const s = o.shadow.mapSize; s.set(Math.min(s.x, LIMIT.shadowMap), Math.min(s.y, LIMIT.shadowMap)); } }
    const g = o.geometry; if (!g || !g.attributes || !g.attributes.position) return;
    const n = (g.index || g.attributes.position).count, times = o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry && isFinite(g.instanceCount) ? g.instanceCount : 1;
    triangles += n / 3 * times;
  });
  const over = (what, n, max) => { if (n > max) throw new Error('Too many ' + what + ': ' + Math.round(n) + ', the limit is ' + max); };
  over('triangles', triangles, LIMIT.triangles); over('objects', objects, LIMIT.objects); over('lights', lights, LIMIT.lights); over('lights with castShadow', shadows, LIMIT.shadowLights);
  const all = texturesOf(scene); over('textures', all.size, LIMIT.textures);
  for (const x of all) { const i = x.image; if (i && (i.width > LIMIT.texture || i.height > LIMIT.texture)) throw new Error('A texture may be at most ' + LIMIT.texture + ' px wide and high'); }
}

function pose(t) {
  seed(); made.update(t);
  const camera = made.camera;
  if (camera.isPerspectiveCamera) camera.aspect = W / H;
  camera.updateProjectionMatrix();
  if (library) library.frame(camera);
}
function paint(t, w, h) {
  pose(t); check(made.scene);
  if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
  renderer.render(made.scene, made.camera);
  if (lost || gl.isContextLost()) throw new Unavailable(NO_WEBGL);
  if (shaderError) { const e = shaderError; shaderError = ''; throw new Error('A shader does not compile: ' + e); }
}
// Everything update() can change in the scene, as numbers. Used once per load to catch code that depends on
// earlier calls (rotation += ...): scrubbing and export jump in time, so such code gives another picture.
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
function checkRepeats(k) { // k: 1 for a movement of 3 seconds
  pose(0.7 * k); const a = snapshot(); pose(1.9 * k); pose(2.6 * k); pose(0.7 * k); const b = snapshot();
  if (a.length !== b.length || a.some((v, i) => Math.abs(v - b[i]) > 1e-4 * Math.max(1, Math.abs(v)))) throw new Error('update(t) must set everything from t alone: calling it again with the same t gave another picture. Do not add to earlier values and do not create or remove objects in update.');
}
function free() {
  try { if (made) { for (const x of texturesOf(made.scene)) x.dispose(); made.scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); for (const m of materials(o)) m && m.dispose(); if (o.dispose) o.dispose(); }); } } catch (e) {}
  try { if (library) library.free(); } catch (e) {}
  try { if (renderer) { renderer.dispose(); renderer.forceContextLoss(); } } catch (e) {}
  made = renderer = gl = canvas = T = library = null;
}
const fail = (id, e) => post({ id, ok: false, error: String(e && e.message || e), unavailable: e instanceof Unavailable });
self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.cmd === 'load') {
    try {
      W = m.w; H = m.h; start(m.lib);
      const lib = Object.assign({}, T); delete lib.WebGLRenderer;
      if (m.library) { library = new Function('T', 'input', m.library.source)(T, { items: m.library.items, seconds: m.seconds || 3, loops: !m.seconds, w: W, h: H }); await library.open(); }
      const build = new Function('LIB', m.code + '\\n;return (typeof build === "function") ? build : null;')(library && library.LIB);
      if (!build) throw new Error('Code must define function build(THREE, w, h)');
      seed(); made = build(lib, W, H, library && library.LIB);
      if (!made || !made.scene || !made.scene.isScene) throw new Error('build must return { scene, camera, update } with a THREE.Scene');
      if (!made.camera || !made.camera.isCamera) throw new Error('build must return a camera (THREE.PerspectiveCamera or THREE.OrthographicCamera)');
      if (typeof made.update !== 'function') throw new Error('build must return update(t)');
      check(made.scene); checkRepeats((m.seconds || 3) / 3); if (library) library.warm(renderer, made.scene, made.camera, () => paint(0, 64, 36)); paint(0, 64, 36);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the GPU, so slow scenes meet the time limit here
      post({ id: m.id, ok: true });
    } catch (e) { free(); fail(m.id, e); }
  } else if (m.cmd === 'render') {
    try {
      if (lost) throw new Unavailable(NO_WEBGL);
      if (!made) throw new Error('No 3D code is loaded');
      paint(m.t, m.ow || W, m.oh || H);
      const bmp = canvas.transferToImageBitmap();
      post({ id: m.id, ok: true, bmp }, [bmp]);
    } catch (e) { fail(m.id, e); }
  } else if (m.cmd === 'free') { free(); post({ id: m.id, ok: true }); }
};
`;

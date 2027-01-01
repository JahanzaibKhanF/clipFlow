/**
 * The `LIB` helper for 3D drawings. This text runs inside the closed 3D worker (threeSandbox.ts), after the dangerous
 * globals are gone, and only for code that uses LIB. It has no network: the page hands the files in (library.ts).
 * Everything follows from the scene and t alone, so preview, export and a reopened project show the same pictures.
 * A file that is missing gives a simple shape or a plain surface of the right size and colour, never an error.
 */
export const LIBRARY_WORKER = String.raw`
const items = input.items, seconds = input.seconds, loops = input.loops, W = input.w, H = input.h;
const names = Object.keys(items), made = [], frames = [], warm = { on: false }, geometries = new Map(), textures = new Map();
const keep = (x) => { made.push(x); return x; };
const SIMPLE = { material: '#8a8a86', model: '#8a8a86' };
// "Bark", "bark" and "tree" (for tree_1) all find something.
function find(name, kind) {
  const want = String(name).toLowerCase().trim(), fit = names.filter((n) => items[n].info.kind === kind);
  const hit = fit.find((n) => n === want) || fit.find((n) => n.startsWith(want)) || fit.find((n) => want.startsWith(n.split('_')[0]));
  return hit ? { name: hit, ...items[hit] } : { name: want, info: { kind, size: kind === 'model' ? [1, 1, 1] : 1, color: SIMPLE[kind] } };
}
// ---- Files
async function open() {
  await Promise.all(names.map(async (n) => {
    const it = items[n]; if (!it.data) return;
    try {
      const head = new Uint32Array(it.data, 0, 1)[0]; it.json = JSON.parse(new TextDecoder().decode(new Uint8Array(it.data, 4, head))); it.at = 4 + head; it.pictures = {};
      const all = new Set(), add = (v) => { if (Array.isArray(v)) all.add(v); }; if (it.info.kind === 'material') ['color', 'normal', 'rough'].forEach((k) => add(it.json[k])); add(it.json.picture); for (const m of Object.values(it.json.mats || {})) ['map', 'shape', 'normal'].forEach((k) => add(m[k]));
      await Promise.all([...all].map(async (v) => { it.pictures[v[0]] = await createImageBitmap(new Blob([new Uint8Array(it.data, it.at + v[0], v[1])], { type: 'image/webp' }), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }));
    } catch (e) { delete it.json; }
  }));
}
function texture(it, v, color) {
  const key = it.name + v[0]; if (textures.has(key)) return textures.get(key);
  const x = keep(new T.Texture(it.pictures[v[0]])); x.flipY = false; x.wrapS = x.wrapT = T.RepeatWrapping; x.anisotropy = 4; x.colorSpace = color ? T.SRGBColorSpace : T.NoColorSpace; x.needsUpdate = true; textures.set(key, x); return x;
}
const over = (color, mean) => { const c = new T.Color(color); return c.setRGB(c.r / Math.max(0.004, mean[0]), c.g / Math.max(0.004, mean[1]), c.b / Math.max(0.004, mean[2]), T.LinearSRGBColorSpace); };

// ---- Materials: laid on any shape from three sides, in metres, so no shape needs uv coordinates
function material(name, o) {
  o = o || {}; const it = find(name, 'material'), mean = it.info.mean, metal = name === 'metal' || it.name === 'metal';
  const m = new T.MeshStandardMaterial({ roughness: o.roughness !== undefined ? o.roughness : 1, metalness: metal ? 0.9 : 0 });
  if (o.color !== undefined) m.color.set(o.color); else if (mean) m.color.setRGB(mean[0], mean[1], mean[2], T.LinearSRGBColorSpace); else m.color.set(it.info.color);
  if (!it.json) { m.roughness = it.info.rough || 0.8; return m; }
  const u = { libMap: { value: texture(it, it.json.color, true) }, libNormal: { value: texture(it, it.json.normal) }, libRough: { value: texture(it, it.json.rough) }, libSize: { value: o.size > 0 ? o.size : it.json.size }, libMean: { value: new T.Vector3(...mean) } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = 'varying vec3 vLibP; varying vec3 vLibN; flat varying mat3 vLibM;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' +
      'mat3 libO = mat3(modelMatrix), libR = normalMatrix;\n#ifdef USE_INSTANCING\nlibO = libO * mat3(instanceMatrix); libR = libR * mat3(instanceMatrix);\n#endif\n' +
      'vLibP = position * vec3(length(libO[0]), length(libO[1]), length(libO[2])); vLibN = normal; vLibM = mat3(normalize(libR[0]), normalize(libR[1]), normalize(libR[2]));');
    s.fragmentShader = 'varying vec3 vLibP; varying vec3 vLibN; flat varying mat3 vLibM; uniform sampler2D libMap, libNormal, libRough; uniform float libSize; uniform vec3 libMean;\n' + s.fragmentShader
      .replace('#include <map_fragment>',
        'vec3 libW = pow(abs(normalize(vLibN)), vec3(5.0)); libW /= libW.x + libW.y + libW.z; vec3 libP = vLibP / libSize, libX = dFdx(libP), libY = dFdy(libP), libC = vec3(0.0), libD = vec3(0.0), libF = vec3(0.0); float libG = 0.0;\n' +
        // A second, much larger view of the same picture hides the repeating pattern. Everything repeats after 8 sizes, so a loop can close.
        '#define LIB(w, s, e) if (w > 0.03) { vec2 q = libP.s, a = libX.s, b = libY.s; libC += w * textureGrad(libMap, q, a, b).rgb; libF += w * textureGrad(libMap, q * 0.125 + 0.37, a * 0.125, b * 0.125).rgb; libG += w * textureGrad(libRough, q, a, b).g; vec2 d = textureGrad(libNormal, q, a, b).xy * 2.0 - 1.0; libD += w * (e); }\n' +
        'LIB(libW.x, zy, vec3(0.0, d.y, d.x)) LIB(libW.y, xz, vec3(d.x, 0.0, d.y)) LIB(libW.z, xy, vec3(d.x, d.y, 0.0))\n' +
        'float libV = clamp(dot(libF, vec3(0.3, 0.6, 0.1)) / dot(libMean, vec3(0.3, 0.6, 0.1)), 0.5, 1.6), libA = smoothstep(0.004, 0.03, max(length(libX), length(libY))) * 0.75;\n' +
        'diffuseColor.rgb *= min(mix(libC * mix(1.0, libV, 0.45), libF, libA) / libMean, vec3(6.0));')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = ' + (metal ? 'roughness * libG' : 'roughness * mix(libG, 1.0, 0.45)') + ';')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + vLibM * libD * faceDirection);');
  };
  m.customProgramCacheKey = () => 'lib-' + metal;
  m.clone = () => { const c = material(name, o); c.color.copy(m.color); c.roughness = m.roughness; c.metalness = m.metalness; c.side = m.side; return c; };
  return m;
}

// ---- Light: a sky or a studio that lights everything, and one real light with soft shadows
const LIGHT = { day: { env: 0.6, sky: 0.95, sun: 3, color: '#fff3df' }, sunset: { env: 0.55, sky: 0.42, sun: 3, color: '#ffb070' }, night: { env: 0.17, sky: 0.13, sun: 0.9, color: '#a9c2ff' }, studio: { env: 0.5, sun: 2.7, color: '#ffffff', plain: '#cfd2d6' } };
function environment(scene, name, o) {
  if (scene && !scene.isScene) { const s = name && name.isScene ? name : null; o = s ? o : name; name = s ? scene : scene; scene = s; }
  o = o || {}; const it = find(name || 'day', 'environment'), L = LIGHT[it.name] || LIGHT.day, k = o.light > 0 ? o.light : 1, group = new T.Group(), v = it.info.sun || [0.5, 0.75, 0.4];
  let haze = new T.Color(it.name === 'night' ? '#0b1322' : it.name === 'sunset' ? '#e0a27c' : '#b9cde0');
  const sun = new T.DirectionalLight(L.color, L.sun * k); group.add(sun, sun.target); sun.name = 'sun';
  if (it.json) {
    const b = it.pictures[it.json.picture[0]], c = new OffscreenCanvas(b.width, b.height), x = c.getContext('2d'); x.drawImage(b, 0, 0); const d = x.getImageData(0, 0, b.width, b.height).data, lin = [], half = [];
    for (let i = 0; i < 256; i++) { lin.push((2 ** (i / it.json.scale) - 1) / 16); half.push(T.DataUtils.toHalfFloat(lin[i])); }
    const out = new Uint16Array(d.length); for (let i = 0; i < d.length; i += 4) { out[i] = half[d[i]]; out[i + 1] = half[d[i + 1]]; out[i + 2] = half[d[i + 2]]; out[i + 3] = 15360; }
    const sky = keep(new T.DataTexture(out, b.width, b.height, T.RGBAFormat, T.HalfFloatType)); sky.mapping = T.EquirectangularReflectionMapping; sky.colorSpace = T.LinearSRGBColorSpace; sky.minFilter = sky.magFilter = T.LinearFilter; sky.wrapS = T.RepeatWrapping; sky.needsUpdate = true;
    const row = Math.round(b.height * 0.515), sum = [0, 0, 0]; for (let y = row; y < row + 6; y++) for (let q = 0; q < b.width; q++) for (let a = 0; a < 3; a++) sum[a] += lin[d[(y * b.width + q) * 4 + a]] / b.width / 6;
    const even = (L.sky || 1) * 0.5 / it.info.light; haze.setRGB(sum[0] * even, sum[1] * even, sum[2] * even, T.LinearSRGBColorSpace);
    if (scene) { scene.environment = sky; scene.environmentIntensity = L.env * k / it.info.light; if (o.background !== false) { scene.background = L.plain ? new T.Color(L.plain) : sky; scene.backgroundIntensity = L.plain ? 1 : even; } }
  } else { group.add(new T.HemisphereLight(haze, '#6b6357', (L.env || 1) * 3 * k)); if (scene && o.background !== false) scene.background = L.plain ? new T.Color(L.plain) : haze.clone(); }
  if (scene && o.background !== false && !L.plain && !scene.fog && o.fog !== false) { const far = o.fog > 0 ? o.fog : 260; scene.fog = new T.Fog(haze, far * 0.12, far); }
  const dir = new T.Vector3(v[0], Math.max(v[1], 0.24), v[2]).normalize(), side = new T.Vector3(), up = new T.Vector3(), eye = new T.Vector3(), look = new T.Vector3(), at = new T.Vector3(), q = new T.Quaternion();
  const s = sun.shadow; sun.castShadow = o.shadows !== false; s.mapSize.set(2048, 2048); s.radius = it.name === 'studio' ? 5 : 2.5; side.crossVectors(new T.Vector3(0, 1, 0), dir).normalize(); up.crossVectors(dir, side);
  // The shadow picture covers what the camera sees of the ground: fine for a cup, wide for a landscape.
  frames.push((camera) => {
    camera.getWorldPosition(eye); camera.getWorldQuaternion(q); const tilt = camera.isPerspectiveCamera ? Math.tan(camera.fov * Math.PI / 360) * 0.5 : 0; look.set(0, -tilt, -1).normalize().applyQuaternion(q);
    let d = look.y < -0.02 ? eye.y / -look.y : Infinity; if (!(d > 0) || d > 42) d = Math.min(42, Math.max(4, Math.abs(eye.y) * 9)); const r = 1.25 ** Math.ceil(Math.log(Math.max(0.6, d * 1.15)) / Math.log(1.25)), texel = r * 2 / 2048;
    at.copy(eye).addScaledVector(look, d); const a = Math.round(at.dot(side) / texel) * texel, b = Math.round(at.dot(up) / texel) * texel, c = at.dot(dir);
    at.set(0, 0, 0).addScaledVector(side, a).addScaledVector(up, b).addScaledVector(dir, c); const back = r + 40; sun.target.position.copy(at); sun.position.copy(at).addScaledVector(dir, back);
    const cam = s.camera; cam.left = cam.bottom = -r; cam.right = cam.top = r; cam.near = 0.1; cam.far = back + r * 1.5; cam.updateProjectionMatrix(); s.bias = -0.00012; s.normalBias = texel * 1.6; group.updateMatrixWorld(true);
  });
  if (scene) scene.add(group); group.sun = sun; group.direction = dir.clone(); return group;
}

// ---- Models
function shape(it, p, i) {
  const key = it.name + i; if (geometries.has(key)) return geometries.get(key);
  const g = keep(new T.BufferGeometry()), at = it.at, pos = new Float32Array(p.n * 3), q = new Uint16Array(it.data, at + p.pos, p.n * 3); for (let k = 0; k < pos.length; k++) pos[k] = p.lo[k % 3] + q[k] / 65535 * (p.hi[k % 3] - p.lo[k % 3]);
  g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('normal', new T.BufferAttribute(new Int8Array(it.data, at + p.nor, p.n * 3), 3, true)); g.setIndex(new T.BufferAttribute(new Uint16Array(it.data, at + p.idx[0], p.idx[1]), 1));
  if (p.uv) { const u = new Uint16Array(it.data, at + p.uv[0], p.n * 2), f = new Float32Array(u.length); for (let k = 0; k < f.length; k++) f[k] = p.uv[1] + u[k] / 65535 * (p.uv[2] - p.uv[1]); g.setAttribute('uv', new T.BufferAttribute(f, 2)); }
  if (p.bone !== undefined) { g.setAttribute('skinIndex', new T.BufferAttribute(new Uint8Array(it.data, at + p.bone, p.n * 4), 4)); g.setAttribute('skinWeight', new T.BufferAttribute(new Uint8Array(it.data, at + p.weight, p.n * 4), 4, true)); }
  geometries.set(key, g); return g;
}
function surface(it, s, o) {
  const color = s.main === 2 ? o.color2 : s.main ? o.color : undefined;
  if (s.library) return material(s.library, { color: color || s.color });
  const m = new (s.coat ? T.MeshPhysicalMaterial : T.MeshStandardMaterial)({ roughness: s.rough, metalness: s.metal || 0 }); if (s.coat) { m.clearcoat = s.coat; m.clearcoatRoughness = 0.06; }
  if (s.map) { m.map = texture(it, s.map, true); if (color || s.color) m.color.copy(over(color || s.color, s.mean)); } else { m.color.set(color || s.color); if (s.dim) m.color.multiplyScalar(s.dim); }
  if (s.normal) m.normalMap = texture(it, s.normal); if (s.shape) { m.alphaMap = texture(it, s.shape); m.alphaTest = 0.42; } if (s.double) m.side = T.DoubleSide; if (s.glow) { m.emissive.set(s.glow); m.emissiveIntensity = s.power; } if (s.glass) m.envMapIntensity = 1.3;
  return m;
}
function simple(it, o) { // the file is missing
  const g = new T.Group(), [w, h, d] = it.info.size, m = new T.MeshStandardMaterial({ color: o.color || it.info.color, roughness: 0.7 }), add = (geometry, mat, y, sx, sy, sz) => { const x = new T.Mesh(geometry, mat); x.position.y = y; x.scale.set(sx, sy, sz); x.castShadow = x.receiveShadow = true; g.add(x); };
  if (it.info.far && h > 3) { add(new T.CylinderGeometry(0.35, 0.5, 1, 10), new T.MeshStandardMaterial({ color: '#5b4632', roughness: 0.9 }), h * 0.3, h * 0.06, h * 0.6, h * 0.06); add(new T.IcosahedronGeometry(0.5, 2), m, h * 0.68, w * 0.9, h * 0.64, d * 0.9); }
  else if (it.info.far) add(new T.SphereGeometry(0.5, 16, 10), m, h * 0.4, w, h, d); else add(new T.CapsuleGeometry(0.3, 0.4, 6, 16), m, h / 2, w / 0.6, h, d / 0.6);
  return g;
}
function model(name, o) {
  o = typeof o === 'object' && o ? o : o ? { color: o } : {}; const it = find(name, 'model'), g = it.json ? new T.Group() : simple(it, o), s = it.info.size; g.name = it.name;
  const size = o.height > 0 ? o.height / s[1] : o.size > 0 ? o.size : 1; g.size = { width: s[0] * size, height: s[1] * size, length: s[2] * size }; g.speeds = Object.assign({}, it.info.moves); for (const k in g.speeds) g.speeds[k] *= size; g.animate = () => g; g.roll = () => g;
  if (size !== 1) { const inner = new T.Group(); while (g.children.length) inner.add(g.children[0]); g.add(inner); inner.scale.setScalar(size); g.inner = inner; } const to = g.inner || g;
  if (!it.json) return g;
  const j = it.json, mats = {}, nodes = {}; for (const n in j.mats) mats[n] = surface(it, j.mats[n], o);
  let skeleton, bones; if (j.bones) { const r = new Float32Array(it.data, it.at + j.rest, j.bones * 7), inv = []; bones = []; for (let i = 0; i < j.bones; i++) { const b = new T.Bone(); b.position.fromArray(r, i * 7); b.quaternion.fromArray(r, i * 7 + 3); b.updateMatrix(); inv.push(b.matrix.clone().invert()); bones.push(b); to.add(b); } skeleton = keep(new T.Skeleton(bones, inv)); }
  for (const n in j.nodes) { const x = nodes[n] = new T.Group(); x.position.fromArray(j.nodes[n]); x.rotation.order = 'YXZ'; to.add(x); }
  j.parts.forEach((p, i) => { if (p.far) return; const x = skeleton ? new T.SkinnedMesh(shape(it, p, i), mats[p.mat]) : new T.Mesh(shape(it, p, i), mats[p.mat]); if (skeleton) { x.bind(skeleton, new T.Matrix4()); x.frustumCulled = false; } x.castShadow = x.receiveShadow = true; (nodes[p.node] || to).add(x); });
  if (j.wheel) g.roll = (metres, steer) => { for (const n in nodes) if (n !== 'body') { nodes[n].rotation.x = (metres || 0) / (j.wheel * size) % (Math.PI * 2); if (n !== 'back') nodes[n].rotation.y = steer || 0; } return g; };
  if (j.clips) { const a = new T.Quaternion(), b = new T.Quaternion();
    g.animate = (move, t, speed) => {
      const c = j.clips[move] || j.clips[Object.keys(j.clips)[0]]; let long = c.seconds; const k = speed > 0 && c.speed ? speed / (c.speed * size) : 1; long /= k; if (loops) long = seconds / Math.max(1, Math.round(seconds / long)); // a loop ends where it began
      const n = j.bones, P = c.P || (c.P = new Uint16Array(it.data, it.at + c.pos, c.frames * n * 3)), R = c.R || (c.R = new Int16Array(it.data, it.at + c.rot, c.frames * n * 4)), f = (((t || 0) / long % 1 + 1) % 1) * c.frames, f0 = Math.floor(f) % c.frames, f1 = (f0 + 1) % c.frames, m = f - Math.floor(f), w = (c.hi - c.lo) / 65535;
      bones.forEach((x, i) => { const p = (f0 * n + i) * 3, r = (f1 * n + i) * 3, e = (q) => c.lo + (P[p + q] + (P[r + q] - P[p + q]) * m) * w; x.position.set(e(0), e(1), e(2)); a.fromArray(R, (f0 * n + i) * 4).normalize(); b.fromArray(R, (f1 * n + i) * 4).normalize(); x.quaternion.slerpQuaternions(a, b, m); }); return g;
    }; g.animate(Object.keys(j.clips).includes('idle') ? 'idle' : Object.keys(j.clips)[0], 0); }
  return g;
}
/** Many of the same: detailed ones near the camera, light ones far away, none outside the view. */
function copies(name, list, o) {
  o = o || {}; const it = find(name, 'model'), group = new T.Group(), many = Array.from(list || [], (p) => (Array.isArray(p) ? { x: p[0], z: p[1], size: p[2], turn: p[3] } : p.isVector3 ? { x: p.x, y: p.y, z: p.z } : p)).slice(0, 4000); group.name = it.name + ' copies'; group.animate = () => group;
  if (!it.json || it.json.bones) { const all = many.slice(0, it.json ? 20 : 300).map((p) => { const m = model(name, Object.assign({}, o, p.color ? { color: p.color } : {}, { size: p.size || 1 })); m.position.set(p.x || 0, p.y || 0, p.z || 0); m.rotation.y = p.turn || 0; group.add(m); return m; }); group.animate = (move, t, speed) => { all.forEach((m, i) => m.animate(move, t + i * 0.37, speed)); return group; }; return group; }
  const j = it.json, mats = {}, [sx, sy, sz] = it.info.size, radius = Math.hypot(sx, sy, sz) / 2, hasFar = !!it.info.far, mesh = (p, i) => { const x = new T.InstancedMesh(shape(it, p, i), mats[p.mat] || (mats[p.mat] = surface(it, j.mats[p.mat], o)), many.length); x.frustumCulled = false; x.castShadow = sy > 0.6; x.receiveShadow = true; x.node = new T.Matrix4().setPosition(...(j.nodes[p.node] || [0, 0, 0])); x.main = j.mats[p.mat].main; x.count = 0; if (x.main) x.setColorAt(0, new T.Color(1, 1, 1)); group.add(x); return x; };
  const near = [], far = []; j.parts.forEach((p, i) => (p.far ? far : near).push(mesh(p, i)));
  const base = new T.Color(o.color || it.info.color), all = many.map((p, i) => { const size = p.size || 1, m = new T.Matrix4().compose(new T.Vector3(p.x || 0, p.y || 0, p.z || 0), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), p.turn === undefined ? i * 2.4 : p.turn), new T.Vector3(size, size, size)), r = Math.sin(size * 57.3 + (p.turn === undefined ? i + 1 : p.turn) * 127.1) * 43758.5453, c = new T.Color(1, 1, 1);
    if (p.color) { const q = new T.Color(p.color); c.setRGB(q.r / Math.max(0.01, base.r), q.g / Math.max(0.01, base.g), q.b / Math.max(0.01, base.b)); } else if (hasFar) { const v = r - Math.floor(r); c.setRGB(0.8 + v * 0.35, 0.86 + v * 0.22, 0.8 + v * 0.2); } return { m, c, at: new T.Vector3(p.x || 0, (p.y || 0) + sy * size / 2, p.z || 0), r: radius * size, d: 0 }; });
  const view = new T.Matrix4(), frustum = new T.Frustum(), eye = new T.Vector3(), ball = new T.Sphere(), M = new T.Matrix4(), most = hasFar ? Math.max(4, Math.floor(45000 / it.info.triangles)) : Infinity;
  const fill = (meshes, chosen) => { for (const x of meshes) { const a = x.instanceMatrix.array; a.fill(0); chosen.forEach((c, i) => { M.multiplyMatrices(c.m, x.node); M.toArray(a, i * 16); if (x.main) c.c.toArray(x.instanceColor.array, i * 3); }); x.count = chosen.length; x.visible = chosen.length > 0; x.instanceMatrix.needsUpdate = true; if (x.main) x.instanceColor.needsUpdate = true; } };
  frames.push((camera) => {
    if (warm.on) { fill(near, all.slice(0, 1)); fill(far, all.slice(0, 1)); return; }
    group.updateWorldMatrix(true, false); view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.matrixWorld); frustum.setFromProjectionMatrix(view); camera.getWorldPosition(eye); group.worldToLocal(eye);
    const seen = []; for (const c of all) { ball.center.copy(c.at); ball.radius = c.r * (sy > 0.6 ? 1.8 : 1); if (!frustum.intersectsSphere(ball)) continue; c.d = c.at.distanceTo(eye) / c.r; seen.push(c); } seen.sort((a, b) => a.d - b.d || a.at.x - b.at.x || a.at.z - b.at.z);
    let n = 0; if (!hasFar) n = seen.length; else while (n < seen.length && n < most && seen[n].d < 9) n++; fill(near, seen.slice(0, n)); fill(far, seen.slice(n));
  });
  return group;
}
return {
  open,
  LIB: { material, environment, model, copies, names },
  frame(camera) { camera.updateWorldMatrix(true, false); camera.matrixWorldInverse.copy(camera.matrixWorld).invert(); for (const f of frames) f(camera); },
  /** One small picture with everything in it, so that nothing has to be prepared while the film plays. */
  warm(renderer, scene, camera, paint) {
    warm.on = true; const hidden = []; scene.traverse((o) => { if (o.isMesh && o.frustumCulled) { o.frustumCulled = false; hidden.push(o); } });
    try { for (const x of textures.values()) renderer.initTexture(x); paint(); } finally { warm.on = false; for (const o of hidden) o.frustumCulled = true; }
  },
  free() { for (const x of made) try { x.dispose(); } catch (e) {} for (const n of names) for (const b of Object.values(items[n].pictures || {})) try { b.close(); } catch (e) {} },
};`;

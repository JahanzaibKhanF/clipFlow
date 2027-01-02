/**
 * The `LIB` helper for 3D drawings. This text runs inside the closed 3D worker (threeSandbox.ts), after the dangerous
 * globals are gone, and only for code that uses LIB. It has no network: the page hands the files in (library.ts).
 * Everything follows from the scene and t alone, so preview, export and a reopened project show the same pictures.
 * A file that is missing gives a simple shape or a plain surface of the right size and colour, never an error. A model
 * that the list does not have gives an empty group and a note.
 * Code written by an AI calls these helpers in many natural ways: arguments in another order, a group of copies used
 * like a list, an environment without a scene. All of that works or does nothing; it never stops the drawing.
 */
/** Other words for the four lights. "day" is used for everything else. */
export const LIGHT_WORDS: Record<string, string> = { sunset: "sunset|dusk|dawn|evening|golden|sunrise", night: "night|moon|midnight", studio: "studio|product|indoor|showroom" };
/**
 * Clear names for items whose own name can be misread (saved drawings use the old one, which stays), and the words that
 * people naturally use for an item.
 */
export const OTHER_NAMES: Record<string, string> = {
  fallen_leaves: "leaves", leaf_litter: "leaves", man: "person", boy: "person", girl: "woman", conifer: "tree_2", pine: "tree_2", boulder: "rock_1", kitten: "cat", puppy: "dog", eagle: "bird",
  airplane: "plane", aeroplane: "plane", bike: "bicycle", boat: "sailboat", ship: "sailboat", cottage: "house", building: "tower", skyscraper: "tower", apartment: "tower", lamp_post: "street_lamp", streetlight: "street_lamp", street_light: "street_lamp", flower: "flowers", palm_tree: "palm",
};
/** A surface asked for under these words means green leaves, never the fallen brown ones. It is the grass picture in green. */
export const GREEN_WORDS = "foliage|green_?leaves|leafy|hedge|canopy|tree_?top|ivy";
export const LIBRARY_WORKER = String.raw`
const OTHER_NAMES = ${JSON.stringify(OTHER_NAMES)}, GREEN = new RegExp('^(${GREEN_WORDS})'), WATER = /^(water|sea|ocean|lake|river|pond|waves?)($|_)/, clock = { value: 0 };
const LIGHT_WORDS = ${JSON.stringify(LIGHT_WORDS)};
const items = input.items, seconds = input.seconds, loops = input.loops, W = input.w, H = input.h;
const names = Object.keys(items), made = new Set(), frames = [], notes = new Set(), lights = [], groups = [], players = [], skies = new Map(), warm = { on: false }, geometries = new Map(), textures = new Map();
let now = 0, mine = []; // mine: what belongs to one scene only
const keep = (x) => { made.add(x); return x; }, own = (x) => { mine.push(x); return x; };
const SIMPLE = { material: '#8a8a86', model: '#8a8a86' };
const num = (v, or) => { if (typeof v === 'string' && v.trim()) v = Number(v); return typeof v === 'number' && isFinite(v) ? v : or; }, above = (v, or) => (num(v, 0) > 0 ? num(v, 0) : or);
/** Three numbers from a vector, a list or { x, y, z }. */
const three = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' && ('x' in v || 'y' in v || 'z' in v) ? [v.x, v.y, v.z] : null);
/** The arguments by what they are, in any order. */
function sort(args) {
  const r = { texts: [], numbers: [], o: {} };
  for (const a of args) {
    if (a === null || a === undefined || a.REVISION) continue; // THREE itself
    if (typeof a === 'string') r.texts.push(a); else if (typeof a === 'number') { if (isFinite(a)) r.numbers.push(a); } else if (typeof a === 'function') r.make = a; else if (typeof a !== 'object') continue;
    else if (a.isObject3D) { if (!r.parent || a.isScene) r.parent = a; } else if (a.isColor) r.o.color = a; else if (a.isVector3) r.o.position = a; else if (typeof a[Symbol.iterator] === 'function') r.list = a; else Object.assign(r.o, a);
  }
  const o = r.o; r.name = r.texts[0]; if (r.name === undefined) r.name = [o.name, o.type, o.model, o.kind].find((v) => typeof v === 'string');
  if (o.color === undefined) { const c = r.texts.slice(1).find((x) => x !== r.name); if (c) o.color = c; } if (o.color === null) delete o.color;
  return r;
}
// "Bark", "bark" and "tree" (for tree_1) all find something.
function find(name, kind) {
  const said = String(name).toLowerCase().trim().replace(/[\s-]+/g, '_'), want = OTHER_NAMES[said] || said, fit = names.filter((n) => items[n].info.kind === kind);
  // A short name inside a longer word is usually another thing ("carpet", "catapult").
  const hit = fit.find((n) => n === want) || fit.find((n) => n.startsWith(want)) || fit.find((n) => { const base = n.split('_')[0]; return want.startsWith(base) && (base.length > 3 || /^(s|es)?($|[_\d])/.test(want.slice(base.length))); });
  if (!hit && kind === 'model') notes.add('LIB has no model called "' + String(name).slice(0, 40) + '": take a name of the list or build this thing yourself');
  return hit ? { name: hit, ...items[hit] } : { name: want, unknown: true, info: { kind, size: kind === 'model' ? [1, 1, 1] : 1, color: SIMPLE[kind] } };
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
// Surfaces without a made pattern (no boards, bricks or threads) are laid in shifted patches, so nothing is seen twice. The patches repeat after 8 sizes too.
const NATURAL = { grass: 1, soil: 1, sand: 1, rock: 1, leaves: 1, concrete: 1 };
const PATCHES = 'float libH(vec2 v) { return fract(sin(dot(mod(v, 8.0), vec2(12.71, 31.17))) * 437.585); }\nfloat libPatch(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(libH(i), libH(i + vec2(1.0, 0.0)), f.x), mix(libH(i + vec2(0.0, 1.0)), libH(i + 1.0), f.x), f.y); }\n' +
  'vec4 libTwo(sampler2D m, vec2 q, vec2 a, vec2 b, vec3 k) { vec4 x = textureGrad(m, q + sin(vec2(3.0, 7.0) * k.x), a, b); return k.y < 0.002 ? x : k.y > 0.998 ? textureGrad(m, q + sin(vec2(3.0, 7.0) * (k.x + 1.0)), a, b) : mix(x, textureGrad(m, q + sin(vec2(3.0, 7.0) * (k.x + 1.0)), a, b), k.y); }\n';
const MORE = ['metalness', 'side', 'transparent', 'opacity', 'emissiveIntensity', 'flatShading', 'envMapIntensity', 'wireframe', 'depthWrite', 'alphaTest', 'visible'];
function material(...args) {
  const a = sort(args), o = a.o; let name = a.name; if (a.numbers.length && o.color === undefined) o.color = a.numbers[0]; if (name && name[0] === '#') { if (o.color === undefined) o.color = name; name = 'plain'; }
  const word = String(name).toLowerCase().trim().replace(/[\s-]+/g, '_'); if (WATER.test(word)) return water(o); const green = GREEN.test(word); if (green) { if (o.color === undefined) o.color = '#3f6b22'; name = 'grass'; }
  const it = find(name, 'material'), mean = it.info.mean, metal = name === 'metal' || it.name === 'metal', natural = !!NATURAL[it.name];
  const m = new T.MeshStandardMaterial({ roughness: num(o.roughness, 1), metalness: metal ? 0.9 : 0 }); if (green || it.name === 'leaves') m.userData.leaves = { green, color: o.color };
  for (const k of MORE) if (typeof o[k] === (['side', 'opacity', 'emissiveIntensity', 'metalness', 'envMapIntensity', 'alphaTest'].includes(k) ? 'number' : 'boolean')) m[k] = o[k]; if (o.emissive !== undefined && o.emissive !== null) m.emissive.set(o.emissive); if (m.opacity < 1) m.transparent = true;
  if (o.color !== undefined) m.color.set(o.color); else if (mean) m.color.setRGB(mean[0], mean[1], mean[2], T.LinearSRGBColorSpace); else m.color.set(it.info.color);
  if (!it.json) { m.roughness = num(o.roughness, it.info.rough || 0.8); return m; }
  const u = { libMap: { value: texture(it, it.json.color, true) }, libNormal: { value: texture(it, it.json.normal) }, libRough: { value: texture(it, it.json.rough) }, libSize: { value: above(o.size, it.json.size) }, libMean: { value: new T.Vector3(...mean) } };
  const take = (t) => (natural ? 'libTwo(' + t + ', q, a, b, k)' : 'textureGrad(' + t + ', q, a, b)');
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = 'varying vec3 vLibP; varying vec3 vLibN; flat varying mat3 vLibM;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' +
      'mat3 libO = mat3(modelMatrix), libR = normalMatrix;\n#ifdef USE_INSTANCING\nlibO = libO * mat3(instanceMatrix); libR = libR * mat3(instanceMatrix);\n#endif\n' +
      'vLibP = position * vec3(length(libO[0]), length(libO[1]), length(libO[2])); vLibN = normal; vLibM = mat3(normalize(libR[0]), normalize(libR[1]), normalize(libR[2]));');
    s.fragmentShader = 'varying vec3 vLibP; varying vec3 vLibN; flat varying mat3 vLibM; uniform sampler2D libMap, libNormal, libRough; uniform float libSize; uniform vec3 libMean;\n' + (natural ? PATCHES : '') + s.fragmentShader
      .replace('#include <map_fragment>',
        'vec3 libW = pow(abs(normalize(vLibN)), vec3(5.0)); libW /= libW.x + libW.y + libW.z; vec3 libP = vLibP / libSize, libX = dFdx(libP), libY = dFdy(libP), libC = vec3(0.0), libD = vec3(0.0), libF = vec3(0.0); float libG = 0.0;\n' +
        // A second, much larger view of the same picture hides the repeating pattern. Everything repeats after 8 sizes, so a loop can close.
        '#define LIB(w, s, e) if (w > 0.03) { vec2 q = libP.s, a = libX.s, b = libY.s; ' + (natural ? 'float n = libPatch(q) * 5.0; vec3 k = vec3(floor(n), smoothstep(0.3, 0.7, fract(n)), 0.0); ' : '') + 'libC += w * ' + take('libMap') + '.rgb; libF += w * textureGrad(libMap, q * 0.125 + 0.37, a * 0.125, b * 0.125).rgb; libG += w * ' + take('libRough') + '.g; vec2 d = ' + take('libNormal') + '.xy * 2.0 - 1.0; libD += w * (e); }\n' +
        'LIB(libW.x, zy, vec3(0.0, d.y, d.x)) LIB(libW.y, xz, vec3(d.x, 0.0, d.y)) LIB(libW.z, xy, vec3(d.x, d.y, 0.0))\n' +
        'float libV = clamp(dot(libF, vec3(0.3, 0.6, 0.1)) / dot(libMean, vec3(0.3, 0.6, 0.1)), 0.5, 1.6), libA = smoothstep(0.004, 0.03, max(length(libX), length(libY))) * ' + (natural ? '0.15' : '0.75') + ';\n' +
        'diffuseColor.rgb *= min(mix(libC * mix(1.0, libV, ' + (natural ? '0.6' : '0.45') + '), libF, libA) / libMean, vec3(6.0));')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = ' + (metal ? 'roughness * libG' : 'roughness * mix(libG, 1.0, 0.45)') + ';')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + vLibM * libD * faceDirection);');
  };
  m.customProgramCacheKey = () => 'lib-' + metal + natural;
  m.clone = () => { const c = material(name, o); c.color.copy(m.color); c.emissive.copy(m.emissive); for (const k of ['roughness', ...MORE]) c[k] = m[k]; Object.assign(c.userData, m.userData); return c; };
  return m;
}

/** Water: many small waves that run over the surface by themselves. In a repeating drawing each wave comes round exactly, so the loop closes. */
function water(o) {
  const m = new T.MeshStandardMaterial({ color: o.color === undefined ? '#1d4f5c' : o.color, roughness: num(o.roughness, 0.07), metalness: 0 }), size = above(o.size, 1), list = []; if (o.opacity < 1) { m.transparent = true; m.opacity = o.opacity; }
  for (let i = 0; i < 9; i++) { const k = 2 * Math.PI / (size * 0.22 * 1.5 ** i), a = i * 2.39996 + 0.4, turns = Math.sqrt(9.81 * k) / (2 * Math.PI), w = loops ? Math.max(1, Math.round(turns * seconds)) / seconds : turns; list.push(new T.Vector4(Math.cos(a) * k, Math.sin(a) * k, w * 2 * Math.PI, 0.05 + 0.004 * i)); }
  m.onBeforeCompile = (s) => {
    s.uniforms.libWaves = { value: list }; s.uniforms.libTime = clock;
    s.vertexShader = 'varying vec2 vLibW;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvec4 libAt = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nlibAt = instanceMatrix * libAt;\n#endif\nvLibW = (modelMatrix * libAt).xz;');
    s.fragmentShader = 'varying vec2 vLibW; uniform vec4 libWaves[9]; uniform float libTime;\n' + s.fragmentShader
      // Waves smaller than a pixel would flicker: far away they become roughness instead.
      .replace('#include <roughnessmap_fragment>', 'float libLost = 0.0; vec2 libS = vec2(0.0); for (int i = 0; i < 9; i++) { vec4 q = libWaves[i]; float p = dot(q.xy, vLibW), see = 1.0 - smoothstep(0.6, 2.4, length(vec2(dFdx(p), dFdy(p)))); libS += normalize(q.xy) * cos(p - q.z * libTime + float(i) * 1.7 + 1.3 * sin(0.37 * dot(vec2(-q.y, q.x), vLibW))) * q.w * see; libLost += q.w * (1.0 - see); }\nfloat roughnessFactor = min(1.0, roughness + libLost * 0.5);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal - (viewMatrix * vec4(libS.x, 0.0, libS.y, 0.0)).xyz);');
  };
  m.customProgramCacheKey = () => 'lib-water'; m.clone = () => { const c = water(o); c.color.copy(m.color); for (const k of ['roughness', ...MORE]) c[k] = m[k]; return c; };
  return m;
}

// ---- Light: a sky or a studio that lights everything, and one real light with soft shadows
const LIGHT = { day: { env: 0.5, sky: 1, sun: 4, color: '#ffe8c6' }, sunset: { env: 0.55, sky: 0.42, sun: 3, color: '#ffb070' }, night: { env: 0.17, sky: 0.13, sun: 0.9, color: '#a9c2ff' }, studio: { env: 0.5, sun: 2.7, color: '#ffffff', plain: '#cfd2d6' } };
// For filmWorker.ts. clear: metres without haze; haze: how fast it grows after that; rays: only for a low sun; wide: how soft the edges of shadows are in an export.
const FILM = { day: { corners: 0.9, glow: 0.05, clear: 25, haze: 1 / 420, rays: 0, wide: 0.012 }, sunset: { corners: 0.85, glow: 0.1, clear: 12, haze: 1 / 260, rays: 0.5, wide: 0.02 }, night: { corners: 0.85, glow: 0.16, clear: 14, haze: 1 / 240, rays: 0, wide: 0.02 }, studio: { corners: 1, glow: 0.04, clear: 0, haze: 0, rays: 0, wide: 0.055 } };
function environment(...args) {
  const a = sort(args), o = a.o, scene = a.parent && a.parent.isScene ? a.parent : null, said = String(a.name || [o.preset, o.time, o.light].find((v) => typeof v === 'string') || 'day').toLowerCase();
  const it = find(LIGHT[said] ? said : Object.keys(LIGHT_WORDS).find((n) => new RegExp(LIGHT_WORDS[n]).test(said)) || 'day', 'environment'), L = LIGHT[it.name] || LIGHT.day, k = above(o.light, above(o.intensity, 1)), group = new T.Group(), v = it.info.sun || [0.5, 0.75, 0.4];
  let haze = new T.Color(it.name === 'night' ? '#0b1322' : it.name === 'sunset' ? '#e0a27c' : '#b9cde0');
  const sun = new T.DirectionalLight(L.color, L.sun * k); group.add(sun, sun.target); sun.name = 'sun';
  for (const e of lights.splice(0)) { // the newest light counts, two suns would be too bright
    e.group.removeFromParent(); frames.splice(frames.indexOf(e.follow), 1); if (e.scene && e.scene.fog === e.fog) e.scene.fog = null; if (e.scene && e.scene.background === e.back) e.scene.background = null;
  }
  const light = { group }, even = it.info.light ? (L.sky || 1) * 0.5 / it.info.light : 1; let sky = null; lights.push(light);
  if (it.json && skies.has(it.name)) { const e = skies.get(it.name); sky = e.sky; haze = e.haze.clone(); light.strip = e.strip; }
  else if (it.json) {
    const b = it.pictures[it.json.picture[0]], c = new OffscreenCanvas(b.width, b.height), x = c.getContext('2d'); x.drawImage(b, 0, 0); const d = x.getImageData(0, 0, b.width, b.height).data, lin = [], half = [];
    for (let i = 0; i < 256; i++) { lin.push((2 ** (i / it.json.scale) - 1) / 16); half.push(T.DataUtils.toHalfFloat(lin[i])); }
    const out = new Uint16Array(d.length); for (let i = 0; i < d.length; i += 4) { out[i] = half[d[i]]; out[i + 1] = half[d[i + 1]]; out[i + 2] = half[d[i + 2]]; out[i + 3] = 15360; }
    sky = keep(new T.DataTexture(out, b.width, b.height, T.RGBAFormat, T.HalfFloatType)); sky.mapping = T.EquirectangularReflectionMapping; sky.colorSpace = T.LinearSRGBColorSpace; sky.minFilter = sky.magFilter = T.LinearFilter; sky.wrapS = T.RepeatWrapping; sky.needsUpdate = true;
    const row = Math.round(b.height * 0.515), sum = [0, 0, 0]; for (let y = row; y < row + 6; y++) for (let q = 0; q < b.width; q++) for (let a = 0; a < 3; a++) sum[a] += lin[d[(y * b.width + q) * 4 + a]] / b.width / 6;
    haze.setRGB(sum[0] * even, sum[1] * even, sum[2] * even, T.LinearSRGBColorSpace);
    // The colour of the sky just above the horizon in 32 directions: far things fade into the sky behind them.
    const N = 32, ring = Array.from({ length: N }, () => [0, 0, 0, 0]), strip = new Uint16Array(N * 4); for (let y = row; y < row + 6; y++) for (let q = 0; q < b.width; q++) { const r = ring[Math.floor(q / b.width * N)], p = (y * b.width + q) * 4; for (let a = 0; a < 3; a++) r[a] += Math.min(4, lin[d[p + a]]); r[3]++; }
    for (let i = 0; i < N; i++) { for (let a = 0; a < 3; a++) { let v = 0; for (let k = -2; k < 3; k++) { const r = ring[(i + k + N) % N]; v += r[a] / r[3] * [0.1, 0.2, 0.4, 0.2, 0.1][k + 2]; } strip[i * 4 + a] = T.DataUtils.toHalfFloat(v); } strip[i * 4 + 3] = 15360; }
    light.strip = keep(new T.DataTexture(strip, N, 1, T.RGBAFormat, T.HalfFloatType)); light.strip.minFilter = light.strip.magFilter = T.LinearFilter; light.strip.wrapS = T.RepeatWrapping; light.strip.needsUpdate = true;
    skies.set(it.name, { sky, haze: haze.clone(), strip: light.strip });
  } else group.add(new T.HemisphereLight(haze, '#6b6357', (L.env || 1) * 3 * k));
  // gentle: what the code has set itself stays
  light.apply = (s, gentle) => {
    light.scene = s; if (sky && !(gentle && s.environment)) { s.environment = sky; s.environmentIntensity = L.env * k / it.info.light; }
    if (o.background === false) return; if (!(gentle && s.background)) { light.back = s.background = L.plain ? new T.Color(L.plain) : sky || haze.clone(); s.backgroundIntensity = L.plain || !sky ? 1 : even; }
    if (!L.plain && !s.fog && o.fog !== false) { const asked = above(o.fog, above(o.fog && o.fog.far, 0)); light.asked = asked > 0; light.fog = s.fog = asked ? new T.Fog(haze, asked * 0.2, asked) : new T.Fog(haze, 60, 500); } // by itself only far away, where the ground meets the sky
  };
  if (scene) light.apply(scene);
  const dir = new T.Vector3(v[0], Math.max(v[1], 0.24), v[2]).normalize(), side = new T.Vector3(), up = new T.Vector3(), eye = new T.Vector3(), look = new T.Vector3(), at = new T.Vector3(), q = new T.Quaternion();
  let detail = 2048; const s = sun.shadow; sun.castShadow = o.shadows !== false; s.mapSize.set(2048, 2048); const soft = it.name === 'studio' ? 5 : 2.5; s.radius = soft; side.crossVectors(new T.Vector3(0, 1, 0), dir).normalize(); up.crossVectors(dir, side);
  // The shadow picture covers what the camera sees of the ground: fine for a cup, wide for a landscape.
  frames.push(light.follow = (camera) => {
    camera.getWorldPosition(eye); camera.getWorldQuaternion(q); const tilt = camera.isPerspectiveCamera ? Math.tan(camera.fov * Math.PI / 360) * 0.5 : 0; look.set(0, -tilt, -1).normalize().applyQuaternion(q);
    let d = look.y < -0.02 ? eye.y / -look.y : Infinity; if (!(d > 0) || d > 42) d = Math.min(42, Math.max(4, Math.abs(eye.y) * 9)); const r = 1.25 ** Math.ceil(Math.log(Math.max(0.6, d * 1.15)) / Math.log(1.25)), texel = r * 2 / detail;
    at.copy(eye).addScaledVector(look, d); const a = Math.round(at.dot(side) / texel) * texel, b = Math.round(at.dot(up) / texel) * texel, c = at.dot(dir);
    at.set(0, 0, 0).addScaledVector(side, a).addScaledVector(up, b).addScaledVector(dir, c); const back = r + 40; sun.target.position.copy(at); sun.position.copy(at).addScaledVector(dir, back);
    const cam = s.camera; cam.left = cam.bottom = -r; cam.right = cam.top = r; cam.near = 0.1; cam.far = back + r * 1.5; cam.updateProjectionMatrix(); s.bias = -0.00012; s.normalBias = texel * 1.6; s.radius = soft * detail / 2048; group.updateMatrixWorld(true);
  });
  const film = Object.assign({ sun: new T.Vector3(...v).normalize() }, FILM[it.name] || FILM.day), rest = new T.Vector3(); let moved = false;
  film.move = (x, y) => { if (moved) sun.position.copy(rest); moved = x !== 0 || y !== 0; if (moved) { rest.copy(sun.position); const far = rest.distanceTo(at) * film.wide * 2; sun.position.addScaledVector(side, x * far).addScaledVector(up, y * far); } group.updateMatrixWorld(true); };
  // Only for pictures with a background. Haze by direction only under our own sky and where the code set no fog itself.
  // For an export: a finer shadow picture, if the graphics card has room for it.
  film.fine = () => { if (detail === 4096 || s.mapSize.x !== 2048) return; detail = 4096; s.mapSize.set(4096, 4096); sun.userData.fine = true; if (s.map) { s.map.dispose(); s.map = null; } light.follow(film.camera); };
  light.film = (s, camera) => { if (light.scene !== s || !s.background || !camera.isPerspectiveCamera || camera.view && camera.view.enabled) return null; film.asked = !!light.asked && s.fog === light.fog; film.strip = light.strip && s.background === sky && s.fog && s.fog === light.fog && !light.asked ? light.strip : null; film.even = s.backgroundIntensity; film.camera = camera; film.rays = s.background === sky ? (FILM[it.name] || FILM.day).rays : 0; return film; };
  if (a.parent) a.parent.add(group); group.sun = sun; group.direction = dir.clone(); return group;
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
// A gentle wind in leaves and grass: slow bending, each plant in its own time (the time follows from its size and turn, so a landscape that repeats can loop), and small quick movements of single leaves. In a repeating drawing both come round
// exactly. Trunks and branches stand still, so things on them stay in place. High plants move less than their height suggests.
function windy(m, tall) {
  const turns = (every) => (loops ? Math.max(1, Math.round(seconds / every)) / seconds : 1 / every) * 2 * Math.PI, wind = new T.Vector4(turns(3), turns(1.3), tall > 2 ? 0.05 : tall * 0.09, Math.min(0.03, tall * 0.02));
  m.onBeforeCompile = (s) => { s.uniforms.libTime = clock; s.uniforms.libWind = { value: wind };
    s.vertexShader = 'uniform float libTime; uniform vec4 libWind;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 libAt = transformed; float libOwn = 0.0;\n#ifdef USE_INSTANCING\nlibAt = mat3(instanceMatrix) * libAt; libOwn = dot(instanceMatrix[0].xyz, vec3(5.1, 3.3, 4.3));\n#endif\n' +
      'float libUp = clamp(position.y / ' + tall.toFixed(2) + ', 0.0, 1.0), libSlow = sin(libOwn + dot(libAt.xz, vec2(0.45, 0.28)) - libWind.x * libTime) + 0.5 * sin(libOwn * 1.7 + dot(libAt.xz, vec2(-0.9, 1.3)) - libWind.y * libTime);\n' +
      'transformed += vec3(libSlow, 0.0, libSlow * 0.5) * libWind.z * libUp * libUp + vec3(1.0, 0.6, 0.8) * sin(libOwn + dot(libAt, vec3(3.1, 2.3, 3.7)) + libWind.y * libTime) * libWind.w * libUp;'); };
  m.customProgramCacheKey = () => 'lib-wind' + tall.toFixed(2); return m;
}
function surface(it, s, o) {
  const color = s.main === 2 ? o.color2 : s.main ? o.color : undefined;
  if (s.library) return material(s.library, { color: color || s.color });
  const m = new (s.coat ? T.MeshPhysicalMaterial : T.MeshStandardMaterial)({ roughness: s.rough, metalness: s.metal || 0 }); if (s.coat) { m.clearcoat = s.coat; m.clearcoatRoughness = 0.06; }
  if (s.map) { m.map = texture(it, s.map, true); if (color || s.color) m.color.copy(over(color || s.color, s.mean)); } else { m.color.set(color || s.color); if (s.dim) m.color.multiplyScalar(s.dim); }
  if (s.normal) m.normalMap = texture(it, s.normal); if (s.shape) { m.alphaMap = texture(it, s.shape); m.alphaTest = 0.42; } if (s.double) m.side = T.DoubleSide; if (s.glow) { m.emissive.set(s.glow); m.emissiveIntensity = s.power; } if (s.glass) m.envMapIntensity = 1.3;
  return s.shape && it.info.plant ? windy(m, it.info.size[1]) : m;
}
function simple(it, o) { // the file is missing
  if (it.unknown) return new T.Group(); // a grey shape would only disturb
  const g = new T.Group(), [w, h, d] = it.info.size, m = new T.MeshStandardMaterial({ color: o.color || it.info.color, roughness: 0.7 }), add = (geometry, mat, y, sx, sy, sz) => { const x = new T.Mesh(geometry, mat); x.position.y = y; x.scale.set(sx, sy, sz); x.castShadow = x.receiveShadow = true; g.add(x); };
  if (it.info.plant && h > 3) { add(new T.CylinderGeometry(0.35, 0.5, 1, 10), new T.MeshStandardMaterial({ color: '#5b4632', roughness: 0.9 }), h * 0.3, h * 0.06, h * 0.6, h * 0.06); add(new T.IcosahedronGeometry(0.5, 2), m, h * 0.68, w * 0.9, h * 0.64, d * 0.9); }
  else if (it.info.plant) add(new T.SphereGeometry(0.5, 16, 10), m, h * 0.4, w, h, d); else add(new T.CapsuleGeometry(0.3, 0.4, 6, 16), m, h / 2, w / 0.6, h, d / 0.6);
  return g;
}
/**
 * Places for other things. g.branches: real branches of a tree, those easy to see from its front first. g.hang(thing, 0) puts
 * a thing under a place, g.sit(thing, 0) on top of it; for other models on top of the whole thing. z: the size of a copy.
 */
const boxes = new WeakMap();
function places(g, it, size, z) {
  const V = (x, y, q) => new T.Vector3(x, y, q), [w, h, l] = it.info.size.map((v) => v * size), list = (it.info.spots || []).map(([x, y, q, thick, turn]) => ({ position: V(x * size, y * size, q * size), under: V(x * size, (y - thick) * size, q * size), thickness: thick * size, turn }));
  g.branches = it.info.plant ? list : [];
  const set = (below) => (...args) => {
    const a = sort(args), thing = a.parent; if (!thing || thing === g) return g; const n = list.length, i = Math.floor(num(a.numbers[0], 0)), at = a.o.position && a.o.under ? a.o : n ? list[((i % n) + n) % n] : it.info.plant && h > 3 ? { position: V(w * 0.12, h * 0.74, l * 0.12), under: V(w * 0.12, h * 0.72, l * 0.12), thickness: 0 } : { position: V(0, h, 0), under: V(0, h * 0.5, l / 2), thickness: 0 };
    let b = boxes.get(thing); if (!b) { thing.removeFromParent(); thing.position.set(0, 0, 0); if (z && z !== 1) thing.scale.multiplyScalar(1 / z); thing.updateMatrixWorld(true); b = new T.Box3().setFromObject(thing); if (b.isEmpty()) b.set(V(0, 0, 0), V(0, 0, 0)); boxes.set(thing, b); }
    const p = below ? at.under : at.position, deep = Math.min((b.max.y - b.min.y) * 0.06, at.thickness * 0.35 + 0.02); thing.position.set(p.x - (b.min.x + b.max.x) / 2, below ? p.y - b.max.y + deep : p.y - b.min.y - deep, p.z - (b.min.z + b.max.z) / 2); g.add(thing); return thing;
  };
  g.hang = set(true); g.sit = set(false); return g;
}
/** Position and turn that the code gave as options. */
function put(g, o) {
  const at = three(o.position) || (o.x !== undefined || o.y !== undefined || o.z !== undefined ? [o.x, o.y, o.z] : null), turn = three(o.rotation); if (at) g.position.set(num(at[0], 0), num(at[1], 0), num(at[2], 0));
  if (turn) g.rotation.set(num(turn[0], 0), num(turn[1], 0), num(turn[2], 0)); else g.rotation.y = num(o.turn, num(o.rotation, 0)); return g;
}
function model(...args) {
  const a = sort(args), o = a.o, name = a.name; for (const n of a.numbers) if (n > 0 && n < 100) o.size = n; else if (o.color === undefined) o.color = n;
  const g = make(name, o); put(g, o); if (a.parent) a.parent.add(g);
  const sz = g.size; sz.x = sz.width; sz.y = sz.height; sz.z = sz.length; Object.defineProperty(g, 'scene', { get: () => g }); // habits from other loaders
  g.clone = () => { const c = model(name, o); c.position.copy(g.position); c.quaternion.copy(g.quaternion); c.scale.copy(g.scale); c.visible = g.visible; return c; };
  const act = g.animate, last = { move: undefined, speed: undefined, at: NaN };
  g.animate = (...b) => { const s = sort(b); if (s.texts[0]) last.move = s.texts[0]; last.speed = s.numbers[1]; last.at = now; g.animated = true; return act(last.move || 'idle', s.numbers.length ? s.numbers[0] : now, s.numbers[1]); };
  g.play = (...b) => { const s = sort(b); last.move = s.texts[0] || last.move; last.speed = undefined; if (!last.plays) { last.plays = g.animated = true; players.push(() => { if (last.at !== now) act(last.move || 'idle', now, last.speed); }); } return g; };
  g.update = () => g.play(); return g;
}
function make(name, o) {
  const it = find(name, 'model'), g = it.json ? new T.Group() : simple(it, o), s = it.info.size; g.name = it.name;
  const sc = three(o.scale), size = num(o.height, 0) > 0 ? o.height / s[1] : above(o.size, num(o.length, 0) > 0 ? o.length / s[2] : num(o.width, 0) > 0 ? o.width / s[0] : above(sc ? sc[0] : o.scale, 1)); g.size = { width: s[0] * size, height: s[1] * size, length: s[2] * size }; g.speeds = Object.assign({}, it.info.moves); for (const k in g.speeds) g.speeds[k] *= size; g.animate = () => g; g.roll = () => g; places(g, it, size);
  if (size !== 1) { const inner = new T.Group(); while (g.children.length) inner.add(g.children[0]); g.add(inner); inner.scale.setScalar(size); g.inner = inner; } const to = g.inner || g;
  if (!it.json) return g;
  const j = it.json, mats = {}, nodes = {}; for (const n in j.mats) mats[n] = surface(it, j.mats[n], o);
  let skeleton, bones; if (j.bones) { const r = new Float32Array(it.data, it.at + j.rest, j.bones * 7), inv = []; bones = []; for (let i = 0; i < j.bones; i++) { const b = new T.Bone(); b.position.fromArray(r, i * 7); b.quaternion.fromArray(r, i * 7 + 3); b.updateMatrix(); inv.push(b.matrix.clone().invert()); bones.push(b); to.add(b); } skeleton = own(new T.Skeleton(bones, inv)); }
  for (const n in j.nodes) { const x = nodes[n] = new T.Group(); x.position.fromArray(j.nodes[n]); x.rotation.order = 'YXZ'; to.add(x); }
  j.parts.forEach((p, i) => { if (p.far) return; const x = skeleton ? new T.SkinnedMesh(shape(it, p, i), mats[p.mat]) : new T.Mesh(shape(it, p, i), mats[p.mat]); if (skeleton) { x.bind(skeleton, new T.Matrix4()); x.frustumCulled = false; } x.castShadow = x.receiveShadow = true; (nodes[p.node] || to).add(x); });
  if (j.wheel) g.roll = (metres, steer) => { metres = num(metres, 0); steer = num(steer, 0); for (const n in nodes) if (n !== 'body') { nodes[n].rotation.x = (metres || 0) / (j.wheel * size) % (Math.PI * 2); if (n !== 'back') nodes[n].rotation.y = steer || 0; } return g; };
  if (j.spin) g.animate = (move, t) => { for (const n in nodes) if (n !== 'body') nodes[n].rotation.z = (t || 0) * j.spin % 1 * Math.PI * 2; return g; };
  if (j.clips) { const a = new T.Quaternion(), b = new T.Quaternion();
    g.animate = (move, t, speed) => {
      const c = j.clips[move] || j.clips[Object.keys(j.clips).find((n) => String(move).toLowerCase().includes(n))] || j.clips[Object.keys(j.clips)[0]]; let long = c.seconds; const k = speed > 0 && c.speed ? speed / (c.speed * size) : 1; long /= k; if (loops) long = seconds / Math.max(1, Math.round(seconds / long)); // a loop ends where it began
      const n = j.bones, P = c.P || (c.P = new Uint16Array(it.data, it.at + c.pos, c.frames * n * 3)), R = c.R || (c.R = new Int16Array(it.data, it.at + c.rot, c.frames * n * 4)), f = (((t || 0) / long % 1 + 1) % 1) * c.frames, f0 = Math.floor(f) % c.frames, f1 = (f0 + 1) % c.frames, m = f - Math.floor(f), w = (c.hi - c.lo) / 65535;
      bones.forEach((x, i) => { const p = (f0 * n + i) * 3, r = (f1 * n + i) * 3, e = (q) => c.lo + (P[p + q] + (P[r + q] - P[p + q]) * m) * w; x.position.set(e(0), e(1), e(2)); a.fromArray(R, (f0 * n + i) * 4).normalize(); b.fromArray(R, (f1 * n + i) * 4).normalize(); x.quaternion.slerpQuaternions(a, b, m); }); return g;
    }; g.animate(Object.keys(j.clips).includes('idle') ? 'idle' : Object.keys(j.clips)[0], 0); }
  return g;
}
/** Many of the same: detailed ones near the camera, light ones far away, none outside the view. */
// One place of the list: [x, z, size, turn], a vector, a matrix, another object, or { x, y, z, size, turn } in other words.
function place(p, high, tall) {
  if (Array.isArray(p)) { if (p[0] && typeof p[0] === 'object') return place(p[0], high, tall); p = high ? { x: p[0], y: p[1], z: p[2], turn: p[3] } : { x: p[0], z: p[1], size: p[2], turn: p[3] }; }
  else if (typeof p !== 'object') p = { x: p }; else if (p.isVector2) p = { x: p.x, z: p.y };
  else if (p.isMatrix4) { const a = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(); p.decompose(a, q, s); p = { position: a, size: s.x, turn: new T.Euler().setFromQuaternion(q, 'YXZ').y }; }
  const at = three(p.position || p.pos || p.at) || [p.x, p.y, p.z], first = (...v) => v.find((x) => x !== undefined && x !== null), s = first(p.size, p.scale, p.s), t = first(p.turn, p.rotation, p.rot, p.angle, p.rotationY, p.yaw), sv = three(s), tv = three(t);
  return { x: num(at[0], 0), y: num(at.length === 2 ? 0 : at[1], 0), z: num(at.length === 2 ? at[1] : at[2], 0), size: above(sv ? sv[0] : s, num(p.height, 0) > 0 ? p.height / tall : undefined), turn: num(tv ? tv[1] : t, undefined), color: p.color || undefined };
}
function copies(...args) {
  const a = sort(args), o = a.o, name = a.name, it = find(name, 'model'), group = new T.Group(), tall = it.info.size[1], usual = num(o.height, 0) > 0 ? o.height / tall : above(o.size, above(o.scale, 1));
  let list = a.list || [o.positions, o.places, o.list, o.items, o.points].find((v) => v && typeof v[Symbol.iterator] === 'function');
  if (!list) { // only a number, or a number and a function
    const n = Math.min(4000, Math.floor(above(a.numbers[0], above(o.count, above(o.amount, a.make ? 40 : o.position || o.x !== undefined ? 1 : 0))))), area = three(o.area) || [o.area, 0, o.area], rx = above(o.radius, above(o.spread, above(area[0], 30) / 2)), rz = above(o.radius, above(o.spread, above(area.length === 2 ? area[1] : area[2], rx * 2) / 2));
    list = Array.from({ length: n }, (_, i) => { const r = Math.sqrt((i + 0.5) / n), own = a.make ? a.make(i, n) : n === 1 ? o : null; return own || { x: Math.cos(i * 2.39996) * r * rx, z: Math.sin(i * 2.39996) * r * rz }; });
  }
  const raw = Array.from(list).filter((p) => p !== null && p !== undefined).slice(0, 4000), high = raw.some((p) => Array.isArray(p) && p.length === 3 && !(num(p[2], 1) > 0)); // a size is never 0 or less: then it is [x, y, z]
  const many = raw.map((p) => { const q = place(p, high, tall); if (!q.size) q.size = usual; return q; }); group.name = it.name + ' copies'; group.animate = () => group; delete o.position; delete o.height; delete o.scale;
  group.clone = () => { const c = copies(name, many, o); c.position.copy(group.position); c.quaternion.copy(group.quaternion); c.scale.copy(group.scale); return c; };
  const entry = { group, spots: [] }; groups.push(entry); if (a.parent) a.parent.add(group);
  // The group can be used like a list: each copy has a position, rotation and scale.
  const like = (n, spot) => {
    const all = () => Array.from({ length: n }, (_, i) => spot(i)), hide = (k, d) => Object.defineProperty(group, k, { configurable: true, ...d }); for (const k of ['forEach', 'map', 'filter', 'reduce', 'some', 'every', 'find', 'slice', 'at', 'entries']) hide(k, { value: (...b) => all()[k](...b) });
    for (const k of ['length', 'count']) hide(k, { get: () => n, set() {} }); for (const k of ['items', 'copies', 'instances']) hide(k, { get: all }); hide(Symbol.iterator, { value: () => all()[Symbol.iterator]() }); for (let i = 0; i < Math.min(n, 300); i++) hide(i, { get: () => spot(i) });
    const at = (i) => (i >= 0 && i < n ? spot(Math.floor(i)) : null); group.setMatrixAt = (i, m) => { const s = at(i); if (s && m) m.decompose(s.position, s.quaternion, s.scale); }; group.getMatrixAt = (i, m) => { const s = at(i); if (s && m) { s.updateMatrix(); m.copy(s.matrix); } }; group.setColorAt = () => {}; group.instanceMatrix = {}; group.instanceColor = {};
    return group;
  };
  if (!it.json || it.json.bones) { const all = many.slice(0, it.json ? 20 : 300).map((p) => { const m = model(name, Object.assign({}, o, p.color ? { color: p.color } : {}, { size: p.size })); m.position.set(p.x, p.y, p.z); m.rotation.y = p.turn || 0; group.add(m); return m; }); group.animate = (...b) => { const s = sort(b), t = s.numbers.length ? s.numbers[0] : now; all.forEach((m, i) => m.animate(s.texts[0], t + i * 0.37, s.numbers[1])); return group; }; group.play = (...b) => { all.forEach((m) => m.play(...b)); return group; }; group.update = () => group.play(); return like(all.length, (i) => all[i]); }
  const j = it.json, mats = {}, [sx, sy, sz] = it.info.size, radius = Math.hypot(sx, sy, sz) / 2, hasFar = !!it.info.far, mesh = (p, i) => { const x = new T.InstancedMesh(shape(it, p, i), mats[p.mat] || (mats[p.mat] = surface(it, j.mats[p.mat], o)), many.length); x.frustumCulled = false; x.castShadow = sy > 0.6; x.receiveShadow = true; x.node = new T.Matrix4().setPosition(...(j.nodes[p.node] || [0, 0, 0])); x.main = j.mats[p.mat].main; x.count = 0; if (x.main) x.setColorAt(0, new T.Color(1, 1, 1)); group.add(x); return x; };
  const near = [], far = []; j.parts.forEach((p, i) => (p.far ? far : near).push(mesh(p, i)));
  const base = new T.Color(o.color || it.info.color), all = many.map((p, i) => { const size = p.size || 1, r = Math.sin(size * 57.3 + (p.turn === undefined ? i + 1 : p.turn) * 127.1) * 43758.5453, c = new T.Color(1, 1, 1), part = (k) => { const q = Math.sin(r * k) * 1000; return q - Math.floor(q); }, grows = !!it.info.plant, turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), p.turn === undefined ? i * 2.4 : p.turn);
    // No two plants are quite the same: a little taller or lower, leaning a little, greener or drier.
    if (grows) turn.premultiply(new T.Quaternion().setFromEuler(new T.Euler((part(1.3) - 0.5) * (sy > 2 ? 0.07 : 0.24), 0, (part(1.7) - 0.5) * (sy > 2 ? 0.07 : 0.24)))); const m = new T.Matrix4().compose(new T.Vector3(p.x || 0, p.y || 0, p.z || 0), turn, new T.Vector3(size, size * (grows ? 0.92 + part(2.1) * 0.16 : 1), size));
    if (p.color) { const q = new T.Color(p.color); c.setRGB(q.r / Math.max(0.01, base.r), q.g / Math.max(0.01, base.g), q.b / Math.max(0.01, base.b)); } else if (hasFar || grows) { const v = r - Math.floor(r), dry = part(2.9); c.setRGB(0.74 + v * 0.3 + dry * 0.22, 0.84 + v * 0.26, 0.78 + v * 0.22 - dry * 0.12); } return { m, c, at: new T.Vector3(p.x || 0, (p.y || 0) + sy * size / 2, p.z || 0), r: radius * size, d: 0 }; });
  const spots = entry.spots; like(many.length, (i) => { if (!spots[i]) { const s = spots[i] = new T.Object3D(), z = many[i].size; all[i].m.decompose(s.position, s.quaternion, s.scale); s.rotation.set(0, many[i].turn === undefined ? i * 2.4 : many[i].turn, 0); s.size = { width: sx * z, height: sy * z, length: sz * z }; s.animate = s.play = s.roll = () => s; places(s, it, 1, z); } return spots[i]; });
  const follow = () => spots.forEach((s, i) => { const c = all[i], z = Math.max(Math.abs(s.scale.x), Math.abs(s.scale.y), Math.abs(s.scale.z)); s.updateMatrix(); c.m.copy(s.matrix); c.at.copy(s.position); c.at.y += sy * z / 2; c.r = radius * z; c.off = !s.visible || !(z > 0); if (s.children.length && s.parent !== group) group.add(s); });
  const view = new T.Matrix4(), frustum = new T.Frustum(), eye = new T.Vector3(), ball = new T.Sphere(), M = new T.Matrix4(), most = hasFar ? Math.max(4, Math.floor(45000 / it.info.triangles)) : Infinity;
  const fill = (meshes, chosen) => { for (const x of meshes) { const a = x.instanceMatrix.array; a.fill(0); chosen.forEach((c, i) => { M.multiplyMatrices(c.m, x.node); M.toArray(a, i * 16); if (x.main) c.c.toArray(x.instanceColor.array, i * 3); }); x.count = chosen.length; x.visible = chosen.length > 0; x.instanceMatrix.needsUpdate = true; if (x.main) x.instanceColor.needsUpdate = true; } };
  frames.push((camera) => {
    follow(); if (warm.on) { fill(near, all.slice(0, 1)); fill(far, all.slice(0, 1)); return; }
    group.updateWorldMatrix(true, false); view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.matrixWorld); frustum.setFromProjectionMatrix(view); camera.getWorldPosition(eye); group.worldToLocal(eye);
    const seen = []; for (const c of all) { if (c.off) continue; ball.center.copy(c.at); ball.radius = c.r * (sy > 0.6 ? 1.8 : 1); if (!frustum.intersectsSphere(ball)) continue; c.d = c.at.distanceTo(eye) / c.r; seen.push(c); } seen.sort((a, b) => a.d - b.d || a.at.x - b.at.x || a.at.z - b.at.z);
    let n = 0; if (!hasFar) n = seen.length; else while (n < seen.length && n < most && seen[n].d < 9) n++; fill(near, seen.slice(0, n)); fill(far, seen.slice(n));
  });
  return group;
}
/**
 * No lumps: a tree top, bush or hedge that the code built as a solid body with a picture of leaves gets real leaves. Small bunches of the library lie all over
 * its surface, and a smaller dark body inside keeps the sky from shining through. The body itself stays where it is, unseen, so everything that moves it still works.
 */
function leafOut(scene) {
  if (!items.foliage || !items.foliage.json) return; const list = [], box = new T.Box3(), size = new T.Vector3(), scale = new T.Vector3(), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), M = new T.Matrix4(); scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const leaves = o.isMesh && !o.isSkinnedMesh && !Array.isArray(o.material) && o.material && o.material.userData.leaves, g = o.geometry; if (!leaves || made.has(g) || !g.attributes.position) return;
    g.computeBoundingBox(); g.boundingBox.getSize(size); if (!(Math.min(size.x, size.y, size.z) > 0.12 * Math.max(size.x, size.y, size.z))) return; // a floor, a wall, one flat leaf
    if (!leaves.green) { box.copy(g.boundingBox).applyMatrix4(o.matrixWorld); if (o.isInstancedMesh || !(box.min.y > 0.3 && box.min.y > 0.2 * (box.max.y - box.min.y))) return; } // fallen leaves on the ground may be a heap
    list.push(o);
  });
  const hidden = list.length ? new T.MeshBasicMaterial({ visible: false }) : null; let left = 1800;
  list.forEach((o, nth) => {
    const g = o.geometry, leaves = o.material.userData.leaves, p = g.attributes.position, index = g.index, n = (index || p).count / 3, places = o.isInstancedMesh ? Array.from({ length: Math.min(o.count, 200) }, (_, i) => { o.getMatrixAt(i, M); return M.clone(); }) : [new T.Matrix4()], share = Math.floor(left / (list.length - nth) / places.length); if (share < 8) return;
    const sums = [], corner = (i, v) => v.fromBufferAttribute(p, index ? index.getX(i) : i); let area = 0; for (let i = 0; i < n; i++) { corner(i * 3, a); corner(i * 3 + 1, b); corner(i * 3 + 2, c); area += b.sub(a).cross(c.sub(a)).length() / 2; sums.push(area); } if (!(area > 0)) return;
    g.boundingBox.getSize(size); g.boundingBox.getCenter(c); const middle = c.clone(), least = Math.min(size.x, size.y, size.z); let bunch = least * 0.48, count = Math.ceil(area / (bunch * bunch) * 3.2); if (count > Math.min(share, 160)) { count = Math.min(share, 160); bunch = Math.max(least * 0.25, Math.min(least * 0.7, Math.sqrt(area * 3.2 / count))); }
    let s = 11 + nth * 97; const random = () => { s = s * 16807 % 2147483647; return s / 2147483647; }, all = [], at = new T.Vector3();
    for (const place of places) { place.decompose(at, new T.Quaternion(), scale); const k = (Math.abs(scale.x) + Math.abs(scale.y) + Math.abs(scale.z)) / 3; for (let i = 0; i < count; i++) {
      const want = (i + 0.5) / count * area; // evenly spread, also over the two large triangles of a box
      let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (sums[m] < want) lo = m + 1; else hi = m; } let u = (i * 0.7548777 + 0.31) % 1, v = (i * 0.5698403 + 0.67) % 1; if (u + v > 1) { u = 1 - u; v = 1 - v; }
      corner(lo * 3, a); corner(lo * 3 + 1, b); corner(lo * 3 + 2, c); const x = a.clone().addScaledVector(b.sub(a), u).addScaledVector(c.sub(a), v); x.lerp(middle, Math.min(0.5, bunch * 0.3 / (x.distanceTo(middle) + 1e-6))).applyMatrix4(place); all.push({ x: x.x, y: x.y, z: x.z, size: bunch * k * (0.8 + random() * 0.45), turn: random() * 6.28 }); } }
    left -= all.length; const color = leaves.color !== undefined ? leaves.color : leaves.green ? '#3f6b22' : undefined, group = copies('foliage', all, color === undefined ? {} : { color }), shade = new T.MeshStandardMaterial({ roughness: 1 }); shade.color.set(color || items.foliage.info.color).multiplyScalar(0.28); group.children.forEach((x) => { x.castShadow = true; });
    const inside = new T.Matrix4().makeTranslation(middle.x, middle.y, middle.z).scale(new T.Vector3(0.74, 0.74, 0.74)).multiply(new T.Matrix4().makeTranslation(-middle.x, -middle.y, -middle.z)), core = o.isInstancedMesh ? new T.InstancedMesh(g, shade, places.length) : new T.Mesh(g, shade);
    if (o.isInstancedMesh) places.forEach((x, i) => core.setMatrixAt(i, M.multiplyMatrices(x, inside))); else inside.decompose(core.position, core.quaternion, core.scale); core.castShadow = o.castShadow; core.receiveShadow = true; core.frustumCulled = o.frustumCulled; o.add(core, group); o.material = hidden;
  });
}
// Other names for the four helpers, and a name of the list used as a helper. Anything unknown gives an empty group.
const tools = { material, environment, model, copies, names, water: (...a) => material('water', ...a) }, ALSO = { material: /^(mat|materials?|getmaterial|creatematerial|surface|texture|pbr)$/, environment: /^(env|getenvironment|createenvironment|setenvironment|light|lights|lighting|sky|hdri)$/, model: /^(models|getmodel|loadmodel|createmodel|load|get|mesh|object|add)$/, copies: /^(copy|scatter|instances?|instanced|many|forest|clones?|repeat)$/ };
const LIB = new Proxy(tools, { get(all, k) {
  if (k in all) return all[k]; if (typeof k !== 'string' || k === 'then') return undefined;
  const low = k.toLowerCase(); if (all[low]) return all[low]; const also = Object.keys(ALSO).find((n) => ALSO[n].test(low)); if (also) return all[also]; const known = items[low] ? low : OTHER_NAMES[low]; if (items[known]) return (...a) => all[items[known].info.kind](known, ...a);
  notes.add('LIB has no helper called "' + k.slice(0, 40) + '"'); return () => new T.Group();
} });
return {
  open, LIB, notes, owns: (x) => made.has(x),
  /** The time of the picture that is made now. */
  begin(t) { now = t; },
  /** Once after build: what the code made but did not connect to its scene. */
  settle(scene) {
    const wrong = (v) => v && !v.isTexture && !v.isColor; for (const k of ['environment', 'background']) if (wrong(scene[k])) scene[k] = null;
    for (const e of lights) { e.apply(scene, true); if (!e.group.parent) scene.add(e.group); }
    try { leafOut(scene); } catch (e) { /* then the body stays as the code made it */ }
    for (const { group, spots } of groups) { for (const s of spots) if (s && s.parent && s.parent !== group) { const host = s.parent; s.removeFromParent(); if (!group.parent) host.add(group); } if (!group.parent) scene.add(group); }
  },
  /** Before the same scene is built again. Files, shapes and skies stay. The answer gives the old scene's memory back. */
  reset() { const old = mine; mine = []; for (const x of [frames, lights, groups, players]) x.length = 0; now = 0; return () => { for (const x of old) x.dispose(); }; },
  /** How the finished picture is treated, or null: filmWorker.ts. */
  film(scene, camera) { const e = lights[lights.length - 1]; return e ? e.film(scene, camera) : null; },
  frame(camera) { clock.value = now; for (const p of players) p(); camera.updateWorldMatrix(true, false); camera.matrixWorldInverse.copy(camera.matrixWorld).invert(); for (const f of frames) f(camera); },
  /** One small picture with everything in it, so that nothing has to be prepared while the film plays. */
  async warm(renderer, scene, paint) {
    warm.on = true; const hidden = []; scene.traverse((o) => { if (o.isMesh && o.frustumCulled) { o.frustumCulled = false; hidden.push(o); } });
    try { for (const x of textures.values()) renderer.initTexture(x); await paint(); } finally { warm.on = false; for (const o of hidden) o.frustumCulled = true; }
  },
  free() { for (const x of [...made, ...mine]) try { x.dispose(); } catch (e) {} for (const n of names) for (const b of Object.values(items[n].pictures || {})) try { b.close(); } catch (e) {} },
};`;

// Runs inside headless Chrome (see build.mjs): turns the downloaded originals into the small files of public/library.
// Every file: [u32 length of the JSON][JSON][padding to 4][data], then gzip. Model space: metres, y up, standing on
// y = 0, centred in x and z, front towards +z. Skinned models store, per picture of a clip, where every bone is.
import * as T from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { mergeVertices, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { MeshoptSimplifier } from "/tools/meshoptimizer/index.js";

const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), hex = (c) => "#" + c.getHexString();
class Pack {
  parts = []; size = 0;
  add(view) { const bytes = view instanceof ArrayBuffer ? new Uint8Array(view) : new Uint8Array(view.buffer, view.byteOffset, view.byteLength), at = this.size; this.parts.push(bytes); this.size += bytes.length; const pad = (4 - (this.size % 4)) % 4; if (pad) { this.parts.push(new Uint8Array(pad)); this.size += pad; } return [at, bytes.length]; }
  async file(json) {
    let head = new TextEncoder().encode(JSON.stringify(json)); const pad = (4 - (head.length % 4)) % 4; head = new Uint8Array([...head, ...new Uint8Array(pad).fill(32)]);
    const raw = new Blob([new Uint32Array([head.length]), head, ...this.parts]), zipped = await new Response(raw.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    let s = ""; const u = new Uint8Array(zipped); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s);
  }
}
const canvas = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext("2d", { willReadFrequently: true })]; };
const webp = async (c, quality) => new Uint8Array(await (await c.convertToBlob({ type: "image/webp", quality })).arrayBuffer());
const bitmap = async (url) => createImageBitmap(await (await fetch(encodeURI(url))).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
/** A picture at `size` px. `grey`: one channel. `alpha`: also the cut-out shape, and its colour runs on beyond the shape. */
async function picture(pack, source, size, quality, { grey = false, alpha = false } = {}) {
  const bmp = typeof source === "string" ? await bitmap(source) : source, [c, x] = canvas(size, Math.round(size * bmp.height / bmp.width)); x.imageSmoothingQuality = "high"; x.drawImage(bmp, 0, 0, c.width, c.height);
  const img = x.getImageData(0, 0, c.width, c.height), d = img.data, sum = [0, 0, 0, 0]; let shape;
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] / 255; if (a > 0.5) { for (let k = 0; k < 3; k++) sum[k] += lin(d[i + k] / 255); sum[3]++; } }
  const mean = sum.slice(0, 3).map((v) => +(v / Math.max(1, sum[3])).toFixed(4));
  if (alpha) {
    const [m, mx] = canvas(c.width, c.height), mi = mx.createImageData(c.width, c.height); for (let i = 0; i < d.length; i += 4) { mi.data[i] = mi.data[i + 1] = mi.data[i + 2] = d[i + 3]; mi.data[i + 3] = 255; } mx.putImageData(mi, 0, 0); shape = pack.add(await webp(m, 0.8));
    // Without this, leaves get dark edges: fill the outside with the neighbours' colour, then with the mean.
    const [s] = canvas(c.width, c.height), sx = s.getContext("2d"); const srgb = mean.map((v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)));
    sx.fillStyle = `rgb(${srgb})`; sx.fillRect(0, 0, s.width, s.height); for (const r of [24, 12, 6, 3, 1]) { sx.filter = `blur(${r}px)`; for (let n = 0; n < 3; n++) sx.drawImage(c, 0, 0); } sx.filter = "none"; sx.drawImage(c, 0, 0); x.clearRect(0, 0, c.width, c.height); x.drawImage(s, 0, 0);
  } else if (grey) { for (let i = 0; i < d.length; i += 4) d[i + 1] = d[i + 2] = d[i]; x.putImageData(img, 0, 0); }
  return { at: pack.add(await webp(c, quality)), mean, ...(shape ? { shape } : {}) };
}

// ---- Materials and light
export async function material({ dir, files, size }) {
  const p = new Pack(), color = await picture(p, dir + files[0], 1024, 0.8), normal = await picture(p, dir + files[1], 1024, 0.8), rough = await picture(p, dir + files[2], 512, 0.75, { grey: true });
  // The roughness picture is plain data, not a colour: its mean is taken without the sRGB curve.
  const b = await bitmap(dir + files[2]), [c, x] = canvas(32, 32); x.drawImage(b, 0, 0, 32, 32); const d = x.getImageData(0, 0, 32, 32).data; let r = 0; for (let i = 0; i < d.length; i += 4) r += d[i] / 255 / 1024;
  return { data: await p.file({ size, color: color.at, normal: normal.at, rough: rough.at, mean: color.mean }), info: { size, rough: +r.toFixed(2), mean: color.mean } };
}
/** A sky: brightness as a logarithm in 8 bits, which keeps the range of an HDR picture in a small file. The sun itself is taken out; it becomes a real light. */
export async function environment({ file, clamp, to }) {
  const t = await new HDRLoader().setDataType(T.FloatType).loadAsync(file), { data, width: w, height: h } = t.image; const sun = [0, 0, 0]; let light = 0, top = 0;
  for (let y = 0; y < h; y++) { const up = Math.cos((y + 0.5) / h * Math.PI), s = Math.sin((y + 0.5) / h * Math.PI); for (let q = 0; q < w; q++) { const i = (y * w + q) * 4, l = Math.max(data[i], data[i + 1], data[i + 2]); top = Math.max(top, l); } }
  for (let y = 0; y < h; y++) { const th = (y + 0.5) / h * Math.PI; for (let q = 0; q < w; q++) { const i = (y * w + q) * 4, l = Math.max(data[i], data[i + 1], data[i + 2]); if (l > top * 0.4 && th < Math.PI / 2) { const ph = (q + 0.5) / w * 2 * Math.PI - Math.PI, k = l * Math.sin(th); // three.js: u = atan(z, x) / 2pi + 0.5
      sun[0] += k * Math.sin(th) * Math.cos(ph); sun[1] += k * Math.cos(th); sun[2] += k * Math.sin(th) * Math.sin(ph); } if (l > clamp) { const f = clamp / l; data[i] *= f; data[i + 1] *= f; data[i + 2] *= f; }
    if (th < Math.PI / 2) light += (data[i] + data[i + 1] + data[i + 2]) / 3 * Math.cos(th) * Math.sin(th) * (Math.PI / h) * (2 * Math.PI / w); } }
  const scale = 255 / Math.log2(1 + clamp * 16), [c, x] = canvas(1024, 512), img = x.createImageData(1024, 512); if (w !== 1024) throw new Error("1k sky expected");
  for (let i = 0; i < data.length; i += 4) { for (let k = 0; k < 3; k++) img.data[i + k] = Math.round(Math.log2(1 + Math.max(0, data[i + k]) * 16) * scale); img.data[i + 3] = 255; } x.putImageData(img, 0, 0);
  // Turned so that the brightest part stands where it suits a camera looking along -z.
  if (to) { const len = Math.hypot(sun[0], sun[2]), move = Math.round((Math.atan2(to[1], to[0]) - Math.atan2(sun[2], sun[0])) / (2 * Math.PI) * 1024 + 2048) % 1024, l = Math.hypot(...to); x.putImageData(img, move, 0); x.putImageData(img, move - 1024, 0); sun[0] = to[0] / l * len; sun[2] = to[1] / l * len; }
  const n = Math.hypot(...sun) || 1, p = new Pack(); return { data: await p.file({ picture: p.add(await webp(c, 0.93)), scale }), info: { sun: sun.map((v) => +(v / n).toFixed(3)), light: +(light / Math.PI).toFixed(4) } };
}

// ---- Shapes
/** Triangles as a plain list: position, normal, uv, bone weights. */
function read(mesh, matrix) {
  const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone(); g.applyMatrix4(matrix); return g;
}
const byMaterial = (g, mesh) => { const list = [].concat(mesh.material), n = g.attributes.position.count, groups = g.groups.length ? g.groups : [{ start: 0, count: n, materialIndex: 0 }], out = {};
  for (const q of groups) (out[list[q.materialIndex ?? 0].name] ??= []).push([q.start, Math.min(q.count, n - q.start)]); return out; };
function pick(g, ranges) { const out = new T.BufferGeometry(); for (const [k, a] of Object.entries(g.attributes)) { const A = a.array.constructor, s = a.itemSize, arr = new A(ranges.reduce((n, r) => n + r[1], 0) * s); let at = 0; for (const [b, c] of ranges) { arr.set(a.array.subarray(b * s, (b + c) * s), at); at += c * s; } out.setAttribute(k, new T.BufferAttribute(arr, s, a.normalized)); } return out; }
const keep = (g, names) => { for (const k of Object.keys(g.attributes)) if (!names.includes(k)) g.deleteAttribute(k); return g; };
function simplify(g, triangles) {
  const m = mergeVertices(keep(g.clone(), ["position", "uv"]), 1e-4), idx = new Uint32Array(m.index.array), pos = new Float32Array(m.attributes.position.array), uv = new Float32Array(m.attributes.uv.array);
  const [r] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, uv, 2, [0.3, 0.3], null, triangles * 3, 1, ["Prune"]); m.setIndex([...r]); m.computeVertexNormals(); return m.toNonIndexed();
}
/** Fewer but larger leaves, for trees far away. */
function thin(g, part, grow) {
  const n = g.attributes.position.count / 3, p = g.attributes.position.array, root = Array.from({ length: n }, (_, i) => i), find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; }, seen = new Map();
  for (let i = 0; i < n * 3; i++) { const k = [0, 1, 2].map((a) => Math.round(p[i * 3 + a] * 2000)).join(), t = (i / 3) | 0; if (seen.has(k)) root[find(t)] = find(seen.get(k)); else seen.set(k, t); }
  const sets = {}; for (let i = 0; i < n; i++) (sets[find(i)] ??= []).push(i); const out = []; let k = 0;
  for (const s of Object.values(sets)) { k += part; if (k < 1) continue; k -= 1; const c = [0, 1, 2].map((a) => s.reduce((v, t) => v + p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a], 0) / s.length / 3); for (const t of s) out.push([t, c]); }
  const r = pick(g, out.map(([t]) => [t * 3, 3])), q = r.attributes.position.array; out.forEach(([, c], i) => { for (let v = 0; v < 9; v++) q[i * 9 + v] = c[v % 3] + (q[i * 9 + v] - c[v % 3]) * grow; }); return r;
}
/** Loop subdivision of a skinned list of triangles: round bodies instead of flat faces. `tag` keeps each face's material. */
function rounder(tri, verts) { // verts: [{p, w: Map}], tri: [[a, b, c, tag]]
  const edges = new Map(), near = verts.map(() => new Set()), rim = verts.map(() => new Set()), key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const [a, b, c] of tri) for (const [u, v, o] of [[a, b, c], [b, c, a], [c, a, b]]) { near[u].add(v); near[v].add(u); const k = key(u, v), e = edges.get(k); if (e) e.o.push(o); else edges.set(k, { u, v, o: [o] }); }
  const blend = (list) => { const p = [0, 0, 0], w = new Map(); for (const [i, f] of list) { for (let k = 0; k < 3; k++) p[k] += verts[i].p[k] * f; for (const [b, x] of verts[i].w) w.set(b, (w.get(b) ?? 0) + x * f); } return { p, w }; };
  for (const e of edges.values()) if (e.o.length !== 2) { rim[e.u].add(e.v); rim[e.v].add(e.u); }
  const out = verts.map((_, i) => { if (rim[i].size === 2) return blend([[i, 0.75], ...[...rim[i]].map((v) => [v, 0.125])]); if (rim[i].size) return blend([[i, 1]]); const n = near[i].size || 1, b = n === 3 ? 3 / 16 : 3 / (8 * n); return blend([[i, 1 - n * b], ...[...near[i]].map((v) => [v, b])]); });
  for (const e of edges.values()) { e.i = out.length; out.push(e.o.length === 2 ? blend([[e.u, 3 / 8], [e.v, 3 / 8], [e.o[0], 1 / 8], [e.o[1], 1 / 8]]) : blend([[e.u, 0.5], [e.v, 0.5]])); }
  const at = (a, b) => edges.get(key(a, b)).i; return [tri.flatMap(([a, b, c, t]) => { const x = at(a, b), y = at(b, c), z = at(c, a); return [[a, x, z, t], [b, y, x, t], [c, z, y, t], [x, y, z, t]]; }), out];
}

// ---- Writing a model
function writer() {
  const pack = new Pack(), json = { parts: [], mats: {}, nodes: {} }; let triangles = 0;
  const part = (g, mat, more = {}) => {
    const m = g.index ? g : mergeVertices(g, 1e-5), a = m.attributes, n = a.position.count, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; if (n > 65535) throw new Error("too many points");
    for (let i = 0; i < n * 3; i++) { lo[i % 3] = Math.min(lo[i % 3], a.position.array[i]); hi[i % 3] = Math.max(hi[i % 3], a.position.array[i]); }
    const pos = new Uint16Array(n * 3), nor = new Int8Array(n * 3); for (let i = 0; i < n * 3; i++) { const k = i % 3; pos[i] = Math.round((a.position.array[i] - lo[k]) / (hi[k] - lo[k] || 1) * 65535); nor[i] = Math.round(Math.max(-1, Math.min(1, a.normal.array[i])) * 127); }
    const o = { mat, n, lo: lo.map((v) => +v.toFixed(5)), hi: hi.map((v) => +v.toFixed(5)), pos: pack.add(pos)[0], nor: pack.add(nor)[0], idx: [pack.add(new Uint16Array(m.index.array))[0], m.index.count], ...more };
    if (a.uv && json.mats[mat].map) { const uv = a.uv.array; let u0 = Infinity, u1 = -Infinity; for (const v of uv) { u0 = Math.min(u0, v); u1 = Math.max(u1, v); } o.uv = [pack.add(Uint16Array.from(uv, (v) => Math.round((v - u0) / (u1 - u0 || 1) * 65535)))[0], u0, u1]; }
    if (a.skinIndex) { o.bone = pack.add(new Uint8Array(a.skinIndex.array))[0]; o.weight = pack.add(Uint8Array.from(a.skinWeight.array, (v) => Math.round(v * 255)))[0]; }
    if (!more.far) triangles += m.index.count / 3; json.parts.push(o);
  };
  return { pack, json, part, done: async (info = {}) => ({ data: await pack.file(json), info: { triangles: Math.round(triangles), ...info } }) };
}
const sizeOf = (json) => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const p of json.parts) if (!p.far) { const at = json.nodes[p.node] ?? [0, 0, 0]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p.lo[k] + at[k]); hi[k] = Math.max(hi[k], p.hi[k] + at[k]); } } return lo.map((v, k) => +(hi[k] - v).toFixed(2)); };
const look = (json) => { for (const m of Object.values(json.mats)) if (m.main) return m.color; };

/** A car of separate pieces: the body, and wheels that turn. */
export async function car({ file, length, turn, paint }) {
  const o = await new FBXLoader().loadAsync(file); o.updateMatrixWorld(true); const box = new T.Box3().setFromObject(o), s = box.getSize(new T.Vector3()), c = box.getCenter(new T.Vector3()), k = length / s.z;
  const place = new T.Matrix4().makeRotationY(turn ? Math.PI : 0).multiply(new T.Matrix4().makeScale(k, k, k)).multiply(new T.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z)), w = writer();
  w.json.mats = { paint: { main: 1, color: paint, rough: 0.5, metal: 0, coat: 0.8 }, paint2: { main: 1, dim: 0.55, color: paint, rough: 0.4, metal: 0 }, glass: { glass: 1, color: "#0a0f14", rough: 0.05, metal: 0, coat: 1 }, rubber: { color: "#17181a", rough: 0.85, metal: 0 }, rim: { glass: 1, color: "#8f9499", rough: 0.3, metal: 1 }, trim: { color: "#2a2c2f", rough: 0.55, metal: 0.3 }, lamp: { glass: 1, color: "#f4f1e4", rough: 0.15, metal: 0, glow: "#fff2cf", power: 0.5 }, tail: { color: "#a80f12", rough: 0.25, metal: 0, glow: "#d01414", power: 0.5 } };
  const named = (n, wheel) => (n === "Windows" ? "glass" : n === "Black" ? "rubber" : n === "Grey" ? (wheel ? "rim" : "trim") : n === "Headlights" ? "lamp" : n === "TailLights" ? "tail" : n === "DarkOrange" ? "paint2" : "paint");
  o.traverse((m) => { if (!m.isMesh) return; const g = keep(toCreasedNormals(read(m, place.clone().multiply(m.matrixWorld)), 0.75), ["position", "normal"]), wheel = /Wheel/.test(m.name), node = wheel ? (/Front/.test(m.name) ? (/Left/.test(m.name) ? "front1" : "front2") : "back") : "body";
    if (!g.groups.length) g.groups = read(m, place).groups; let at = [0, 0, 0]; if (wheel) { g.computeBoundingBox(); at = g.boundingBox.getCenter(new T.Vector3()).toArray(); g.translate(...at.map((v) => -v)); w.json.wheel = +((g.boundingBox.max.y - g.boundingBox.min.y) / 2).toFixed(3); }
    w.json.nodes[node] = at.map((v) => +v.toFixed(4)); for (const [name, ranges] of Object.entries(byMaterial(m.geometry.index ? read(m, place) : m.geometry, m))) { const q = pick(g, ranges); if (q.attributes.position.count) w.part(q, named(name, wheel), { node }); } });
  return w.done({ size: sizeOf(w.json), color: paint });
}
/** A plant or stone of the nature kit: trunk and leaves, and a light version for far away. */
export async function plant({ file, dir, height, mats, trunk, far, leaf = 512, tint, shown }) {
  await MeshoptSimplifier.ready; const o = (await new GLTFLoader().loadAsync(file)).scene; o.updateMatrixWorld(true); const box = new T.Box3().setFromObject(o), s = box.getSize(new T.Vector3()), c = box.getCenter(new T.Vector3()), k = height / s.y, w = writer();
  const place = new T.Matrix4().makeScale(k, k, k).multiply(new T.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z)); let main;
  const meshes = []; o.traverse((m) => m.isMesh && meshes.push(m));
  for (const m of meshes) {
    const name = m.material.name, spec = mats[name], g = keep(read(m, place.clone().multiply(m.matrixWorld)), ["position", "normal", "uv"]); if (spec.library) { w.json.mats[name] = { library: spec.library, main: 1, color: spec.color }; w.part(g, name); main = spec.color; continue; }
    // glTF pictures start at the top, ours at the bottom like every three.js texture.
    for (let i = 1; i < g.attributes.uv.array.length; i += 2) g.attributes.uv.array[i] = 1 - g.attributes.uv.array[i];
    const bark = !spec.leaf, map = await picture(w.pack, dir + spec.map, bark ? 512 : leaf, 0.8, { alpha: !bark }), normal = spec.normal && (await picture(w.pack, dir + spec.normal, 512, 0.75)).at;
    w.json.mats[name] = { map: map.at, mean: map.mean, ...(map.shape ? { shape: map.shape, double: 1, main: 1 } : {}), ...(normal ? { normal } : {}), rough: bark ? 0.95 : 0.92, metal: 0, ...(tint && !bark ? { color: tint } : spec.color ? { color: spec.color } : {}) };
    if (!bark) main = tint ?? "#" + new T.Color(...map.mean).getHexString();
    const near = bark && trunk ? simplify(g, trunk) : g; w.part(near, name); if (far) w.part(bark ? simplify(g, far.trunk) : thin(g, far.leaves, far.grow), name, { far: 1 });
  }
  const f = w.json.parts.filter((p) => p.far).reduce((n, p) => n + p.idx[1] / 3, 0); return w.done({ size: sizeOf(w.json), color: shown ?? main, ...(f ? { far: f } : {}) });
}

// ---- Models that move
function clips(w, root, mixerRoot, bones, place, list) {
  const mixer = new T.AnimationMixer(mixerRoot), flat = (b) => { const m = new T.Matrix4().multiplyMatrices(place, b.matrixWorld), p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(); m.decompose(p, q, s); return [p, q]; }, info = {};
  w.json.bones = bones.length; w.json.clips = {};
  for (const [name, { clip, feet, speed }] of Object.entries(list)) {
    const n = Math.max(12, Math.min(40, Math.round(clip.duration * 20))), rot = new Int16Array(n * bones.length * 4), pos = new Float32Array(n * bones.length * 3), steps = []; mixer.stopAllAction(); const action = mixer.clipAction(clip); action.play();
    for (let f = 0; f < n; f++) { mixer.setTime(clip.duration * f / n); root.updateMatrixWorld(true); bones.forEach((b, i) => { const [p, q] = flat(b); pos.set(p.toArray(), (f * bones.length + i) * 3); rot.set(q.toArray().map((v) => Math.round(v * 32767)), (f * bones.length + i) * 4); }); if (feet) steps.push(feet.map((i) => [pos[(f * bones.length + i) * 3 + 1], pos[(f * bones.length + i) * 3 + 2]])); }
    let v = speed; if (feet) { const dt = clip.duration / n, all = []; feet.forEach((_, j) => { const ys = steps.map((s) => s[j][0]), low = Math.min(...ys), high = Math.max(...ys); for (let f = 0; f < n; f++) { const a = steps[f][j], b = steps[(f + 1) % n][j]; if (a[0] < low + (high - low) * 0.25 && b[1] < a[1]) all.push((a[1] - b[1]) / dt); } }); all.sort((a, b) => a - b); v = all[all.length >> 1]; }
    const lo = Math.min(...pos), hi = Math.max(...pos); w.json.clips[name] = { seconds: +clip.duration.toFixed(3), frames: n, lo, hi, pos: w.pack.add(Uint16Array.from(pos, (x) => Math.round((x - lo) / (hi - lo) * 65535)))[0], rot: w.pack.add(rot)[0], ...(v ? { speed: +v.toFixed(2) } : {}) }; info[name] = v ? +v.toFixed(2) : 0;
  }
  return info;
}
const rest = (w, bones, place) => { const a = new Float32Array(bones.length * 7); bones.forEach((b, i) => { const m = new T.Matrix4().multiplyMatrices(place, b.matrixWorld), p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(); m.decompose(p, q, s); a.set([...p.toArray(), ...q.toArray()], i * 7); }); w.json.rest = w.pack.add(a)[0]; };
/** Skinned triangles as shared points, so that they can be rounded and smoothed. */
function welded(list, skin) {
  const verts = [], tri = [], seen = new Map();
  for (const { g, tag } of list) { const { position: p, skinIndex: si, skinWeight: sw } = g.attributes, ids = []; for (let i = 0; i < p.count; i++) { const k = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v * 1e4)).join(); let id = seen.get(k); if (id === undefined) { id = verts.length; seen.set(k, id); const m = new Map(); for (let c = 0; c < 4; c++) { const x = sw.getComponent(i, c); if (x > 0) { const b = skin(si.getComponent(i, c)); m.set(b, (m.get(b) ?? 0) + x); } } verts.push({ p: [p.getX(i), p.getY(i), p.getZ(i)], w: m }); } ids.push(id); } for (let i = 0; i < ids.length; i += 3) if (new Set(ids.slice(i, i + 3)).size === 3) tri.push([ids[i], ids[i + 1], ids[i + 2], tag]); }
  return [tri, verts];
}
function shared(tri, verts) { // one normal per point over all materials, then one shape per material
  const nor = verts.map(() => new T.Vector3()), A = new T.Vector3(), B = new T.Vector3(), C = new T.Vector3(); for (const [a, b, c] of tri) { A.fromArray(verts[a].p); B.fromArray(verts[b].p).sub(A); C.fromArray(verts[c].p).sub(A); B.cross(C); for (const i of [a, b, c]) nor[i].add(B); } nor.forEach((n) => n.normalize());
  const out = {}; for (const [a, b, c, t] of tri) (out[t] ??= []).push(a, b, c);
  return Object.entries(out).map(([tag, ids]) => { const map = new Map(), idx = ids.map((i) => { if (!map.has(i)) map.set(i, map.size); return map.get(i); }), g = new T.BufferGeometry(), n = map.size, P = new Float32Array(n * 3), N = new Float32Array(n * 3), I = new Uint16Array(n * 4), W = new Float32Array(n * 4);
    for (const [i, j] of map) { P.set(verts[i].p, j * 3); N.set(nor[i].toArray(), j * 3); const top = [...verts[i].w].sort((x, y) => y[1] - x[1]).slice(0, 4), s = top.reduce((v, x) => v + x[1], 0) || 1; top.forEach(([b, x], k) => { I[j * 4 + k] = b; W[j * 4 + k] = x / s; }); }
    g.setAttribute("position", new T.BufferAttribute(P, 3)); g.setAttribute("normal", new T.BufferAttribute(N, 3)); g.setAttribute("skinIndex", new T.BufferAttribute(I, 4)); g.setAttribute("skinWeight", new T.BufferAttribute(W, 4)); g.setIndex(idx); return [tag, g]; });
}
/** An animal from FBX. */
export async function animal({ file, length, turn, mats, names, take, feet, speed, round = 1 }) {
  const o = await new FBXLoader().loadAsync(file); o.updateMatrixWorld(true); let m; o.traverse((x) => { if (x.isSkinnedMesh) m = x; });
  // Measured in the first picture of its main movement: the pose of the file can be another size.
  const main = o.animations.find((a) => a.name.endsWith("|" + Object.values(take)[0])), mixer = new T.AnimationMixer(o); m.skeleton.pose(); o.updateMatrixWorld(true);
  const bones = m.skeleton.bones, bind = m.skeleton.boneInverses.map((i) => new T.Matrix4().multiplyMatrices(m.matrixWorld, new T.Matrix4().multiplyMatrices(m.bindMatrixInverse, i.clone().invert())));
  mixer.clipAction(main).play(); mixer.setTime(0.001); o.updateMatrixWorld(true); m.skeleton.update(); const box = new T.Box3(), v = new T.Vector3(); for (let i = 0; i < m.geometry.attributes.position.count; i++) box.expandByPoint(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld));
  const s = box.getSize(new T.Vector3()), c = box.getCenter(new T.Vector3()), k = length / s.z, place = new T.Matrix4().makeRotationY(turn ? Math.PI : 0).multiply(new T.Matrix4().makeScale(k, k, k)).multiply(new T.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z)), w = writer();
  const g = read(m, new T.Matrix4().multiplyMatrices(place, m.matrixWorld)), groups = byMaterial(m.geometry.index ? read(m, place) : m.geometry, m); let [tri, verts] = welded(Object.entries(groups).map(([n, r]) => ({ tag: names[n], g: pick(g, r) })), (i) => i); for (let i = 0; i < round; i++) [tri, verts] = rounder(tri, verts);
  w.json.mats = mats; for (const [tag, q] of shared(tri, verts)) w.part(q, tag);
  rest(w, bind.map((b) => ({ matrixWorld: b })), place); const at = Object.fromEntries(Object.entries(take).map(([n, a]) => [n, { clip: o.animations.find((x) => x.name.endsWith("|" + a)), feet: feet && n !== "idle" ? bones.map((b, i) => [b.name, i]).filter(([b]) => feet.test(b)).map(([, i]) => i) : undefined, speed: speed?.[n] }]));
  const info = clips(w, o, o, bones, place, at); return w.done({ size: s.multiplyScalar(k).toArray().map((x) => +x.toFixed(2)), color: look(w.json), moves: info, bonesNamed: bones.map((b) => b.name).join(" ") });
}
/** The person: a base body that is dressed here, because the free model only wears underwear. Same skeleton as the animations. */
export async function person({ file, moves, dir, take, height }) {
  const L = new GLTFLoader(), body = (await L.loadAsync(file)).scene, lib = await L.loadAsync(moves); body.updateMatrixWorld(true); const all = []; body.traverse((m) => m.isSkinnedMesh && all.push(m)); const sk = all[0].skeleton, w = writer();
  const rig = lib.scene; let other; rig.traverse((m) => { if (m.isSkinnedMesh) other ??= m.skeleton; }); const bones = sk.bones.map((b) => other.bones.find((x) => x.name === b.name)), box = new T.Box3().setFromObject(body), k = height / (box.max.y - box.min.y), place = new T.Matrix4().makeScale(k, k, k).multiply(new T.Matrix4().makeTranslation(0, -box.min.y, 0));
  const P = (n) => new T.Vector3().setFromMatrixPosition(new T.Matrix4().multiplyMatrices(place, sk.bones.find((b) => b.name === n).matrixWorld)), neck = P("neck_01").y, hip = P("pelvis").y, wrist = Math.abs(P("lowerarm_l").x), foot = P("foot_l").y; const face = {};
  const skin = all.find((m) => /Body/.test(m.name)), img = (n) => dir + n, map = async (n, s, q, o) => picture(w.pack, img(n), s, q, o), sc = await map("T_Human_Male_BaseColor.png", 1024, 0.82), sn = await map("T_Human_Male_Normal.png", 512, 0.8), hc = await map("T_Hair_1_BaseColor.png", 256, 0.8), eye = await map("T_Eye_Brown.png", 128, 0.85);
  w.json.mats = { shirt: { main: 1, color: "#3f6f9f", rough: 0.9, metal: 0 }, trousers: { main: 2, color: "#2b3140", rough: 0.9, metal: 0 }, shoes: { color: "#8f8b84", rough: 0.6, metal: 0 }, skin: { map: sc.at, normal: sn.at, mean: sc.mean, rough: 0.6, metal: 0 }, hair: { map: hc.at, mean: hc.mean, color: "#2c1d12", rough: 0.7, metal: 0, double: 1 }, eye: { map: eye.at, mean: eye.mean, rough: 0.2, metal: 0 } };
  for (const m of all) { if (/lash/i.test(m.name)) continue; const own = m.skeleton.bones.map((b) => sk.bones.findIndex((x) => x.name === b.name)), g = read(m, new T.Matrix4().multiplyMatrices(place, m.matrixWorld)), uv = g.attributes.uv.array; for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i]; for (let i = 0; i < g.attributes.skinIndex.array.length; i++) g.attributes.skinIndex.array[i] = own[g.attributes.skinIndex.array[i]];
    if (m !== skin) { w.part(keep(g, ["position", "normal", "uv", "skinIndex", "skinWeight"]), /Eyes/.test(m.name) ? "eye" : "hair"); continue; }
    const p = g.attributes.position, n = p.count / 3, sets = { skin: [], shirt: [], trousers: [], shoes: [] };
    for (let t = 0; t < n; t++) { const x = (Math.abs(p.getX(t * 3)) + Math.abs(p.getX(t * 3 + 1)) + Math.abs(p.getX(t * 3 + 2))) / 3, y = (p.getY(t * 3) + p.getY(t * 3 + 1) + p.getY(t * 3 + 2)) / 3; sets[y < foot + 0.03 ? "shoes" : y < hip + 0.05 ? "trousers" : y < neck + 0.01 - 0.02 * (x < 0.06 ? 1 : 0) && x < wrist * 0.86 ? "shirt" : "skin"].push([t * 3, 3]); }
    w.part(keep(pick(g, sets.skin), ["position", "normal", "uv", "skinIndex", "skinWeight"]), "skin");
    // Cloth: the same surface, smoothed until no muscles show, and a little wider than the body.
    for (const [name, wide, smooth] of [["shirt", 0.014, 14], ["trousers", 0.013, 10], ["shoes", 0.012, 6]]) { const [tri, verts] = welded([{ g: pick(g, sets[name]), tag: name }], (i) => i), near = verts.map(() => new Set()), count = new Map(); for (const [a, b, c] of tri) for (const [u, v] of [[a, b], [b, c], [c, a]]) { near[u].add(v); near[v].add(u); const q = u < v ? `${u},${v}` : `${v},${u}`; count.set(q, (count.get(q) ?? 0) + 1); } const rim = new Set(); for (const [q, c] of count) if (c === 1) q.split(",").forEach((i) => rim.add(+i));
      const open = verts.map((_, i) => rim.has(i)); for (let r = 0; r < smooth; r++) { const old = verts.map((v) => v.p); verts.forEach((v, i) => { const l = [...near[i]].filter((j) => !open[i] || open[j]); if (l.length < 2) return; v.p = v.p.map((x, a) => x * 0.5 + 0.5 * l.reduce((q, j) => q + old[j][a], 0) / l.length); }); }
      const [[, q]] = shared(tri, verts), N = q.attributes.normal.array, A = q.attributes.position.array; for (let i = 0; i < A.length; i++) A[i] += N[i] * wide; w.part(q, name); }
  }
  const at = (b) => ({ matrixWorld: b }); rest(w, sk.bones.map((b) => at(b.matrixWorld)), place);
  const feet = ["ball_l", "ball_r"].map((n) => sk.bones.findIndex((b) => b.name === n)); rig.updateMatrixWorld(true); const info = clips(w, rig, rig, bones, place, Object.fromEntries(Object.entries(take).map(([n, a]) => [n, { clip: lib.animations.find((x) => x.name === a), feet: /walk|run/.test(n) ? feet : undefined }]))); Object.assign(face, { neck, hip, wrist, foot });
  return w.done({ size: [0.55, height, 0.35], color: "#3f6f9f", moves: info });
}

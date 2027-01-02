/**
 * The "film" part of 3D drawings that use LIB: what happens to a picture after Three.js has drawn it. This text runs
 * inside the closed 3D worker, next to libraryWorker.ts, and needs nothing from the AI's code.
 *
 * One picture: scene (HDR, with depth) → soft dark corners from the depth → a chain of smaller, softer pictures for glow
 * and reflected light → sun rays, only when a low sun is in front of the camera → everything together with haze,
 * film colours and a slightly darker edge. `quality`: "quick" (a very slow computer: colours and haze only), "play"
 * (preview while playing), "still" (a paused picture), "export" (the same as "still", several times with tiny shifts
 * of camera and sun, and the average of them: smooth edges and soft shadows without more memory).
 * Everything follows from the moment alone, so preview, export and a reopened project match. Drawings without a
 * background (graphics over a video) never come here. Any failure means: the normal picture, without an error.
 */
export const FILM_WORKER = String.raw`
const quad = new T.Mesh(new T.PlaneGeometry(2, 2)), stage = new T.Scene(), flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), targets = new Map(), passes = new Map(); quad.frustumCulled = false; stage.add(quad);
const COMMON = 'varying vec2 u; uniform sampler2D tDepth; uniform vec2 near; uniform vec2 lens;\n' +
  'float far(vec2 p) { float d = texture2D(tDepth, p).x; return near.x * near.y / (near.y - d * (near.y - near.x)); }\n' + // metres in front of the camera
  'vec3 at(vec2 p) { float z = far(p); return vec3((p * 2.0 - 1.0) * lens * z, -z); }\n';
const pass = (name, body, uniforms, more) => {
  let m = passes.get(name);
  if (!m) { m = new T.ShaderMaterial(Object.assign({ uniforms: {}, depthTest: false, depthWrite: false, toneMapped: false, vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: body }, more)); passes.set(name, m); }
  for (const k in uniforms) { if (m.uniforms[k]) m.uniforms[k].value = uniforms[k]; else m.uniforms[k] = { value: uniforms[k] }; } return m;
};
const draw = (material, to) => { quad.material = material; renderer.setRenderTarget(to || null); renderer.render(stage, flat); };
function target(name, w, h, o) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h)); let t = targets.get(name); const samples = (o && o.samples) || 0;
  if (t && (t.width !== w || t.height !== h || t.samples !== samples)) { if (t.depthTexture) t.depthTexture.dispose(); t.dispose(); t = null; }
  if (!t) { t = new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: !!(o && o.depth), samples, generateMipmaps: false }); if (o && o.depth) { t.depthTexture = new T.DepthTexture(w, h, T.UnsignedIntType); } targets.set(name, t); }
  return t;
}

// ---- The passes
// Soft dark corners: how much of the room around a point is filled by other things. Sizes follow the distance, so a cup and a street both work.
const corners = (n) => COMMON + 'uniform vec2 px; uniform float turn; uniform vec3 reach;\nvoid main() {\n  float d = texture2D(tDepth, u).x; if (d >= 1.0) { gl_FragColor = vec4(1.0, 1e4, 0.0, 1.0); return; }\n  vec3 p = at(u), l = p - at(u - vec2(px.x, 0.0)), r = at(u + vec2(px.x, 0.0)) - p, b = p - at(u - vec2(0.0, px.y)), t = at(u + vec2(0.0, px.y)) - p;\n' +
  '  vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t)); float z = -p.z, R = reach.x * z * lens.y * 2.0, sum = 0.0;\n' +
  '  vec2 c = mod(gl_FragCoord.xy, 4.0); float a = (mod(c.x * 7.0 + c.y * 5.0 + mod(c.x * c.y, 3.0) * 2.0, 16.0) + turn) * 0.3926991;\n' +
  '  for (int i = 0; i < ' + n + '; i++) { float k = (float(i) + 0.5) / ' + n + '.0, q = a + float(i) * 2.3999632; vec2 s = u + vec2(cos(q) * lens.y / lens.x, sin(q)) * reach.x * k; if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) continue; vec3 v = at(s) - p; float vv = dot(v, v), f = max(0.0, 1.0 - vv / (R * R)); sum += f * max(0.0, dot(v, n) / sqrt(vv + 1e-6) - 0.09) * (0.35 + k); }\n' +
  '  float ao = clamp(1.0 - sum / ' + n + '.0 * 5.6, 0.0, 1.0); ao *= ao * (1.6 - 0.6 * ao); gl_FragColor = vec4(mix(ao, 1.0, smoothstep(60.0, 140.0, z)), z, 0.0, 1.0);\n}';
const SOFTEN = 'varying vec2 u; uniform sampler2D tAo; uniform vec2 px; void main() { vec2 m = texture2D(tAo, u).xy; float sum = 0.0, w = 0.0; for (int x = -2; x < 2; x++) for (int y = -2; y < 2; y++) { vec2 s = texture2D(tAo, u + (vec2(float(x), float(y)) + 0.5) * px).xy; float k = max(1e-4, 1.0 - abs(s.y - m.y) / (m.y * 0.04 + 0.02)); sum += s.x * k; w += k; } gl_FragColor = vec4(sum / w, m.y, 0.0, 1.0); }';
// Each step is half as large. The first one keeps single bright points from flickering.
const SMALLER = 'varying vec2 u; uniform sampler2D tMap; uniform vec2 px; uniform float first; vec3 g(float x, float y) { vec3 c = min(texture2D(tMap, u + vec2(x, y) * px).rgb, vec3(24.0)); return first > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b)) * 0.25) : c; }\n' +
  'void main() { vec3 c = g(0.0, 0.0) * 0.125 + (g(-2.0, -2.0) + g(2.0, -2.0) + g(-2.0, 2.0) + g(2.0, 2.0)) * 0.03125 + (g(0.0, 2.0) + g(0.0, -2.0) + g(2.0, 0.0) + g(-2.0, 0.0)) * 0.0625 + (g(-1.0, -1.0) + g(1.0, -1.0) + g(-1.0, 1.0) + g(1.0, 1.0)) * 0.125; if (first > 0.5) c /= max(0.1, 1.0 - max(c.r, max(c.g, c.b)) * 0.25); gl_FragColor = vec4(c, 1.0); }';
const LARGER = 'varying vec2 u; uniform sampler2D tMap, tLow; uniform vec2 px; uniform float mixIn; vec3 g(float x, float y) { return texture2D(tLow, u + vec2(x, y) * px).rgb; } void main() { vec3 c = (g(0.0, 0.0) * 4.0 + (g(1.0, 0.0) + g(-1.0, 0.0) + g(0.0, 1.0) + g(0.0, -1.0)) * 2.0 + g(1.0, 1.0) + g(-1.0, 1.0) + g(1.0, -1.0) + g(-1.0, -1.0)) / 16.0; gl_FragColor = vec4(mix(texture2D(tMap, u).rgb, c, mixIn), 1.0); }';
// Sun rays: the bright sky near the sun, smeared away from it. Things in front of it cut the light into rays.
const SHINE = COMMON + 'uniform sampler2D tMap; uniform vec2 sun; void main() { vec2 d = (u - sun) * vec2(lens.x / lens.y, 1.0); vec3 c = texture2D(tMap, u).rgb; gl_FragColor = vec4(c * step(1.0, texture2D(tDepth, u).x) * exp(-dot(d, d) * 7.0) * smoothstep(0.25, 1.4, dot(c, vec3(0.3, 0.6, 0.1))), 1.0); }';
const SMEAR = 'varying vec2 u; uniform sampler2D tMap; uniform vec2 sun; uniform float step1; void main() { vec3 c = vec3(0.0); vec2 d = (sun - u) * step1; for (int i = 0; i < 8; i++) c += texture2D(tMap, u + d * float(i)).rgb; gl_FragColor = vec4(c / 8.0, 1.0); }';
// Blur of what lies far behind the star. Sharp things never run into it.
const blurPass = (n) => COMMON + 'uniform sampler2D tMap; uniform vec4 focus; uniform float turn; float off(vec2 p) { return smoothstep(focus.x, focus.y, far(p)); }\nvoid main() { float o = off(u); vec3 sum = texture2D(tMap, u).rgb; float w = 1.0; if (o > 0.0) { float a = mod(gl_FragCoord.x * 2.0 + gl_FragCoord.y * 3.0, 5.0) * 1.2566 + turn; for (int i = 0; i < ' + n + '; i++) { float k = sqrt((float(i) + 0.5) / ' + n + '.0), q = a + float(i) * 2.3999632; vec2 s = u + vec2(cos(q) * lens.y / lens.x, sin(q)) * focus.z * o * k; float e = smoothstep(0.0, 0.35, off(s) - k * o * 0.4); sum += min(texture2D(tMap, s).rgb, vec3(12.0)) * e; w += e; } } gl_FragColor = vec4(sum / w, o); }';
const FINAL = COMMON + [
  'uniform sampler2D tMap, tAo, tSoft, tWide, tRays, tBlur, tSky; uniform vec4 use; uniform vec2 aoPx; uniform vec3 haze; uniform vec3 right, up, ahead; uniform vec3 rays; uniform float glow, sky360; uniform vec4 plain; uniform vec3 plainLight;',
  'vec3 fit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537, b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }',
  'vec3 aces(vec3 c) { const mat3 I = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777), O = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602); return clamp(O * fit(I * (c / 0.6)), 0.0, 1.0); }',
  // Film: greens like in nature, a little blue in the deepest shadows, a little warmth in the lights.
  'vec3 film(vec3 c) { c = aces(c); float y = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(y), c, 1.04); float green = max(0.0, c.g - max(c.r, c.b)); c += green * vec3(0.16, -0.16, 0.05); c += vec3(-0.0012, 0.0004, 0.0035) * (1.0 - smoothstep(0.0, 0.25, y)); return c * mix(vec3(1.0), vec3(1.015, 1.0, 0.965), smoothstep(0.35, 1.0, y)); }',
  'vec3 show(vec3 c) { return mix(pow(c, vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }',
  'void main() {',
  '  vec3 c = texture2D(tMap, u).rgb; float d = texture2D(tDepth, u).x, z = far(u); bool solid = d < 1.0;',
  '  float far2 = 0.0; if (use.z > 0.0) { vec4 b = texture2D(tBlur, u); far2 = b.a * 0.7; c = mix(c, b.rgb, smoothstep(0.02, 0.3, b.a)); }',
  '  if (use.x > 0.0 && solid) {',
  //   The corner picture can be smaller: only neighbours at the same distance count, so nothing gets a dark border.
  '    float ao = 0.0, w = 0.0; for (int i = 0; i < 4; i++) { vec2 o = vec2(i == 1 || i == 3 ? 0.5 : -0.5, i > 1 ? 0.5 : -0.5) * aoPx, s = texture2D(tAo, u + o).xy; float k = 1.0 / (0.02 + abs(s.y - z) / z * 12.0); ao += s.x * k; w += k; } ao /= w;',
  //   Light comes back from what is near: dark corners take the colour of their surroundings. Bright light is darkened less.
  '    float l = dot(c, vec3(0.2126, 0.7152, 0.0722)), dark = mix(1.0, ao, use.x * (1.0 - far2) * mix(1.0, 0.55, smoothstep(0.35, 1.6, l))); vec3 near1 = texture2D(tWide, u).rgb; c = c * dark + c * min(near1 / (dot(near1, vec3(0.33)) + 0.02), vec3(2.0)) * (1.0 - dark) * 0.28;',
  '  }',
  '  if (haze.x > 0.0) { vec3 v = normalize(ahead + right * (u.x * 2.0 - 1.0) * lens.x + up * (u.y * 2.0 - 1.0) * lens.y); float way = z * length(vec3((u * 2.0 - 1.0) * lens, 1.0)); if (solid) c = mix(c, texture2D(tSky, vec2(atan(v.z, v.x) * 0.15915494 + 0.5, 0.5)).rgb * sky360, 1.0 - exp(-max(0.0, way - haze.y) * haze.x)); }',
  '  if (use.w > 0.0) c += texture2D(tRays, u).rgb * rays;',
  '  if (glow > 0.0) { vec3 s = texture2D(tSoft, u).rgb; c = mix(c, s, glow) + max(vec3(0.0), s - 0.8) * glow * 3.0; }',
  //   A plain background keeps exactly the colour it was given; only glow is added.
  '  c = film(max(c, vec3(0.0))); bool bare = plain.a > 0.0 && !solid; if (bare) c += plain.rgb - film(plainLight);',
  '  vec2 e = (u - 0.5) * vec2(1.0, 0.85); c *= 1.0 - use.y * (plain.a > 0.0 ? 0.4 : 1.0) * smoothstep(0.12, 0.62, dot(e, e) * 1.6);',
  '  gl_FragColor = vec4(show(clamp(c, 0.0, 1.0)), 1.0);',
  '}'].join('\n');
const ADD = 'varying vec2 u; uniform sampler2D tMap; uniform float part; void main() { gl_FragColor = vec4(texture2D(tMap, u).rgb * part, part); }';
// A tiny noise hides the steps of smooth skies.
const OUT = 'varying vec2 u; uniform sampler2D tMap; void main() { float n = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) - 0.5; gl_FragColor = vec4(texture2D(tMap, u).rgb + n / 255.0, 1.0); }';

/** The light value that the film colours turn into this colour, so that a plain background keeps the colour it was given. */
const known = new Map();
function before(color) {
  const key = color.getHex(); if (known.has(key)) return known.get(key); const want = [color.r, color.g, color.b].map((v) => Math.min(0.97, Math.max(0.0005, v))), x = want.slice();
  const fit = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081), aces = ([r, g, b]) => { const a = fit((0.59719 * r + 0.35458 * g + 0.04823 * b) / 0.6), c = fit((0.076 * r + 0.90834 * g + 0.01566 * b) / 0.6), d = fit((0.0284 * r + 0.13383 * g + 0.83777 * b) / 0.6); return [1.60475 * a - 0.53108 * c - 0.07367 * d, -0.10208 * a + 1.10813 * c - 0.00605 * d, -0.00327 * a - 0.07276 * c + 1.07602 * d]; };
  for (let i = 0; i < 80; i++) { const got = aces(x); for (let k = 0; k < 3; k++) x[k] = Math.min(1.2, Math.max(1e-5, x[k] * Math.min(1.6, Math.max(0.6, want[k] / Math.max(1e-5, got[k]))))); }
  const c = new T.Color(); c.r = x[0]; c.g = x[1]; c.b = x[2]; known.set(key, c); return c;
}

const V = new T.Vector3(), SIZES = { quick: { ao: 0, samples: 0 }, play: { ao: 6, scale: 0.5, blur: 8, samples: 4 }, still: { ao: 12, scale: 1, blur: 20, samples: 4 }, export: { ao: 12, scale: 1, blur: 20, samples: 4 } };
function one(scene, camera, w, h, q, light, focus, sample, to) {
  const S = SIZES[q], main = target('main', w, h, { depth: true, samples: S.samples }), back = scene.background, fog = scene.fog, own = back && back.isColor ? before(back) : null, misty = fog && !light.strip && !light.asked ? fog.color : null;
  // Tone mapping comes at the end. Materials find the same state in every picture, so they are built once.
  const tone = renderer.toneMapping; renderer.toneMapping = T.NoToneMapping;
  try { if (own) scene.background = own; if (light.strip) scene.fog = null; else if (misty) fog.color = before(misty); renderer.setRenderTarget(main); renderer.clear(); renderer.render(scene, camera); } finally { scene.background = back; scene.fog = fog; if (misty) fog.color = misty; renderer.toneMapping = tone; renderer.setRenderTarget(null); }
  const lens = new T.Vector2(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]), base = { tDepth: main.depthTexture, near: new T.Vector2(camera.near, camera.far), lens }, px = (t) => new T.Vector2(1 / t.width, 1 / t.height), turn = sample * 0.618034 * 16 % 16;
  const e = camera.matrixWorld.elements, right = new T.Vector3(e[0], e[1], e[2]), up = new T.Vector3(e[4], e[5], e[6]), ahead = new T.Vector3(-e[8], -e[9], -e[10]), use = new T.Vector4(S.ao ? light.corners : 0, 0.2, 0, 0);
  let ao = main, soft = main, wide = main, blur = main, rays = main; const shine = new T.Vector3();
  if (S.ao) {
    const a = target('corners', w * S.scale, h * S.scale), b = target('soft corners', w * S.scale, h * S.scale);
    draw(pass('corners' + S.ao, corners(S.ao), { ...base, px: px(a), turn, reach: new T.Vector3(0.1, 0, 0) }), a); draw(pass('soften', SOFTEN, { tAo: a.texture, px: px(a) }), b); ao = b;
    if (focus && focus.z > 0) { blur = target('blur', w * (q === 'play' ? 0.5 : 1), h * (q === 'play' ? 0.5 : 1)); draw(pass('blur' + S.blur, blurPass(S.blur), { ...base, tMap: main.texture, focus, turn }), blur); use.z = 1; }
  }
  if (q !== 'quick') {
    // Sizes follow the height of the picture, so glow looks the same at every size.
    const steps = [], top = Math.max(1, Math.round(Math.log2(h / 9))); let from = main; for (let i = 1; i <= Math.min(7, top); i++) { const t = target('step' + i, w / 2 ** i, h / 2 ** i); draw(pass('smaller', SMALLER, { tMap: from.texture, px: px(from), first: i === 1 ? 1 : 0 }), t); steps.push(t); from = t; }
    wide = steps[Math.max(0, steps.length - 3)]; for (let i = steps.length - 2; i >= 0; i--) { const t = target('up' + i, steps[i].width, steps[i].height); draw(pass('larger', LARGER, { tMap: steps[i].texture, tLow: from.texture, px: px(from), mixIn: 0.62 }), t); from = t; } soft = from;
    // Rays: only for a low sun that is in the picture or just beside it.
    if (light.sun && light.rays > 0) { V.copy(light.sun); const facing = V.dot(ahead); if (facing > 0.35) { const sun = new T.Vector2(0.5 + 0.5 * V.dot(right) / facing / lens.x, 0.5 + 0.5 * V.dot(up) / facing / lens.y), out = Math.max(Math.abs(sun.x - 0.5), Math.abs(sun.y - 0.5)), k = light.rays * Math.max(0, Math.min(1, (0.95 - out) / 0.4));
      if (k > 0) { const a = target('shine', w / 4, h / 4), b = target('shine 2', w / 4, h / 4); draw(pass('shine', SHINE, { ...base, tMap: steps[Math.min(1, steps.length - 1)].texture, sun }), a); draw(pass('smear', SMEAR, { tMap: a.texture, sun, step1: 0.72 / 8 }), b); draw(pass('smear', SMEAR, { tMap: b.texture, sun, step1: 0.72 / 64 }), a); rays = a; use.w = 1; shine.setScalar(k); } } }
  }
  draw(pass('final', FINAL, { ...base, tMap: main.texture, tAo: ao.texture, aoPx: px(ao), tSoft: soft.texture, tWide: wide.texture, tRays: rays.texture, tBlur: blur.texture, tSky: light.strip || main.texture, use, haze: new T.Vector3(light.strip && light.haze ? light.haze : 0, light.clear || 0, 0), right, up, ahead, rays: shine, plain: own ? new T.Vector4(back.r, back.g, back.b, 1) : new T.Vector4(), plainLight: own ? new T.Vector3(own.r, own.g, own.b) : new T.Vector3(), glow: q === 'quick' ? 0 : light.glow, sky360: light.even || 1 }), to);
}
// Evenly spread points: every sample shifts the picture by a part of a pixel.
const spread = (i, base) => { let f = 1, r = 0; for (let k = i + 1; k > 0; k = Math.floor(k / base)) { f /= base; r += f * (k % base); } return r; };
let samples = 0;
return {
  /** How many pictures are averaged in an export; 0 until it is known. */ get samples() { return samples; },
  render(scene, camera, w, h, quality, light, focus, seconds) {
    const q = SIZES[quality] ? quality : 'still', out = target('out', w, h);
    if (q !== 'export') { one(scene, camera, w, h, q, light, focus, 0, out); draw(pass('out', OUT, { tMap: out.texture }), null); return; }
    // Few pictures: the sun moves less, or single shadows would show.
    const all = target('all', w, h), N = (n) => { const jitter = n > 0, soft = Math.min(1, samples / 8 + 0.1); if (jitter) { camera.setViewOffset(w, h, spread(n, 2) - 0.5, spread(n, 3) - 0.5, w, h); light.move((spread(n, 5) - 0.5) * soft, (spread(n, 7) - 0.5) * soft); } try { one(scene, camera, w, h, 'export', light, focus, n, out); } finally { if (jitter) { camera.clearViewOffset(); light.move(0, 0); } } };
    // The first picture of an export decides for the whole film, so that no frame looks different from the next.
    const first = !samples; let large = false; if (first) { const wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); N(0); draw(pass('out', OUT, { tMap: out.texture }), null); wait(); const a = seconds(); N(0); N(1); draw(pass('out', OUT, { tMap: out.texture }), null); wait(); const ms = (seconds() - a) / 2; samples = ms < 16 ? 8 : ms < 28 ? 4 : ms < 45 ? 3 : ms < 130 ? 2 : 1; large = ms < 70; }
    if (samples > 1 && large && light.fine && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 8192) light.fine();
    renderer.setRenderTarget(all); renderer.setClearColor(0, 0); renderer.clear(); const auto = renderer.autoClear;
    for (let n = 0; n < samples; n++) { N(n); renderer.autoClear = false; try { draw(pass('add', ADD, { tMap: out.texture, part: 1 / samples }, { transparent: true, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor }), all); } finally { renderer.autoClear = auto; } }
    draw(pass('out', OUT, { tMap: all.texture }), null);
    if (first && gl.getError()) throw new Error('not enough memory'); // then the normal picture is used for the whole film
  },
  /** Prepares every step, so that a mistake or a very slow computer shows now. Answers the milliseconds of one small picture. */
  ready(seconds) {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(40, 16 / 9, 0.1, 100), light = { corners: 1, glow: 0.05, rays: 1, sun: new T.Vector3(0, 0, -1), haze: 0.01, strip: null }, focus = new T.Vector4(5, 9, 0.01, 0); scene.background = new T.Color('#808080'); scene.add(new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial())); camera.position.z = 3; camera.updateMatrixWorld(); camera.updateProjectionMatrix();
    const go = (q, w, h) => this.render(scene, camera, w, h, q, light, focus, seconds), wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); go('play', 64, 36); go('still', 64, 36); wait(); let least = Infinity; for (let i = 0; i < 5; i++) { const a = seconds(); go('play', 64, 36); wait(); least = Math.min(least, seconds() - a); } return least; // other work of the computer does not count
  },
  free() { for (const t of targets.values()) { if (t.depthTexture) t.depthTexture.dispose(); t.dispose(); } targets.clear(); for (const m of passes.values()) m.dispose(); passes.clear(); quad.geometry.dispose(); },
};`;

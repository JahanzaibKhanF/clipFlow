// Scene builder: picture search, plan validation, layout and motion, save/load, one-step undo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTs } from './helpers-scene.mjs';
const { searchArtwork, getArtwork } = await loadTs('src/server/scene/artwork.ts');
const { validateScenePlan } = await loadTs('src/utils/ai/scene/plan.ts');
const { compileScene, orientation, boxAt, contrast } = await loadTs('src/utils/ai/scene/compile.ts');
const { checkArtworkSvg, orientSvg, gradientSvg } = await loadTs('src/utils/ai/scene/svg.ts');
const { evalKeyframes } = await loadTs('src/utils/keyframes.ts');
const { restoreProjectMedia } = await loadTs('src/utils/restoreProjectMedia.ts');
const { addSceneToDocument } = await loadTs('src/utils/ai/scene/handoff.ts');
const saved = JSON.parse(await readFile(new URL('./fixtures-scene-plans.json', import.meta.url), 'utf8'));

const W = 1280, H = 720, near = (a, b, e = 1, m) => assert.ok(Math.abs(a - b) <= e, `${m ?? ''} ${a} should be ${b}`);
const measure = (t, size, max) => { const w = t.length * size * 0.6, lines = Math.ceil(w / max); return { width: Math.min(max, w), height: lines * size * 1.2 + size * 0.18 }; };
const plan = (actor, more = {}) => validateScenePlan({ duration: 6, background: { color: '#aaddff', groundColor: '#448844', groundHeight: 0.3 }, texts: [], ...more,
  actors: [{ query: 'thing', alternatives: [], x: 0.5, y: 0.5, size: 0.3, depth: 5, facing: 'auto', onGround: false, start: 0, end: 6, motions: [], ...actor }, ...(more.actors ?? [])] }).plan;
const compile = (p, { facing = 'left', aspect = 1.5, width = W, height = H } = {}) => compileScene(p, p.actors.map(() => ({ facing, picture: { title: 'thing', svg: '<svg/>', aspect } })), { width, height, id: 's', frontZ: 0, measure });
const actorOf = (l, i = 0) => { const a = l.images.find((m) => m.id === `s-actor-${i}`); return { ...a, x: a.imageX, y: a.imageY, w: a.width, h: a.height }; };
const one = (actor, opts) => actorOf(compile(plan(actor), opts));
const at = (a, t) => evalKeyframes(a.keyframes, t);
const times = (a, step = 0.05) => Array.from({ length: Math.floor((a.endTime - a.startTime) / step) + 1 }, (_, i) => a.startTime + i * step);
const inFrame = (b, m, w = W, h = H) => assert.ok(b.x >= -0.5 && b.y >= -0.5 && b.x + b.w <= w + 0.5 && b.y + b.h <= h + 0.5, `${m}: ${JSON.stringify(b)}`);
const CONTACT = H * 0.7 + H * 0.3 * 0.45; // one ground actor

test('search finds everyday words and uses alternatives', async () => {
  for (const [q, want] of [['bee', 'honeybee'], ['tree', /tree$/], ['cat', 'cat'], ['car', 'automobile'], ['horse', 'horse'], ['helicopter', 'helicopter'], ['birthday cake', 'birthday-cake'], ['running cat', 'cat'], ['trees', /tree$/]]) {
    const [best] = await searchArtwork(q);
    want instanceof RegExp ? assert.match(best.name, want, q) : assert.equal(best.name, want, q);
    assert.ok(best.score >= 0.5 && best.score <= 1);
  }
  assert.equal((await searchArtwork('ball', ['soccer ball']))[0].name, 'soccer-ball');
  assert.equal((await searchArtwork('zzqx', ['rocket']))[0].name, 'rocket');
});
test('search returns nothing rather than a random picture', async () => {
  for (const q of ['xylophone', 'quantum', 'zzqx', '', '!!!', 'the']) assert.deepEqual(await searchArtwork(q), [], q);
  assert.equal(await getArtwork('no-such-picture'), null);
  assert.equal(await getArtwork('__proto__'), null);
});
test('a chosen picture is one small, checked SVG with a recorded facing', async () => {
  const cat = await getArtwork('cat');
  assert.equal(cat.facing, 'left'); assert.match(cat.svg, /^<svg [^>]*>.*<\/svg>$/s); assert.ok(cat.svg.length < 64000);
  assert.equal((await getArtwork('rocket')).facing, 45);
  assert.equal((await getArtwork('soccer-ball')).facing, 'none');
  checkArtworkSvg(orientSvg(cat.svg, { mirror: true, rotate: 30 }, [0, 0, 128, 128])); checkArtworkSvg(gradientSvg('#ffffff', '#000000', 10, 10));
  for (const bad of ['<script>1</script>', '<image href="x"/>', '<rect onload="x"/>', '<use href="http://x"/>', '<rect fill="url(http://x)"/>', '<rect style="x"/>', '<foreignObject/>']) assert.throws(() => checkArtworkSvg(`<svg>${bad}</svg>`), bad);
});

test('validation clamps and repairs instead of rejecting', () => {
  const { plan: p, notes } = validateScenePlan({ duration: 99, background: { color: 'nope', groundColor: '#0F0', groundHeight: 5 }, extra: 1,
    actors: [{ query: ' cat ', alternatives: 'kitten, feline', x: 7, y: '0.5', size: 9, start: 5, end: 2, depth: 'x', facing: 'up',
      motions: [{ type: 'teleport' }, { type: 'travel' }, { type: 'Slide In', side: 'behind' }, { type: 'bounce', count: 9999, amount: -4 }, null] }, { x: 1 }, 'junk', ...Array(20).fill({ query: 'dog' })],
    texts: [{ content: 'Hi\u0000 there', color: 'red', size: 3 }, {}, ...Array(5).fill({ content: 'x' })] });
  assert.equal(p.duration, 15); assert.equal(p.background.groundColor, '#00ff00'); assert.equal(p.background.groundHeight, 0.6);
  assert.match(p.background.color, /^#[0-9a-f]{6}$/);
  const [cat] = p.actors;
  assert.deepEqual([cat.query, cat.alternatives, cat.x, cat.y, cat.size, cat.start, cat.end, cat.facing], ['cat', ['kitten', 'feline'], 1, 0.5, 1, 5, 15, 'auto']);
  assert.deepEqual(cat.motions.map((m) => m.type), ['slide-in', 'bounce']); assert.equal(cat.motions[0].side, 'left');
  assert.ok(p.actors.length <= 8 && p.texts.length <= 3); assert.ok(notes.length > 5);
  for (const m of cat.motions) assert.ok(m.start >= cat.start && m.end <= cat.end && m.end > m.start);
  assert.deepEqual(validateScenePlan(JSON.parse(JSON.stringify(p))).plan, p, 'a valid plan is unchanged');
  for (const bad of [null, [], 'x', {}, { actors: [], texts: [] }, { actors: [{ query: '' }] }]) assert.throws(() => validateScenePlan(bad), /no usable/);
});

test('travel goes from one point to the other and settles', () => {
  const a = one({ motions: [{ type: 'travel', start: 1, end: 4, from: { x: 0.3, y: 0.3 }, to: { x: 0.7, y: 0.6 } }] });
  const c = (t) => { const b = boxAt(a, t); return [(b.x + b.w / 2) / W, (b.y + b.h / 2) / H]; };
  near(c(0)[0], 0.3, 0.005); near(c(1)[1], 0.3, 0.005); near(c(2.5)[0], 0.5, 0.02); near(c(4)[0], 0.7, 0.005); near(c(6)[1], 0.6, 0.005);
  assert.equal(a.keyframes.find((k) => k.prop === 'x').keys.length, 2, 'few, editable keys');
});
test('bounce and hop leave the ground and land on it the right number of times', () => {
  for (const type of ['bounce', 'hop']) {
    const a = one({ onGround: true, motions: [{ type, start: 0, end: 6, amount: 0.2, count: 4 }] });
    near(Math.min(...times(a, 0.01).map((t) => at(a, t).y)), -0.2 * H, 2);
    let landings = 0; for (const t of [0, 1.5, 3, 4.5, 6]) { const b = boxAt(a, t); near(b.y + b.h, CONTACT, 1, `${type} ${t}`); landings++; }
    assert.equal(landings, 5); near(at(a, 0.75).y, type === 'hop' ? -0.2 * H : -0.2 * H, type === 'hop' ? 20 : 2);
  }
});
test('hover, sway, pulse and spin repeat and come back to rest', () => {
  const run = (m, prop) => { const a = one({ motions: [{ start: 0, end: 6, count: 3, ...m }] }); return [times(a, 0.01).map((t) => at(a, t)[prop]), a]; };
  const range = (v) => [Math.min(...v), Math.max(...v)];
  let [v] = run({ type: 'hover', amount: 0.05 }, 'y'); near(range(v)[0], -36); near(range(v)[1], 36); near(v.at(-1), 0); near(v[0], 0);
  [v] = run({ type: 'sway', amount: 10 }, 'rotation'); near(range(v)[0], -10, 0.1); near(range(v)[1], 10, 0.1); near(v.at(-1), 0, 0.1);
  [v] = run({ type: 'pulse', amount: 0.2 }, 'scale'); near(range(v)[0], 1, 0.01); near(range(v)[1], 1.2, 0.01); near(v.at(-1), 1, 0.01);
  [v] = run({ type: 'spin' }, 'rotation'); near(v.at(-1), 1080, 0.5); [v] = run({ type: 'spin', count: -2 }, 'rotation'); near(v.at(-1), -720, 0.5);
});
test('fade, slide-in and pop-in start hidden or away and end at rest', () => {
  let a = one({ motions: [{ type: 'fade', mode: 'in', start: 0, end: 2 }, { type: 'fade', mode: 'out', start: 4, end: 6 }] });
  assert.deepEqual([0, 3, 6].map((t) => at(a, t).opacity), [0, 1, 0]);
  for (const side of ['left', 'right', 'top', 'bottom']) {
    a = one({ motions: [{ type: 'slide-in', side, start: 0, end: 2 }] }); const b = boxAt(a, 0);
    assert.ok(b.x + b.w <= 0.5 || b.x >= W - 0.5 || b.y + b.h <= 0.5 || b.y >= H - 0.5, side); inFrame(boxAt(a, 2), side);
  }
  a = one({ motions: [{ type: 'pop-in', start: 0, end: 2 }] }); assert.equal(at(a, 0).scale, 0); assert.equal(at(a, 2).scale, 1);
});
test('combined motions equal the sum of their parts, in one track per property', () => {
  const travel = { type: 'travel', start: 0, end: 6, from: { x: 0.3, y: 0.3 }, to: { x: 0.7, y: 0.6 } }, hover = { type: 'hover', start: 1, end: 5, amount: 0.03, count: 4 }, slide = { type: 'slide-in', side: 'top', start: 0, end: 1 };
  const both = one({ motions: [travel, hover] }), t1 = one({ motions: [travel, { ...hover, amount: 0.03, start: 5.7, end: 6 }] }), h1 = one({ motions: [hover] });
  assert.equal(new Set(both.keyframes.map((k) => k.prop)).size, both.keyframes.length);
  for (const t of times(both, 0.1).filter((t) => t < 5.6)) near(at(both, t).y, at(t1, t).y + at(h1, t).y, 2.5, `y at ${t}`);
  assert.ok(one({ motions: [travel, hover, slide, { type: 'bounce', start: 2, end: 4 }] }).keyframes.every((k) => k.keys.every((q, i, all) => !i || q.t >= all[i - 1].t)));
});

test('a travelling actor faces the way it moves', () => {
  const go = (...xs) => plan({ motions: xs.slice(1).map((x, i) => ({ type: 'travel', start: i * 2, end: i * 2 + 2, from: { x: xs[i], y: 0.5 }, to: { x, y: 0.5 } })) }).actors[0], f = { width: W, height: H };
  assert.equal(orientation(go(0.2, 0.8), 'left', f).mirror, true); assert.equal(orientation(go(0.8, 0.2), 'left', f).mirror, false);
  assert.equal(orientation(go(0.2, 0.8), 'right', f).mirror, false); assert.equal(orientation(go(0.8, 0.2), 'right', f).mirror, true);
  assert.equal(orientation(go(0.8, 0.2), 'none', f).mirror, false);
  assert.equal(orientation(plan({ facing: 'right' }).actors[0], 'left', f).mirror, true, 'a still actor uses the plan');
  assert.equal(orientation({ ...go(0.8, 0.2), facing: 'right' }, 'left', f).mirror, false, 'movement beats the plan');
  // Drawn pointing up-right (45): straight up needs a quarter-right-angle anticlockwise.
  const up = plan({ motions: [{ type: 'travel', start: 0, end: 6, from: { x: 0.5, y: 0.8 }, to: { x: 0.5, y: 0.1 } }] }).actors[0];
  assert.deepEqual(orientation(up, 45, f), { mirror: false, rotate: -45 }); assert.deepEqual(orientation(go(0.2, 0.8), 45, f), { mirror: false, rotate: 45 }); assert.deepEqual(orientation(go(0.8, 0.2), 45, f), { mirror: true, rotate: -45 });
  // There and back: mirrored for the way back only.
  const back = actorOf(compile({ ...plan({}), actors: [go(0.2, 0.8, 0.2)] }));
  assert.equal(at(back, 1).scaleX, 1); assert.equal(at(back, 3).scaleX, -1);
  const turned = actorOf(compile({ ...plan({}), actors: [go(0.2, 0.8, 0.2)] }, { facing: 45 })); near(Math.abs(at(turned, 3).rotation), 180, 0.1);
});
test('ground actors stand on the ground line, nearer ones lower', () => {
  const a = one({ onGround: true, y: 0.1, motions: [{ type: 'travel', start: 0, end: 6, from: { x: -0.2, y: 0.3 }, to: { x: 1.2, y: 0.35 } }] });
  for (const t of times(a, 0.5)) { const b = boxAt(a, t); near(b.y + b.h, CONTACT, 1); }
  const thing = (depth) => ({ query: 'x', onGround: true, depth, size: 0.2 }), l = compile(validateScenePlan({ background: { groundColor: '#000000', groundHeight: 0.3 }, actors: [thing(9), thing(1)] }).plan);
  const [front, back] = [actorOf(l, 0), actorOf(l, 1)]; assert.ok(front.y + front.h > back.y + back.h + 20 && back.y + back.h > H * 0.7); assert.ok(front.zIndex < back.zIndex);
  const up = one({ onGround: true, motions: [{ type: 'travel', start: 1, end: 5, from: { x: 0.5, y: 0.7 }, to: { x: 0.5, y: -0.3 } }] });
  const b = boxAt(up, 0); near(b.y + b.h, CONTACT, 1); assert.ok(boxAt(up, 5).y + boxAt(up, 5).h <= 0, 'a climbing trip may leave the ground');
});
test('actors stay in frame unless they enter or leave', () => {
  const extra = [{ type: 'hover', start: 0, end: 6, amount: 0.2, count: 2 }, { type: 'sway', start: 0, end: 6, amount: 20, count: 2 }, { type: 'pulse', start: 0, end: 6, amount: 0.5, count: 2 }];
  for (const [width, height] of [[W, H], [720, 1280]]) for (const aspect of [0.4, 1, 2.5]) for (const size of [0.1, 1]) for (const [x, y] of [[0, 0], [1, 1], [0.5, 0]]) for (const motions of [[], extra, [{ type: 'bounce', start: 0, end: 6, amount: 0.8 }], [{ type: 'spin', start: 0, end: 6 }], [{ type: 'travel', start: 0, end: 6, from: { x: 0.02, y: 0.02 }, to: { x: 0.98, y: 0.98 } }, ...extra]]) {
    const a = one({ x, y, size, motions }, { aspect, width, height }); for (const t of times(a, 0.1)) inFrame(boxAt(a, t), `${width} ${aspect} ${size} ${motions.map((m) => m.type)} ${t}`, width, height);
  }
  const pass = one({ size: 0.6, motions: [{ type: 'travel', start: 0, end: 6, from: { x: 0, y: 0.5 }, to: { x: 1, y: 0.5 } }] });
  assert.ok(boxAt(pass, 0).x + boxAt(pass, 0).w <= 0 && boxAt(pass, 6).x >= W, 'fully out of sight at both ends');
});
test('text is readable, in frame and clear of the main actor', () => {
  for (const [width, height] of [[W, H], [720, 1280]]) for (const y of [0.1, 0.5, 0.9]) {
    const p = plan({ size: 0.4, motions: [{ type: 'hover', start: 0, end: 6, amount: 0.03 }] }, { texts: [{ content: 'Happy birthday!', x: 0.5, y, size: 0.15, color: '#aaddff' }, { content: 'Second line', x: 0.5, y, size: 0.1, color: '#ffffff', entrance: 'pop-in' }] });
    const l = compile(p, { width, height }), a = actorOf(l), tight = l.texts.map((t) => { const w = measure(t.text, t.fontSize, t.width).width; return { x: t.textX + t.width / 2 - w / 2, y: t.textY, w, h: t.height }; });
    const apart = (p, q) => p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y;
    tight.forEach((b, i) => { inFrame(b, 'text', width, height); for (const t of times(a, 0.2)) assert.ok(apart(b, boxAt(a, t)), `text ${i} at ${t}`); });
    assert.ok(apart(tight[0], tight[1])); assert.ok(l.texts[0].zIndex < a.zIndex);
    for (const t of l.texts) { assert.ok(contrast(t.textColor, tight[0].y > height * 0.7 ? '#448844' : '#aaddff') >= 2.9 || contrast(t.textColor, t.strokeColor) >= 3); assert.ok(t.fontSize >= 14); }
  }
});

test('every saved plan compiles to layers inside its duration, with missing pictures left out', async () => {
  assert.equal(saved.length, 6);
  for (const { name, plan: raw } of saved) {
    const { plan: p, notes } = validateScenePlan(raw); assert.deepEqual(notes, [], name);
    const art = await Promise.all(p.actors.map(async (a) => { const [m] = await searchArtwork(a.query, a.alternatives); const g = m && await getArtwork(m.name); return g ? { facing: g.facing, picture: { title: g.title, svg: g.svg, aspect: 1 } } : null; }));
    const l = compileScene(p, art, { width: W, height: H, id: 's', frontZ: -4, measure });
    assert.equal(l.images.filter((i) => i.id.includes('actor')).length, art.filter(Boolean).length, name);
    if (name === 'cat-park') assert.equal(art[5], null, 'the library has no bench');
    const all = [...l.images, ...l.shapes, ...l.texts]; assert.equal(new Set(all.map((x) => x.zIndex)).size, all.length); assert.equal(Math.max(...all.map((x) => x.zIndex)), -4);
    for (const x of all) assert.ok(x.startTime >= 0 && x.endTime <= p.duration && x.endTime > x.startTime && (x.keyframes ?? []).every((k) => k.keys.every((q) => Number.isFinite(q.value) && q.t >= 0 && q.t <= p.duration + 0.01)), name);
  }
});
test('one document, so one undo, and nothing already there is touched', () => {
  const old = { clips: [], texts: [{ id: 'mine' }], images: [{ id: 'photo' }], blurs: [], shapes: [], brushes: [], audio: [], effects: [], layerOrder: [], totalTime: 9 }, copy = structuredClone(old);
  const next = addSceneToDocument(old, compile(plan({}, { texts: [{ content: 'Hi' }] })));
  assert.deepEqual(old, copy); assert.equal(next.texts[0], old.texts[0]); assert.equal(next.images[0], old.images[0]);
  assert.deepEqual([next.texts.length, next.images.length, next.shapes.length, next.totalTime], [2, 2, 2, 9]);
});
test('save and load: library pictures come back without asking for a file', async () => {
  const cat = await getArtwork('cat'), layer = { ...compile(plan({ motions: [{ type: 'hover', start: 0, end: 6 }] })).images[0], svg: cat.svg };
  const json = JSON.parse(JSON.stringify([layer, { id: 'photo', sourceFileName: 'photo.jpg' }, { ...layer, id: 'bad', svg: '<svg><script>1</script></svg>' }]));
  const r = restoreProjectMedia([], json, new Map());
  assert.match(r.images[0].src, /^blob:/); assert.equal(await r.images[0].image.text(), cat.svg); assert.deepEqual(r.images[0].keyframes, layer.keyframes);
  assert.deepEqual(r.missingNames, ['photo.jpg']); assert.equal(r.images[2].src, '');
});
test('plan route: one call, at most one correction, free models only, development only', async () => {
  const env = { ...process.env }, realFetch = globalThis.fetch;
  Object.assign(process.env, { NODE_ENV: 'development', OPENROUTER_API_KEY: 'k-secret', OPENROUTER_MODELS: 'a/b:free,a/paid' });
  try {
    const { POST } = await loadTs('app/api/ai/scene-builder/plan/route.ts');
    const good = JSON.stringify(saved[0].plan);
    const run = async (replies, model = 'openrouter::a/b:free', host = 'localhost') => {
      let sent = 0;
      globalThis.fetch = async () => { const r = replies[sent++]; return typeof r === 'number' ? Response.json({ error: { message: 'limit reached' } }, { status: r }) : Response.json({ choices: [{ message: { content: r }, finish_reason: 'stop' }], usage: {} }); };
      const res = await POST(new Request(`http://${host}/api/ai/scene-builder/plan`, { method: 'POST', body: JSON.stringify({ prompt: 'x', model }) }));
      const text = await res.text(); assert.ok(!text.includes('k-secret')); return { status: res.status, sent, data: text.startsWith('{') ? JSON.parse(text) : text };
    };
    let r = await run([good]); assert.deepEqual([r.status, r.sent, r.data.apiCalls, r.data.plan.actors.length], [200, 1, 1, 6]);
    r = await run(['{"actors":[]}', good]); assert.deepEqual([r.status, r.sent, r.data.apiCalls], [200, 2, 2]);
    r = await run(['sorry', 'sorry', good]); assert.deepEqual([r.status, r.sent, r.data.apiCalls], [502, 2, 2]);
    r = await run([429, good]); assert.deepEqual([r.sent, r.data.apiCalls], [1, 1], 'a refused request is not repeated'); assert.ok(r.status >= 400);
    for (const model of ['openrouter::a/paid', 'openai::gpt', 'anthropic::x']) { r = await run([good], model); assert.deepEqual([r.status, r.sent], [400, 0], model); }
    r = await run([good], undefined, 'example.com'); assert.deepEqual([r.status, r.sent], [403, 0]);
    process.env.NODE_ENV = 'production'; r = await run([good]); assert.deepEqual([r.status, r.sent], [404, 0]);
  } finally { globalThis.fetch = realFetch; for (const k of ['NODE_ENV', 'OPENROUTER_API_KEY', 'OPENROUTER_MODELS']) env[k] === undefined ? delete process.env[k] : (process.env[k] = env[k]); }
});

// 3D drawings in real Chrome. No model calls, no database.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs BASE_URL=http://localhost:3000 ONLY=sandbox node tests/ai-three.browser.mjs
// sandbox: the real sandbox files in an empty page of the app (Three.js comes from /vendor)
// nowebgl: the same, and the editor, in a browser without WebGL
// prompt: the prompt box with a fake planner and fake writers: a 3D drawing, a change of it, undo
// Run camera and light one after the other, not side by side: both are heavy for the processor.
// library: LIB in the sandbox: same pictures, browser store, missing files, wrong names, no network
// models: every model of the library is seen, its movement moves and closes its loop; plants in the wind; water; things on branches, tables and copies
// film: light and air of the finished picture: plain backgrounds keep their colour, graphics over a video stay clear, the export has full effects, a failure gives the normal picture
// forgive: code with the usual mistakes still gives a picture, always the same one
// steps: a scene that adds to earlier values in the real editor, like camera
// proof: pictures of the three scenes of library-scenes.mjs, with and without the library (OUT_DIR=docs/library renews them)
// animal: a scene with LIB in the real editor, like camera
// camera, light, clear: a scene in the real editor: preview, trim, move, undo, save, reopen, export (needs ffmpeg)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import ts from 'typescript';
import { PROOF, WALK_LIB } from './library-scenes.mjs';
import { CAMERA, CLEAR, LIGHT, MISTAKES, STEPS } from './three-scenes.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3000';
const out = process.env.ARTIFACT_DIR || '/tmp/ai-three'; await mkdir(out, { recursive: true });
const only = process.env.ONLY?.split(',');
// Headless Chrome has no graphics card; SwiftShader is its software WebGL2.
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });

// Scenes with LIB are made for a graphics card, like the one every normal browser uses; the processor alone is too slow for them.
const withCard = async (run) => { const own = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', headless: true, ignoreDefaultArgs: ['--disable-gpu'], args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] }); try { await run(own); } finally { await own.close(); } };

const js = async (name) => ts.transpileModule(await readFile(`src/utils/ai/${name}.ts`, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/"\.\/(\w+)"/g, '"./$1.js"');
async function sandboxPage(launched = browser) {
  const page = await launched.newPage(), requests = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.route('**/__three/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    await route.fulfill(name === 'page' ? { contentType: 'text/html', body: '<!doctype html><body></body>' } : { contentType: 'text/javascript', body: await js(name.replace('.js', '')) });
  });
  await page.goto(base + '/__three/page');
  await page.evaluate(async () => {
    const m = await import('/__three/generatedCanvasSandbox.js'); window.Sandbox = m.GeneratedCanvasSandbox;
    window.read = (bmp) => { const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d'); x.drawImage(bmp, 0, 0); bmp.close(); return x.getImageData(0, 0, c.width, c.height); };
    window.png = async (bmp) => { const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); return c.toDataURL('image/png'); };
    window.diff = (a, b) => { let n = 0; for (let i = 0; i < a.data.length; i++) n += Math.abs(a.data[i] - b.data[i]) > 2; return n / a.data.length; };
    window.once = async (code, t = 0) => { const s = new Sandbox(640, 360); try { const l = await s.load(code, true); if (!l.ok) return l; const r = await s.render(t); if (r.ok) r.bmp.close(); return { ...r, bmp: undefined }; } finally { s.dispose(); } };
  });
  return { page, requests };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, ms = 30000) { let last; const end = Date.now() + ms; while (Date.now() < end) { last = await check(); if (last === true) return; await sleep(150); } assert.fail(`${what}: ${JSON.stringify(last)}`); }
const LENGTH = 3.6; // short: without a graphics card every exported frame is calculated on the processor
const FLAT = "function draw(ctx,t,w,h){ctx.fillStyle='rgb(0,120,60)';ctx.fillRect(0,0,w,h);}";
const layer = (id, code, more = {}) => ({ id, code, prompt: 'a test scene', periodSeconds: 3, x: 0, y: 0, width: 1280, height: 720, authorWidth: 640, authorHeight: 360, opacity: 1, startTime: 0, endTime: LENGTH, animation: 'none', zIndex: 1, ...more });
/** The editor with a fake account whose one project lives in `store`. */
async function editor(store, launched = browser) {
  const context = await launched.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true }), page = await context.newPage(); page.setDefaultTimeout(30000);
  page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && m.text().includes('[generated-canvas]')) page.errors.push(m.text()); });
  await page.addInitScript(() => { try { localStorage.setItem('clipflow:view', 'advanced'); sessionStorage.setItem('clipflow-guest-start-ack', '1'); } catch {} });
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { user: { id: 'u', email: 'test@example.com', displayName: 'Test' } } }));
  await page.route(/\/api\/projects(\/p1)?$/, (r) => {
    const m = r.request().method(); if (m !== 'GET') { const p = r.request().postDataJSON(); store.ratio = p.aspectRatio ?? store.ratio; store.json = p.projectJson ?? store.json; }
    const row = { id: 'p1', name: 'x', aspect_ratio: store.ratio, project_json: store.json };
    return r.fulfill({ json: r.request().url().endsWith('p1') || m === 'POST' ? { project: row } : { projects: store.json ? [{ ...row, updated_at: '2026-12-30T10:00:00Z' }] : [] } });
  });
  await page.route('**/api/ai/**', (r) => r.fulfill({ json: { models: [] } }));
  if (store.json) { await page.goto(base + '/editor?project=p1'); await page.getByTitle('Go to start', { exact: true }).waitFor(); return page; }
  await page.goto(base + '/editor'); await page.evaluate((l) => sessionStorage.setItem('clipflow:pending-generated-canvas', JSON.stringify(l)), store.first); await page.reload();
  const step = page.getByText('Choose a shape for your video');
  await until(async () => { if (!await step.isVisible()) await page.getByText('Empty project', { exact: true }).click({ timeout: 2000 }).catch(() => {}); await sleep(200); return step.isVisible(); }, 'the ratio step');
  await page.getByRole('button', { name: /^16:9/ }).click(); await page.getByRole('button', { name: 'Create Project' }).click();
  await page.getByTitle('Go to start', { exact: true }).waitFor(); return page;
}
const small = (page) => page.evaluate(() => { const c = [...document.querySelectorAll('canvas')].find((c) => c.width === 1280 && c.height === 720), s = new OffscreenCanvas(160, 90), x = s.getContext('2d'); if (!c) return null; x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, 160, 90); return [...x.getImageData(0, 0, 160, 90).data].filter((_, i) => i % 4 < 3); });
const exported = (file, t) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=160:90:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 })];
const apart = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
async function seek(page, t) { const bar = page.getByTitle('Seek', { exact: true }), b = await bar.boundingBox(); await bar.click({ position: { x: b.width * t / LENGTH, y: b.height / 2 } }); }
const row = (page) => page.locator('.video-generated-canvas');
async function pull(page, x, y, dx) { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y, { steps: 4 }); await page.mouse.move(x + dx, y, { steps: 4 }); await page.mouse.up(); }
const TIMES = [0.4, 1.4, 2.4, 3.3]; // the last one is in the second loop
async function inEditor(name, code, launched = browser) {
  const store = { first: layer('g3', code) }, page = await editor(store, launched), mine = () => store.json?.generatedCanvases?.find((g) => g.id === 'g3');
  await until(() => !!mine() || 'nothing saved', 'the new layer is saved');
  if (name === 'camera') { // the same row as for a 2D drawing: trim, move, undo
    const before = mine(); let b = await row(page).boundingBox(); await pull(page, b.x + 2, b.y + b.height / 2, b.width / 3);
    await until(() => mine().startTime > 1 || mine().startTime, 'trimmed'); const short = mine();
    b = await row(page).boundingBox(); await pull(page, b.x + b.width / 2, b.y + b.height / 2, -60); await until(() => mine().startTime < short.startTime - 0.1 || mine().startTime, 'moved');
    await page.keyboard.press('Control+z'); await until(() => Math.abs(mine().startTime - short.startTime) < 0.01 || mine().startTime, 'undo the move');
    await page.keyboard.press('Control+z'); await until(() => Math.abs(mine().startTime - before.startTime) < 0.01 || mine().startTime, 'undo the trim');
  }
  await page.context().close();
  // Reopened in a new browser context, for the see-through scene with something behind it.
  if (name === 'clear') store.json = { ...store.json, generatedCanvases: [...store.json.generatedCanvases, layer('back', FLAT, { zIndex: 9 })] };
  const again = await editor(store, launched); await row(again).first().waitFor();
  const wait = again.waitForEvent('download', { timeout: 100000 }), begun = Date.now(); await again.getByRole('button', { name: 'Export', exact: true }).click();
  const file = `${out}/${name}.mp4`; await (await wait).saveAs(file); const seconds = (Date.now() - begun) / 1000;
  await again.getByRole('button', { name: 'Close', exact: true }).click();
  // A click on the time bar is not exact to the picture, so the neighbours count too. In the fastest scene one picture step is 1.7 and
  // two are 3.4; the encoder and a click between two pictures gave 2.35 to 2.50.
  const frames = TIMES.map((t) => exported(file, t)), beside = TIMES.map((t, i) => [frames[i], exported(file, t - 1 / 30), exported(file, t + 1 / 30)]), gaps = [];
  for (const [i, t] of TIMES.entries()) {
    await seek(again, t); let gap;
    await until(async () => { const now = await small(again); if (again.errors.length) console.log(name, again.errors.splice(0)); gap = now ? Math.min(...beside[i].map((f) => apart(now, f))) : 99; return gap < 3 || gap; }, `${name}: preview and export at ${t} s`, 15000);
    gaps.push(+gap.toFixed(2)); if (i === 1) await again.screenshot({ path: `${out}/${name}-editor.png` });
  }
  const moved = apart(frames[0], frames[1]); assert.ok(moved > 2 * Math.max(...gaps), `the video moves (${moved})`);
  if (name === 'clear') for (const f of frames) assert.ok(f[0] < 12 && Math.abs(f[1] - 120) < 12 && Math.abs(f[2] - 60) < 12, `the layer behind shows through: ${f.slice(0, 3)}`);
  console.log(`${name}: preview against export (0 to 255)`, gaps, 'movement', +moved.toFixed(1), 'export', seconds.toFixed(0) + ' s');
  assert.deepEqual(again.errors, []); await again.context().close();
}

async function prompt() {
  const store = { json: { generatedCanvases: [], texts: [] }, ratio: '16:9' }, page = await editor(store), sent = [];
  const BLUER = CLEAR.replace('#ff9a1a', '#2a5cff');
  await page.route('**/api/ai/director', (r) => r.fulfill({ json: { models: [{ name: 'gemini::gemini-4-hydrogen', size: 0 }, { name: 'gemini::gemini-3.5-flash-lite', size: 0 }] } }));
  await page.route('**/api/ai/assistant', (r) => { const { layers } = r.request().postDataJSON(); return r.fulfill({ json: { plan: { steps: [layers.length ? { kind: 'change', doing: 'change', what: 'the box', text: 'Make it blue', layer: layers[0].ref } : { kind: 'draw', doing: 'add', what: 'the box', text: 'a box, the camera goes around it', dimension: '3d' }] }, apiCalls: 1 } }); });
  await page.route('**/api/ai/graphics-agent**', (r) => {
    const body = r.request().postDataJSON(), path = new URL(r.request().url()).pathname.replace('/api/ai/graphics-agent', ''); sent.push([path, body.dimension, body.mode]);
    return r.fulfill({ json: { apiCalls: 1, ...(path === '/review' ? body.mode === 'change' ? { change: { done: true, kept: true, why: 'Blue.' } } : { blind: { subject: 'a box', motion: 'turning', unclear: '' } } : { code: path ? BLUER : CLEAR, changes: ['blue'] }) } });
  });
  await page.getByRole('button', { name: 'Simple', exact: true }).click();
  const say = async (text) => { await page.getByLabel('What should happen in your video?').fill(text); await page.getByRole('button', { name: 'Create', exact: true }).click(); };
  const middle = async () => { const p = await small(page); return p && p.slice((45 * 160 + 80) * 3, (45 * 160 + 80) * 3 + 3); };
  const orange = async () => { const m = await middle(); return (m && m[0] > 100 && m[2] < 90) || m; }, blue = async () => { const m = await middle(); return (m && m[2] > 100 && m[0] < 90) || m; };
  await say('a 3D box, the camera moves around it'); await until(orange, 'the 3D drawing is shown'); await until(() => store.json.generatedCanvases?.[0]?.code === CLEAR || 'other code', 'saved');
  await page.getByText('Drew the box').waitFor(); await page.screenshot({ path: `${out}/prompt.png` });
  await until(() => sent.length === 2 || sent, 'the quiet check'); // the next request would end it
  await say('make it blue'); await until(blue, 'the change is shown'); await page.getByText('Changed the box').waitFor();
  await until(() => store.json.generatedCanvases?.[0]?.code === BLUER || 'other code', 'the change is saved'); await until(() => sent.length === 4 || sent, 'the quiet check of the change');
  await page.keyboard.press('Escape'); await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Control+z'); await until(orange, 'undo brings the old one back');
  assert.deepEqual(sent, [['', '3d', undefined], ['/review', '3d', 'blind'], ['/refine', '3d', undefined], ['/review', '3d', 'change']]); assert.deepEqual(page.errors, []); await page.context().close();
}

const sections = {
  prompt,
  camera: () => inEditor('camera', CAMERA),
  light: () => inEditor('light', LIGHT),
  clear: () => inEditor('clear', CLEAR),
  steps: () => inEditor('steps', STEPS),
  forgive: () => withCard(async (own) => {
    const { page, requests } = await sandboxPage(own);
    // Natural uses of the library, each with what must be seen: [code, answer(s) of the notes].
    const scene = (body, update = '', end = 'return{scene,camera,update(t){' + update + '}}') => `function build(THREE,w,h,LIB){const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,w/h,0.1,200);camera.position.set(0,2,9);${body};${end}}`;
    const PLACES = '[{x:-2,z:0},{x:0,z:-2},{x:2,z:0}]', light = "LIB.environment(scene,'day');";
    const uses = {
      'copies().forEach adds each': scene(light + `LIB.copies('tree_1',${PLACES}).forEach((c,i)=>{c.scale.setScalar(0.4);c.position.y=i*0.1;scene.add(c)})`),
      'copies as a list': scene(light + `const c=LIB.copies('rock_1',${PLACES});scene.add(...c);c[0].position.x=-3;const n=c.length+c.map((x)=>x).length+[...c].length;if(n!==9)throw new Error('n '+n);c.children.forEach((x)=>{x.castShadow=true})`, "c?.forEach?.(()=>{})"),
      'copies move in update': scene(light + `const c=LIB.copies('bush',${PLACES});scene.add(c)`, "c.forEach((x,i)=>{x.position.y=Math.sin(t+i);x.rotation.y=t})"),
      'copies with a number': scene(light + "LIB.copies('bush',60);LIB.copies('tree_1',12,(i)=>({position:new THREE.Vector3(i-6,0,-4),scale:0.3,rotation:[0,i,0]}));LIB.copies('bush',{count:5,radius:3})"),
      'copies never added, scene first': scene(light + `LIB.copies(scene,'rock_1',${PLACES});LIB.copies('rock_1',[[0,0,0],[1,0,1]]);LIB.copies('bush',[new THREE.Vector3(1,0,1),null,[2,1]])`),
      'copies like instances': scene(light + "const c=LIB.copies('rock_1',new Array(4).fill({x:0,z:0})),m=new THREE.Matrix4();for(let i=0;i<4;i++){m.setPosition(i-2,0,0);c.setMatrixAt(i,m)}c.instanceMatrix.needsUpdate=true;scene.add(c,c.clone())"),
      'copies of an animal': scene(light + `LIB.copies('horse',${PLACES}).forEach((a)=>{scene.add(a);a.rotation.y=1})`),
      'copies of nothing': scene(light + "scene.add(LIB.copies('bush'),LIB.copies('bush',null),LIB.copies('bush',[]),new THREE.Mesh(new THREE.BoxGeometry()))"),
      'environment without a scene': scene("LIB.environment('day');scene.add(LIB.model('tree_1'))"),
      'environment added and assigned': scene("const e=LIB.environment('sunset');scene.add(e);scene.environment=e;scene.background=e;scene.add(LIB.model('tree_1'))"),
      'environment twice, odd arguments': scene("LIB.environment({name:'day'},scene);LIB.environment(THREE,scene,'sunny morning',{fog:{near:1,far:90}});scene.add(LIB.model('rock_1'))"),
      'model with odd arguments': scene(light + "LIB.model(scene,'car_1',0.5);scene.add(LIB.model('car_2',{position:[2,0,0],rotation:{x:0,y:1,z:0},scale:0.5,color:null}).scene,LIB.model({name:'tree_1',height:3}).clone())"),
      'model animated in other ways': scene(light + "const a=LIB.model('horse'),b=a.clone();b.position.x=3;scene.add(a,b);a.play('walk')", "b.animate(t,'walk');b.animate('gallop');a.update(0.016);a.roll(undefined)"),
      'materials': scene(light + "const g=new THREE.BoxGeometry();scene.add(new THREE.Mesh(g,LIB.material('wood',0xff0000)),new THREE.Mesh(g,LIB.material('rock','#00ff00')),new THREE.Mesh(g,LIB.material('#ff00ff')),new THREE.Mesh(g,LIB.material({name:'bark',emissive:'#331100',side:THREE.DoubleSide,roughness:'0.4',color:new THREE.Color('red')})))"),
      'other names': scene("LIB.env(scene,'night');scene.add(LIB.tree_1({height:3}),LIB.get('rock_1'),LIB.scatter('bush',5),LIB.Model('car_1'),LIB.particles(5),LIB.copies('grass',60))"),
      'taken apart': "function build(THREE,w,h,LIB){const {model,environment:sky}=LIB,scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,w/h,0.1,99);camera.position.set(0,2,9);sky(scene,'day');scene.add(model('tree_1'));return{scene,camera,update(){}}}",
      'returns too little': "function build(THREE,w,h,LIB){const scene=new THREE.Scene();LIB.environment(scene);scene.add(LIB.model('tree_1'))}",
      'returns a group': "function build(THREE,w,h){const g=new THREE.Group();g.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshNormalMaterial()));return{scene:g,animate(t){g.rotation.y=t}}}",
      'build waits': "async function build(THREE,w,h,LIB){const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,w/h,0.1,99);camera.position.set(0,2,9);await LIB.environment(scene,'day');scene.add(await LIB.model('tree_1'));return{scene,camera,update(){}}}",
    };
    await page.evaluate(() => { window.look = async (code, t = 1) => { const s = new Sandbox(480, 270); try { const l = await s.load(code, true); if (!l.ok) return l; const shot = async (t) => { const r = await s.render(t); if (!r.ok) throw new Error(r.error); return r.bmp; }; const a = await shot(t), url = await png(a), d = read(a), seen = new Set(); for (let i = 0; i < d.data.length; i += 404) seen.add(d.data[i] >> 4 << 8 | d.data[i + 1] >> 4 << 4 | d.data[i + 2] >> 4); await shot(2.4); const again = diff(d, read(await shot(t))); const o = new Sandbox(480, 270); await o.load(code, true); await o.render(2); const r = await o.render(t), other = diff(d, read(r.bmp)); o.dispose(); return { ok: true, notes: l.notes, stepped: l.stepped, colours: seen.size, again, other, url }; } catch (e) { return { ok: false, error: String(e) }; } finally { s.dispose(); } }; });
    const all = [...Object.entries(uses).map(([k, c]) => [k, c, false]), ...Object.entries(MISTAKES).map(([k, c]) => [k, c, true])], bad = [];
    for (let i = 0; i < all.length; i += 3) await Promise.all(all.slice(i, i + 3).map(async ([name, code, wrong]) => {
      const r = await page.evaluate((c) => look(c), code); if (r.url) await writeFile(`${out}/${name.replace(/\W+/g, '-')}.png`, Buffer.from(r.url.split(',')[1], 'base64'));
      console.log(r.ok ? 'ok' : 'NO', name, JSON.stringify({ ...r, url: undefined }));
      const expected = /^(other names|returns)/.test(name) || wrong;
      if (!r.ok || r.again || r.other || r.colours < 2 || !!r.notes !== !!expected && !(r.stepped && !r.notes)) bad.push(name);
    }));
    assert.deepEqual(bad, []); assert.equal(requests.filter((u) => u.includes('/vendor/acorn')).length, 1, 'the parser is fetched once, and only for code with an error');
    await page.close();
  }),
  animal: () => withCard((own) => inEditor('animal', WALK_LIB, own)),
  // The pictures of docs/library: left with the library, right the same scene without it.
  proof: () => withCard(async (own) => {
    const { page } = await sandboxPage(own), to = process.env.OUT_DIR || out;
    for (const [name, [withIt, without, t]] of Object.entries(PROOF)) {
      const r = await page.evaluate(async ([codes, t]) => { const c = document.createElement('canvas'); c.width = 1920; c.height = 540; const x = c.getContext('2d'); for (const [i, code] of codes.entries()) { const s = new Sandbox(640, 360), l = await s.load(code); if (!l.ok) return l; const f = await s.render(t, 960, 540); if (!f.ok) return f; x.drawImage(f.bmp, i * 960, 0); s.dispose(); } return { ok: true, url: c.toDataURL('image/jpeg', 0.86) }; }, [[withIt, without], t]);
      assert.equal(r.ok, true, r.error); await writeFile(`${to}/${name}.jpg`, Buffer.from(r.url.split(',')[1], 'base64'));
    }
    await page.close();
  }),
  models: () => withCard(async (own) => {
    const windy = /^(tree_|bush|fern|grass_tuft|flowers|palm|foliage)/, { page } = await sandboxPage(own), bad = [], list = await page.evaluate(async () => Object.entries((await import('/__three/libraryList.js')).LIBRARY_FILES).filter(([, f]) => f.kind === 'model').map(([n, f]) => [n, f.size, Object.keys(f.moves ?? {})]));
    // Pictures at some times, from two sandboxes: how much of the picture is not the plain background, and how much it changes.
    await page.evaluate(() => { window.film = async (code, times) => { const s = new Sandbox(640, 360), l = await s.load(code); if (!l.ok) { s.dispose(); return { error: l.error }; } const all = []; for (const t of times) { const r = await s.render(t, 320, 180); if (!r.ok) { s.dispose(); return { error: r.error }; } all.push(read(r.bmp)); } s.dispose(); const d = all[0].data, pink = (a) => { let n = 0; for (let i = 0; i < a.data.length; i += 4) if (a.data[i] > 200 && a.data[i + 1] < 90 && a.data[i + 2] > 200) n++; return n; }; let on = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 24) on++; return { on: on / (d.length / 4), diffs: all.map((a) => diff(all[0], a)), pink: pink(all[0]), notes: l.notes }; }; });
    const scene = (body, update, from, to) => `// cycle: 3\nfunction build(THREE,w,h,LIB){const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,w/h,0.05,800);${body};camera.position.set(${from});camera.lookAt(${to});return{scene,camera,update(t){${update}}}}`, studio = "LIB.environment(scene,'studio',{shadows:false});scene.background=new THREE.Color('#00c0ff')";
    for (let i = 0; i < list.length; i += 4) await Promise.all(list.slice(i, i + 4).map(async ([n, [w, h, l], moves]) => { const far = Math.hypot(w, h, l) * 1.7, y = n === 'foliage' ? 0 : h / 2;
      for (const move of moves.length ? moves : ['']) { const r = await page.evaluate(([c, t]) => film(c, t), [scene(`${studio};const m=LIB.model('${n}');scene.add(m)`, move ? `m.animate('${move}',t)` : '', [far * 0.6, y + far * 0.25, far * 0.75], [0, y, 0]), [0.4, 1.13, 3.4]]);
        // Something of a good size in its own colours; its movement moves, and after 3 seconds it is where it began. Without a movement it stands still, only leaves and grass move in the wind.
        if (r.error || r.notes || !(r.on > 0.012) || (move ? !(r.diffs[1] > 0.0004) : windy.test(n) ? !(r.diffs[1] > 0.0001) : r.diffs[1] !== 0) || r.diffs[2] > 0.0015) bad.push([n, move, r]); } }));
    assert.deepEqual(bad, []);
    const ball = "const ball=new THREE.Mesh(new THREE.SphereGeometry(0.3,24,16),new THREE.MeshBasicMaterial({color:'#ff00ff'}))", see = async (name, body, from, to, want) => { const r = await page.evaluate(([c, t]) => film(c, t), [scene(`${studio};${ball};${body}`, '', from, to), [0]]); console.log('models', name, JSON.stringify(r)); if (r.error || r.notes || !want(r.pink)) bad.push([name, r]); };
    for (const t of ['tree_1', 'tree_2', 'tree_3']) for (const how of ['hang', 'sit']) await see(`${how} ${t}`, `const t=LIB.model('${t}');scene.add(t);t.${how}(ball,0)`, [0, 4, 17], [0, 4.5, 0], (n) => n > 12);
    await see('on a table', "const t=LIB.model('table');scene.add(t);t.sit(ball)", [0, 1.6, 4], [0, 0.7, 0], (n) => n > 300);
    // Solid bodies with a picture of leaves get real leaves; flat things, heaps on the ground and other surfaces stay as they are.
    const leaves = async (name, want, make) => { const r = await page.evaluate((c) => once(c, 1), scene(`${studio};const put=(g,m,y,o)=>{const k=o||new THREE.Mesh(g,m);k.position.y=y;scene.add(k);return k};${make}`, `if(t>0.9){let n=0;scene.traverse((o)=>{if(o.name==='foliage copies')n++});if(n!==${want})throw new Error('bunches: '+n)}`, [0, 3, 12], [0, 2, 0])); console.log('models leaves', name, r.ok, r.error ?? ''); if (!r.ok || r.notes) bad.push([name, r]); };
    await leaves('bodies', 4, "const m=LIB.material('leafy');put(new THREE.SphereGeometry(1),m,3);put(new THREE.BoxGeometry(3,1,0.6),LIB.material('hedge').clone(),0.5);put(new THREE.IcosahedronGeometry(1,2),LIB.material('leaves'),4);const i=new THREE.InstancedMesh(new THREE.ConeGeometry(1,2),m,3);for(let k=0;k<3;k++)i.setMatrixAt(k,new THREE.Matrix4().setPosition(k*2-2,0,0));put(0,0,2,i)");
    await leaves('others', 0, "const f=put(new THREE.PlaneGeometry(50,50),LIB.material('leafy'),0);f.rotation.x=-1.57;put(new THREE.SphereGeometry(1),LIB.material('leaves'),0);put(new THREE.SphereGeometry(1),LIB.material('grass'),3);put(new THREE.SphereGeometry(1),LIB.material('rock'),3)");
    // As a writer may do it: the thing first, a place from the list, a bigger tree, one of many copies, nothing at all.
    await see('other ways', "const t=LIB.model('tree_1',{height:12});scene.add(t);t.hang(t.branches[0],ball);t.sit();t.hang(null,2);const many=LIB.copies('tree_1',[{x:-9,z:0,size:0.8},{x:9,z:0}]);scene.add(many);const two=ball.clone();many[0].hang(two,0);LIB.model('bush').sit(new THREE.Group())", [0, 5, 26], [0, 5, 0], (n) => n > 12);
    const sea = await page.evaluate(([c, t]) => film(c, t), [scene("LIB.environment(scene,'day');const s=new THREE.Mesh(new THREE.PlaneGeometry(600,600),LIB.material('water'));s.rotation.x=-Math.PI/2;scene.add(s);scene.add(new THREE.Mesh(new THREE.BoxGeometry(),LIB.water({color:'#224433',opacity:0.6}).clone()))", '', [0, 2, 9], [0, 0, 0]), [0, 1, 3]]);
    console.log('models water', JSON.stringify(sea)); assert.ok(sea.diffs[1] > 0.01, 'the waves move'); assert.ok(sea.diffs[2] < 0.001, 'the loop closes'); assert.deepEqual(bad, []); await page.close();
  }),
  film: () => withCard(async (own) => {
    const { page } = await sandboxPage(own), scene = (light) => `// cycle: 3\nfunction build(THREE,w,h,LIB){const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(40,w/h,0.1,300);${light};const c=LIB.model('car_1');scene.add(c);const g=new THREE.Mesh(new THREE.CylinderGeometry(4,4,0.1,48),new THREE.MeshStandardMaterial({color:'#888888'}));g.position.y=-0.05;g.receiveShadow=true;scene.add(g);camera.position.set(4,2.5,8);camera.lookAt(0,0.8,0);return{scene,camera,update(t){c.rotation.y=Math.sin(t/3*Math.PI*2)*0.4}}}`;
    await page.evaluate(() => { window.look = async (code, what = ['play', 'still', 'export']) => { const s = new Sandbox(640, 360), l = await s.load(code); if (!l.ok) { s.dispose(); return l; } const out = { ok: true, notes: l.notes, px: {}, ms: {} }, all = {}; for (const q of what) { const a = performance.now(), r = await s.render(0.5, 640, 360, q); if (!r.ok) { s.dispose(); return r; } all[q] = read(r.bmp); out.ms[q] = Math.round(performance.now() - a); const at = (x, y) => [...all[q].data.slice((y * 640 + x) * 4, (y * 640 + x) * 4 + 4)]; out.px[q] = [at(320, 20), at(330, 205)]; } const far = (a, b) => { let n = 0; for (let i = 0; i < a.data.length; i++) n += Math.abs(a.data[i] - b.data[i]); return n / a.data.length; }; if (all.still && all.export) { out.far = far(all.still, all.export); out.playFar = far(all.still, all.play); const r = await s.render(0.5, 640, 360, 'export'); out.again = diff(all.export, read(r.bmp)); } s.dispose(); return out; }; });
    const close = (a, b, by = 4) => a.every((v, i) => Math.abs(v - b[i]) <= by);
    for (const [hex, rgb] of [['#ffffff', [255, 255, 255, 255]], ['#a79c8e', [167, 156, 142, 255]], ['#101820', [16, 24, 32, 255]]]) { const r = await page.evaluate((c) => look(c), scene(`LIB.environment(scene,'studio');scene.background=new THREE.Color('${hex}')`)); console.log('film', hex, JSON.stringify(r)); assert.equal(r.ok, true, r.error); for (const q of ['play', 'still', 'export']) assert.ok(close(r.px[q][0], rgb, 6), hex + ' ' + q); assert.ok(r.far < 4 && r.playFar < 4, 'playing, resting and export look alike'); assert.equal(r.again, 0, 'the same moment gives the same picture'); }
    const clear = await page.evaluate((c) => look(c), scene("LIB.environment(scene,'day',{background:false})")); console.log('film clear', JSON.stringify(clear)); for (const q of ['play', 'still', 'export']) { assert.deepEqual(clear.px[q][0], [0, 0, 0, 0], 'nothing is laid over a video'); assert.equal(clear.px[q][1][3], 255); }
    const day = await page.evaluate((c) => look(c, ['still']), scene("LIB.environment(scene,'day')")); assert.equal(day.ok, true);
    // The step fails while it starts, or later: the normal picture comes, without an error.
    for (const how of ['throw new Error("no")', 'return { ready: () => 1, render() { throw new Error("no"); }, free() {} }', 'return { ready: () => 1000, free() {} }']) { const p = await own.newPage(); await p.route('**/__three/*', async (route) => { const name = new URL(route.request().url()).pathname.split('/').pop(); await route.fulfill(name === 'page' ? { contentType: 'text/html', body: '<!doctype html><body></body>' } : { contentType: 'text/javascript', body: name === 'filmWorker.js' ? `export const FILM_WORKER = ${JSON.stringify(how)};` : await js(name.replace('.js', '')) }); });
      await p.goto(base + '/__three/page'); const r = await p.evaluate(async (code) => { const m = await import('/__three/generatedCanvasSandbox.js'), s = new m.GeneratedCanvasSandbox(640, 360), l = await s.load(code); if (!l.ok) return l; const f = await s.render(0.5, 640, 360, 'export'); if (!f.ok) return f; const c = new OffscreenCanvas(640, 360), x = c.getContext('2d'); x.drawImage(f.bmp, 0, 0); return { ok: true, notes: l.notes, px: [...x.getImageData(320, 205, 1, 1).data] }; }, scene("LIB.environment(scene,'day')")); assert.equal(r.ok, true, r.error); assert.equal(r.notes, undefined); assert.equal(r.px[3], 255); await p.close(); }
    await page.close();
  }),
  library: () => withCard(async (own) => {
    const { page, requests } = await sandboxPage(own), files = () => requests.filter((u) => u.includes('/library/')).map((u) => u.split('/').pop().split('.')[0]).sort();
    assert.equal((await page.evaluate((code) => once(code), CLEAR)).ok, true); assert.deepEqual(files(), [], 'a drawing without LIB loads no library file'); assert.equal(requests.some((u) => /libraryList|libraryWorker/.test(u)), false);
    // Jumping in time, another sandbox, and the end of a loop.
    for (const [name, [code]] of Object.entries(PROOF)) {
      const r = await page.evaluate(async (code) => { const s = new Sandbox(640, 360), l = await s.load(code); if (!l.ok) return l; const at = async (s, t) => { const r = await s.render(t); if (!r.ok) throw new Error(r.error); return read(r.bmp); };
        const a = await at(s, 0.5), b = await at(s, 2.2), again = await at(s, 0.5), zero = await at(s, 0), end = await at(s, 3); s.dispose(); const o = new Sandbox(640, 360); await o.load(code); const same = diff(a, await at(o, 0.5)); o.dispose(); return { ok: true, moved: diff(a, b), again: diff(a, again), same, loop: diff(zero, end) }; }, code);
      assert.equal(r.ok, true, r.error); console.log('library', name, r); assert.ok(r.moved > (name === 'tree' ? 0.001 : 0.02)); // only a nest and an animal move there
      assert.equal(r.again, 0); assert.equal(r.same, 0); if (name !== 'animal') assert.ok(r.loop < 0.02, 'the loop closes'); // the animal walks once
    }
    const first = files(); assert.equal(new Set(first).size, first.length, 'every file is fetched once'); assert.ok(first.includes('horse') && !first.includes('fish') && !first.includes('night'), 'only what the scenes use');
    // After a reload of the page everything comes from the browser's store.
    await page.reload(); await page.evaluate(async () => { const m = await import('/__three/generatedCanvasSandbox.js'); window.Sandbox = m.GeneratedCanvasSandbox; window.read = (bmp) => { const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d'); x.drawImage(bmp, 0, 0); return x.getImageData(0, 0, c.width, c.height); }; window.run = async (code, t = 1) => { const s = new Sandbox(640, 360), l = await s.load(code, true); if (!l.ok) { s.dispose(); return l; } const r = await s.render(t); s.dispose(); if (!r.ok) return r; const d = read(r.bmp).data, seen = new Set(); let sum = 0; for (let i = 0; i < d.length; i += 404) { seen.add(d[i] >> 4 << 8 | d[i + 1] >> 4 << 4 | d[i + 2] >> 4); sum += d[i + 1]; } return { ok: true, colours: seen.size, bright: sum / (d.length / 404) }; }; });
    const known = await page.evaluate((code) => run(code), WALK_LIB); assert.equal(known.ok, true); assert.deepEqual(files(), first, 'nothing is fetched again');
    // A short network problem, then files that are really gone: the picture is simpler, the video is not broken.
    await page.evaluate(() => caches.delete('clipflow-library-v1')); await page.reload(); await page.evaluate(async () => { const m = await import('/__three/generatedCanvasSandbox.js'); window.Sandbox = m.GeneratedCanvasSandbox; window.once = async (code, t = 0) => { const s = new Sandbox(640, 360), l = await s.load(code, true); if (!l.ok) { s.dispose(); return l; } const r = await s.render(t); s.dispose(); return { ok: r.ok, error: r.error }; }; });
    let tries = 0; await page.route('**/library/horse*', (r) => (tries++ ? r.continue() : r.abort())); await page.route('**/library/{tree,grass,day,rock}*', (r) => r.fulfill({ status: 404, body: '' })); await page.route('**/library/bush*', (r) => r.fulfill({ body: 'broken' }));
    { const r = await page.evaluate((code) => once(code, 2), WALK_LIB); assert.equal(r.ok, true, r.error); } assert.equal(tries, 2, 'asked once more');
    for (const code of [PROOF.jungle[0], PROOF.product[0]]) assert.equal((await page.evaluate((code) => once(code), code)).ok, true);
    const scene = (body, update = '') => `function build(THREE,w,h,LIB){const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,w/h,0.1,100);camera.position.set(0,1.5,6);${body};return{scene,camera,update(t){${update}}}}`;
    const odd = await page.evaluate(async (cases) => Object.fromEntries(await Promise.all(Object.entries(cases).map(async ([k, c]) => [k, await once(c, 1)]))), {
      wrong: scene("LIB.environment(scene,'mars');const m=LIB.model('spaceship');scene.add(m);scene.add(new THREE.Mesh(new THREE.BoxGeometry(),LIB.material('cheese')))", "m.animate('fly',t);m.roll(t)"),
      short: scene("LIB.environment(scene);const m=LIB.model('person',{height:2});scene.add(m,LIB.copies('car',[[1,2],[3,-4]]),LIB.copies('person',[{x:2,z:0}]))", "m.animate('run',t,3)"),
      clone: scene("scene.add(new THREE.Mesh(new THREE.BoxGeometry(),LIB.material('wood').clone()))"),
      three: scene("LIB.environment(scene,'night');for(let i=1;i<3;i++)scene.add(LIB.model(`car_${i}`))"),
      network: scene("LIB.environment(scene,'day');fetch('/library/x')"), store: scene("LIB.environment(scene,'day');caches.open('x')"),
    });
    for (const k of ['wrong', 'short', 'clone', 'three']) assert.equal(odd[k].ok, true, k + ': ' + odd[k].error); assert.match(odd.network.error, /fetch is not/); assert.match(odd.store.error, /undefined/);
    await page.close();
  }),
  async sandbox() {
    const { page, requests } = await sandboxPage();
    // 2D first: it must not even ask for Three.js.
    const flat = await page.evaluate(async () => { const s = new Sandbox(640, 360); await s.load("function draw(ctx,t,w,h){ctx.fillStyle='rgb(255,0,0)';ctx.fillRect(0,0,w/2,h);}"); const d = read((await s.render(0)).bmp).data; s.dispose(); return [...d.slice(0, 4), ...d.slice(-4)]; });
    assert.deepEqual(flat, [255, 0, 0, 255, 0, 0, 0, 0]);
    assert.equal(requests.some((u) => u.includes('/vendor/') || u.includes('threeSandbox')), false, 'a 2D drawing loads nothing of 3D');
    for (const [name, code] of Object.entries({ camera: CAMERA, light: LIGHT, clear: CLEAR })) {
      const r = await page.evaluate(async (code) => {
        const s = new Sandbox(640, 360), l = await s.load(code); if (!l.ok) return l;
        const at = async (t, w, h) => { const r = await s.render(t, w, h); if (!r.ok) throw new Error(r.error); return r.bmp; };
        const start = performance.now(), a = read(await at(0.5)), ms = performance.now() - start, b = read(await at(2.2)), again = read(await at(0.5)), end = read(await at(3)), zero = read(await at(0));
        const big = await at(0.5, 1280, 720), size = [big.width, big.height];
        const other = new Sandbox(640, 360); await other.load(code); const fresh = await other.render(0.5); const same = diff(a, read(fresh.bmp)); other.dispose();
        const pictures = [await png(big), await png(await at(2.2))]; s.dispose();
        return { ok: true, ms, moved: diff(a, b), again: diff(a, again), loop: diff(zero, end), same, size, corner: a.data[3], middle: a.data[(180 * 640 + 320) * 4 + 3], pictures };
      }, code);
      assert.equal(r.ok, true, r.error);
      for (const [i, p] of r.pictures.entries()) await writeFile(`${out}/${name}-${i}.png`, Buffer.from(p.split(',')[1], 'base64'));
      console.log(name, { ...r, pictures: undefined });
      assert.ok(r.moved > 0.02, 'the picture changes over time');
      assert.equal(r.again, 0, 'the same t gives the same picture'); assert.equal(r.same, 0, 'also in another sandbox');
      assert.ok(r.loop < 0.002, 'the loop closes'); assert.deepEqual(r.size, [1280, 720]);
      assert.equal(r.corner, name === 'clear' ? 0 : 255); assert.equal(r.middle, 255);
    }
    assert.equal(requests.filter((u) => u.includes('/vendor/three-sandbox')).length, 1, 'Three.js is fetched once');

    const scene = (body, update = '') => `function build(THREE,w,h){const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,w/h,0.1,100);camera.position.z=5;${body};return{scene,camera,update(t){${update}}}}`;
    const box = 'const m=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());scene.add(m)';
    const errors = await page.evaluate(async (cases) => Object.fromEntries(await Promise.all(Object.entries(cases).map(async ([k, code]) => [k, await once(code)]))), {
      triangles: scene('scene.add(new THREE.InstancedMesh(new THREE.SphereGeometry(1,64,64),new THREE.MeshBasicMaterial(),100))'),
      lights: scene('for(let i=0;i<9;i++)scene.add(new THREE.PointLight())'),
      texture: scene('const c=new OffscreenCanvas(4000,10)'),
      adds: scene(box, 'm.rotation.y+=0.02'),
      shader: scene('scene.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.ShaderMaterial({fragmentShader:"void main(){ nonsense }"})))'),
      nothing: 'function build(THREE,w,h){return{}}',
      network: scene('fetch("/api/x")'), page: scene('document.title'),
      renderer: scene('new THREE.WebGLRenderer()'),
      random: scene(box, 'm.position.x=Math.random()'),
    });
    const expected = { triangles: /Too many triangles.*300000/, texture: /at most 2048 px/, shader: /shader does not compile/, nothing: /must return/, network: /fetch is not/, page: /undefined/, renderer: /not a constructor/ };
    for (const [k, pattern] of Object.entries(expected)) { assert.equal(errors[k].ok, false, k); assert.match(errors[k].error, pattern, k); assert.ok(!errors[k].unavailable, k + ' is a fault of the code'); }
    for (const k of ['lights', 'adds']) assert.equal(errors[k].ok, true, k + ': ' + errors[k].error); // eight lights are kept; added values are played in steps
    assert.equal(errors.random.ok, true, 'random numbers repeat: ' + errors.random.error);

    // Another kind in the same sandbox, both ways.
    const swap = await page.evaluate(async ([three]) => {
      const s = new Sandbox(640, 360), two = "function draw(ctx,t,w,h){ctx.fillStyle='rgb(0,0,255)';ctx.fillRect(0,0,w,h);}", seen = [];
      for (const code of [two, three, two, three, three]) { const l = await s.load(code), r = l.ok ? await s.render(0) : l; seen.push(r.ok ? read(r.bmp).data[3] : r.error); }
      s.dispose(); await new Promise((r) => setTimeout(r, 400)); return { seen, frames: document.querySelectorAll('iframe').length };
    }, [CLEAR]);
    assert.deepEqual(swap, { seen: [255, 0, 255, 0, 0], frames: 0 });

    // A frame that never ends is stopped; the page stays alive and the next times still work.
    const stuck = await page.evaluate(async (code) => { const s = new Sandbox(640, 360); await s.load(code, true); const bad = await s.render(2.9), good = await s.render(1); s.dispose(); return { bad: bad.ok, error: bad.error, good: good.ok, why: good.error }; }, scene(box, 'if(t>2.8)for(;;);'));
    assert.equal(stuck.bad, false); assert.equal(stuck.good, false); assert.match(stuck.why, /too heavy/); // two stops in a row: off until loaded again
    // Many layers side by side.
    const many = await page.evaluate(async (code) => { const all = Array.from({ length: 6 }, () => new Sandbox(640, 360)); const loaded = await Promise.all(all.map((s) => s.load(code))); const frames = await Promise.all(all.map((s) => s.render(1))); all.forEach((s) => s.dispose()); return [...loaded, ...frames].filter((r) => !r.ok).map((r) => r.error); }, CLEAR);
    assert.deepEqual(many, []);
    await page.close();
  },
  async nowebgl() {
    const plain = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-software-rasterizer', '--disable-webgl2'], ignoreDefaultArgs: ['--enable-unsafe-swiftshader'] });
    try {
      const { page } = await sandboxPage(plain), r = await page.evaluate((code) => once(code), CLEAR);
      assert.equal(r.ok, false); assert.equal(r.unavailable, true); assert.match(r.error, /WebGL2 is missing/);
      // The editor says it once, stays usable, and does not export a video with a hole in it.
      const store = { first: layer('g3', CLEAR) }, own = await editor(store, plain);
      await own.getByText(/WebGL2 is missing/).first().waitFor(); assert.equal(await own.getByText(/WebGL2 is missing/).count(), 1); await own.screenshot({ path: `${out}/no-webgl.png` });
      await own.getByRole('button', { name: 'Export', exact: true }).click(); await until(async () => await own.getByText(/WebGL2 is missing/).count() > 1, 'the export says why it stopped'); await own.screenshot({ path: `${out}/no-webgl-export.png` });
      assert.equal(await row(own).count(), 1); assert.deepEqual(own.errors.filter((e) => !/WebGL2/.test(e)), []);
    } finally { await plain.close(); }
  },
};
try {
  for (const [name, run] of Object.entries(sections)) if (!only || only.includes(name)) await run().then(() => console.log('ok', name), async (e) => {
    process.exitCode = 1; console.log('FAILED', name, e.message, e.stack.match(/ai-three.browser.mjs:\d+/g)?.join(' '));
    for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: `${out}/failed-${name}-${i}.png` }).catch(() => {});
  });
} finally { await browser.close(); }

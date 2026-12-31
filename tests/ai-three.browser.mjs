// 3D drawings in real Chrome. No model calls, no database.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs BASE_URL=http://localhost:3000 ONLY=sandbox node tests/ai-three.browser.mjs
// sandbox: the real sandbox files in an empty page of the app (Three.js comes from /vendor)
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import ts from 'typescript';
import { CAMERA, CLEAR, LIGHT } from './three-scenes.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3000';
const out = process.env.ARTIFACT_DIR || '/tmp/ai-three'; await mkdir(out, { recursive: true });
const only = process.env.ONLY?.split(',');
// Headless Chrome has no graphics card; SwiftShader is its software WebGL2.
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });

const js = async (name) => ts.transpileModule(await readFile(`src/utils/ai/${name}.ts`, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replaceAll('"./threeSandbox"', '"./threeSandbox.js"');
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

const sections = {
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
    const expected = { triangles: /Too many triangles.*300000/, lights: /Too many lights: 9/, texture: /at most 2048 px/, adds: /same t gave another picture/, shader: /shader does not compile/, nothing: /must return/, network: /fetch is not/, page: /undefined/, renderer: /not a constructor/ };
    for (const [k, pattern] of Object.entries(expected)) { assert.equal(errors[k].ok, false, k); assert.match(errors[k].error, pattern, k); assert.ok(!errors[k].unavailable, k + ' is a fault of the code'); }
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
    assert.equal(stuck.bad, false); assert.equal(stuck.good, false); assert.match(stuck.why, /WebGL2/); // two stops in a row: off until loaded again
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
    } finally { await plain.close(); }
  },
};
try { for (const [name, run] of Object.entries(sections)) if (!only || only.includes(name)) { await run(); console.log('ok', name); } } finally { await browser.close(); }

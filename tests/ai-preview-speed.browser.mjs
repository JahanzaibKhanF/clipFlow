// How fast drawings play in the editor's preview, on this computer's real graphics card. No model calls, no database, about a minute.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs BASE_URL=http://localhost:3000 node tests/ai-preview-speed.browser.mjs
// ONLY=sandbox (where the time of one frame goes), play (pictures per second in Simple view), library (the same for the scenes with LIB). MIN_FPS=24 makes slow 3D a failure.
// Close other heavy programs first, and do not run another browser test next to it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { CAMERA, FOREST } from './three-scenes.mjs';
import { REALISM } from './library-scenes.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3000', only = process.env.ONLY?.split(',');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true, ignoreDefaultArgs: ['--disable-gpu'], args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
const FLAT = "function draw(ctx,t,w,h){const g=ctx.createLinearGradient(0,0,0,h);g.addColorStop(0,'#8ecbff');g.addColorStop(1,'#dff3ff');ctx.fillStyle=g;ctx.fillRect(0,0,w,h);for(let i=0;i<120;i++){ctx.fillStyle='hsl('+i*3+',70%,55%)';fillEllipse(ctx,(i*53+t/3*w)%w,h/2+Math.sin(t*Math.PI*2/3+i)*h*.4,14,9,i+t);}}";
const median = (l) => [...l].sort((a, b) => a - b)[l.length >> 1], round = (n) => +n.toFixed(1);

async function sandbox() {
  const js = async (name) => ts.transpileModule(await readFile(`src/utils/ai/${name}.ts`, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/"\.\/(\w+)"/g, '"./$1.js"');
  const page = await browser.newPage();
  await page.route('**/__three/*', async (route) => { const name = new URL(route.request().url()).pathname.split('/').pop(); await route.fulfill(name === 'page' ? { contentType: 'text/html', body: '<!doctype html><body></body>' } : { contentType: 'text/javascript', body: await js(name.replace('.js', '')) }); });
  await page.goto(base + '/__three/page');
  console.log('graphics:', await page.evaluate(() => { const g = new OffscreenCanvas(9, 9).getContext('webgl2'), e = g?.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'none'; }));
  for (const [name, code] of Object.entries({ forest: FOREST, flat: FLAT })) console.log(name, 'ms per frame by size:', await page.evaluate(async (code) => {
    const { GeneratedCanvasSandbox } = await import('/__three/generatedCanvasSandbox.js'), s = new GeneratedCanvasSandbox(640, 360), l = await s.load(code); if (!l.ok) return l.error;
    // Real throughput: the next frame is asked for as soon as the last one came, and the graphics card has to finish all of them (one read at the end).
    const c = document.createElement('canvas'); c.width = 64; c.height = 36; const x = c.getContext('2d'), out = {};
    for (const [w, h] of [[1920, 1080], [1280, 720], [960, 540], [640, 360], [480, 270]]) {
      const run = async (n) => { for (let i = 0; i < n; i++) { const r = await s.render(i / 15 % 3, w, h); if (!r.ok) throw new Error(r.error); x.drawImage(r.bmp, 0, 0, 64, 36); r.bmp.close(); } x.getImageData(0, 0, 1, 1); };
      await run(3); const a = performance.now(); await run(40); out[w + 'x' + h] = +((performance.now() - a) / 40).toFixed(1);
    }
    s.dispose(); return out;
  }, code));
  await page.close();
}

async function play(scenes = [['forest', FOREST, true], ['camera', CAMERA, true], ['flat', FLAT]]) {
  const size = { width: 1366, height: 600 };
  for (const [name, code, slow] of scenes) {
    const context = await browser.newContext({ viewport: size }), page = await context.newPage(); page.setDefaultTimeout(30000);
    const json = { texts: [], generatedCanvases: [{ id: 'g', code, prompt: 'test', periodSeconds: 3, x: 0, y: 0, width: 1280, height: 720, authorWidth: 640, authorHeight: 360, opacity: 1, startTime: 0, endTime: 9, zIndex: 1 }], totalTime: 9 }, row = { id: 'p1', name: 'x', aspect_ratio: '16:9', project_json: json };
    await page.addInitScript(() => {
      localStorage.setItem('clipflow:view', 'simple'); window.seen = []; window.paints = 0; let last = null; const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...rest) { if (image instanceof ImageBitmap && this.canvas.isConnected) { window.paints++; if (image !== last) { last = image; window.seen.push([performance.now(), image.width]); } } return draw.call(this, image, ...rest); };
    });
    await page.route('**/api/**', (r) => r.fulfill({ json: {} }));
    await page.route('**/api/auth/me', (r) => r.fulfill({ json: { user: { id: 'u', email: 'test@example.com', displayName: 'Test' } } }));
    await page.route(/\/api\/projects(\/p1)?$/, (r) => r.fulfill({ json: r.request().url().endsWith('p1') ? { project: row } : { projects: [] } }));
    await page.goto(base + '/editor?project=p1'); await page.waitForFunction(() => window.seen.length > 0); await page.waitForTimeout(1000);
    const box = await page.locator('canvas').first().boundingBox(), cdp = await context.newCDPSession(page); await cdp.send('Performance.enable');
    const busy = async () => { const { metrics } = await cdp.send('Performance.getMetrics'); return metrics.find((m) => m.name === 'TaskDuration').value; };
    const count = async (ms) => { const from = await page.evaluate(() => performance.now()), b = await busy(); await page.waitForTimeout(ms); return [await page.evaluate((from) => { const l = window.seen.filter(([t]) => t >= from), gaps = l.slice(1).map(([t], i) => t - l[i][0]); return { n: l.length, widths: [...new Set(l.map((x) => x[1]))], worst: Math.max(0, ...gaps) }; }, from), (await busy() - b) * 100000 / ms]; };
    await page.getByRole('button', { name: 'Play', exact: true }).click(); const first = await count(2800), second = await count(2800);
    await page.getByRole('button', { name: 'Pause', exact: true }).click(); await page.waitForTimeout(1200); const paused = await page.evaluate(() => window.seen.at(-1)[1]), still = await count(1000);
    const fps = [first, second].map(([r]) => round(r.n / 2.8));
    console.log(`${name}: first round ${fps[0]} per second, second round ${fps[1]}; longest gap ${round(first[0].worst)} and ${round(second[0].worst)} ms; frame widths ${first[0].widths} and ${second[0].widths}, paused ${paused}; page busy ${round(first[1])}% and ${round(second[1])}%; new frames in a second of pause ${still[0].n}; shown ${Math.round(box.width)} px wide`);
    if (slow && process.env.MIN_FPS) for (const f of fps) assert.ok(f >= +process.env.MIN_FPS, `${name}: ${f} per second`);
    await context.close();
  }
}
try { for (const [name, run] of Object.entries({ sandbox, play, library: () => play(Object.entries(REALISM).map(([name, [code]]) => [name, code, true])) })) if (!only || only.includes(name)) await run(); } finally { await browser.close(); }

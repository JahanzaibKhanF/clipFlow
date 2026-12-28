// Real Chrome, real /editor (React StrictMode in dev), real sandbox iframe + Worker.
// No model calls (API replies are stubbed; exported frames are read with ffmpeg): the "Add to timeline" item is written straight to sessionStorage.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs BASE_URL=http://localhost:3000 node tests/ai-generated-canvas.browser.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3000';
const out = process.env.ARTIFACT_DIR || '/tmp/ai-generated-canvas'; await mkdir(out, { recursive: true });

const KEY = 'clipflow:pending-generated-canvas';
const HINT = 'Import media or add a text/shape layer to get started';
const NOTICE = 'Your graphic will be added when you create or open a project';
// Green background; a red block covering the left part that grows with t (0..3s).
const MOVING = "function draw(ctx,t,w,h){ctx.fillStyle='rgb(0,255,0)';ctx.fillRect(0,0,w,h);ctx.fillStyle='rgb(255,0,0)';ctx.fillRect(0,0,w*t/3,h);}";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
async function open(ratio, code) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage(); page.setDefaultTimeout(60000);
  const sandboxErrors = [], pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error' && m.text().includes('[generated-canvas]')) sandboxErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(base + '/editor');
  await page.evaluate(([key, code]) => {
    sessionStorage.setItem('clipflow-guest-start-ack', '1');
    sessionStorage.setItem(key, JSON.stringify({ id: 'gc-1', code, prompt: 'test graphic', periodSeconds: 3, x: 0, y: 0, width: 640, height: 360, opacity: 1, startTime: 0, endTime: 5, animation: 'none' }));
  }, [KEY, code]);
  await page.reload();
  await page.getByText(NOTICE).waitFor();
  assert.ok(await page.evaluate((k) => sessionStorage.getItem(k), KEY), 'still pending on the start screen');
  await page.screenshot({ path: `${out}/start-screen.png` });
  await page.getByText('New composition', { exact: true }).click();
  await page.getByText(ratio, { exact: true }).click();
  await page.getByRole('button', { name: 'Create Project' }).click();
  await page.getByTitle('Go to start', { exact: true }).waitFor();
  return { page, sandboxErrors, pageErrors };
}
const pixels = (page, w, h, points) => page.evaluate(([w, h, points]) => {
  const c = [...document.querySelectorAll('canvas')].find((c) => c.width === w && c.height === h);
  return c && points.map(([x, y]) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3));
}, [w, h, points]);
const GREEN = [0, 255, 0], RED = [255, 0, 0], BLACK = [0, 0, 0];
async function until(check, message) {
  let last; const end = Date.now() + 15000;
  while (Date.now() < end) { last = await check(); if (last === true) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`${message}: ${JSON.stringify(last)}`);
}
const FIXED = `function draw(ctx,t,w,h){
  ctx.fillStyle='rgb(20,60,120)';ctx.fillRect(0,0,640,360);
  ctx.shadowColor='black';ctx.shadowBlur=20;ctx.shadowOffsetX=15;ctx.shadowOffsetY=10;
  ctx.fillStyle='rgb(250,200,40)';ctx.beginPath();ctx.arc(320,180,90,0,Math.PI*2);ctx.fill();
  ctx.shadowColor='transparent';ctx.setTransform(1,0,0,1,40,250);ctx.fillStyle='rgb(230,60,60)';ctx.fillRect(0,0,120,60);
  ctx.resetTransform();ctx.filter='blur(6px)';ctx.fillStyle='white';ctx.fillRect(500,40,80,80);ctx.filter='none';
  ctx.strokeStyle='white';ctx.lineWidth=8;ctx.strokeRect(20,20,ctx.canvas.width-40,ctx.canvas.height-40);
}`;
const PLAN = { subject: 'thing', view: 'side', facing: 'right', travel: 'none', heightFraction: 0.5, aspect: 1, features: ['x'], parts: [], layerOrder: [], background: { description: '', colors: ['#ffffff'] } };
// Mean colour of every 4x4 block at 640x360, so pictures of different sizes are comparable.
const thumb = (page, w, h) => page.evaluate(([w, h]) => {
  const c = [...document.querySelectorAll('canvas')].find((c) => c.width === w && c.height === h);
  const small = Object.assign(document.createElement('canvas'), { width: 160, height: 90 }), x = small.getContext('2d');
  x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, 160, 90);
  return [...x.getImageData(0, 0, 160, 90).data];
}, [w, h]);
const isWhite = (d, i) => d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200;
const whitePreview = (page) => page.evaluate(() => {
  const c = [...document.querySelectorAll('canvas')].find((c) => c.width === 1280 && c.height === 720);
  const d = c.getContext('2d').getImageData(0, 0, 1280, 720).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) n++;
  return n;
});
async function exportWhite(page, name) {
  const download = page.waitForEvent('download', { timeout: 120000 });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const file = `${out}/${name}.mp4`; await (await download).saveAs(file);
  await page.getByRole('button', { name: 'Close', exact: true }).click(); // the dialog covers the timeline
  return [0, 2.5].map((t) => {
    const d = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 });
    let n = 0; for (let i = 0; i < d.length; i += 3) if (isWhite(d, i)) n++;
    return n;
  });
}
async function dragRow(page, selector, dy) {
  const box = await page.locator(selector).first().boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps: 4 }); await page.mouse.move(x, y + dy + Math.sign(dy)); await page.mouse.up();
}
const rowOrder = (page) => page.evaluate(() => ['.video-text', '.video-generated-canvas']
  .map((s) => [s, document.querySelector(s).getBoundingClientRect().top]).sort((a, b) => a[1] - b[1]).map((e) => e[0]));
const TEXT_TOP = ['.video-text', '.video-generated-canvas'], GRAPHIC_TOP = [...TEXT_TOP].reverse();
// ONLY=stacking,core runs just those sections; all run concurrently by default.
const only = process.env.ONLY?.split(',');
const section = async (name, run) => { if (only && !only.includes(name)) return; await run(); console.log('ok', name); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
  await Promise.all([section('core', async () => {
    const { page, sandboxErrors, pageErrors } = await open('16:9', MOVING);
    // Bugs 1 + 4: a real sandbox frame, covering all four corners of 1280x720.
    const corners = [[4, 4], [1275, 4], [4, 715], [1275, 715]];
    await until(async () => { const p = await pixels(page, 1280, 720, corners); return p?.every((c) => same(c, GREEN)) || p; }, 'frame should fill the composition');
    assert.equal(await page.locator('iframe[sandbox="allow-scripts"]').count(), 1);
    // Bugs 2 + 3: it is the only layer, yet the timeline shows its row and label.
    assert.equal(await page.getByText(HINT).count(), 0);
    assert.equal(await page.locator('.video-generated-canvas').count(), 1);
    assert.equal(await page.getByText('Graphic', { exact: true }).count(), 1);
    // Bug 5: consumed only once it is in the project.
    assert.equal(await page.evaluate((k) => sessionStorage.getItem(k), KEY), null);
    await page.screenshot({ path: `${out}/editor.png` });
    // Scrub to 2.0s of 5s: red covers 2/3 of the width.
    const seek = page.getByTitle('Seek', { exact: true }), box = await seek.boundingBox();
    await seek.click({ position: { x: box.width * 2 / 5, y: box.height / 2 } });
    await until(async () => { const p = await pixels(page, 1280, 720, [[700, 360], [1000, 360]]); return same(p, [RED, GREEN]) || p; }, 'scrubbing should update the frame');
    // Playing keeps producing new frames.
    await page.getByTitle('Go to start', { exact: true }).click();
    await until(async () => { const p = await pixels(page, 1280, 720, [[200, 360]]); return same(p, [GREEN]) || p; }, 'back to the first frame');
    await page.getByTitle('Play (Space)', { exact: true }).click();
    await until(async () => { const p = await pixels(page, 1280, 720, [[200, 360]]); return same(p, [RED]) || p; }, 'playback should animate the layer');
    assert.deepEqual(sandboxErrors, []); assert.deepEqual(pageErrors, []);
    await page.context().close();
  }), section('portrait', async () => {
    // Bug 4 in portrait: 720x405, centred at y=438 of 1280.
    const { page } = await open('9:16', MOVING);
    await until(async () => { const p = await pixels(page, 720, 1280, [[4, 430], [4, 445], [715, 835], [715, 850]]); return same(p, [BLACK, GREEN, GREEN, BLACK]) || p; }, 'frame should be fitted and centred');
    await page.context().close();
  }), section('errors', async () => {
    // Bug 1: a failure is reported once, not swallowed and not repeated per frame.
    const { page, sandboxErrors } = await open('16:9', 'this is not javascript');
    await until(async () => sandboxErrors.length > 0 || 'no console error yet', 'a broken layer should log an error');
    await page.waitForTimeout(1500);
    assert.equal(sandboxErrors.length, 1, sandboxErrors.join('\n'));
    console.log('Reported error:', sandboxErrors[0]);
    await page.context().close();
  }), section('stacking', async () => {
    // Stacking: a new text layer goes on top of the graphic, and dragging a row reorders
    // for real. The timeline order, preview and export must agree at every step.
    const { page } = await open('16:9', "function draw(ctx,t,w,h){ctx.fillStyle='rgb(0,120,0)';ctx.fillRect(0,0,w,h);}");
    await page.locator('.video-generated-canvas').waitFor();
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.locator('button:has(svg.lucide-plus)').first().click();
    await page.locator('.video-text').waitFor();
    const check = async (order, textVisible, label) => {
      await until(async () => { const o = await rowOrder(page); return same(o, order) || o; }, `${label}: rows`);
      await until(async () => { const n = await whitePreview(page); return (n > 300) === textVisible || n; }, `${label}: preview`);
    };
    await check(TEXT_TOP, true, 'text added after the graphic');
    await page.screenshot({ path: `${out}/text-on-top.png` });
    for (const n of await exportWhite(page, 'text-on-top')) assert.ok(n > 300, `text must be visible in the export, first frame included (${n})`);
    await dragRow(page, '.video-generated-canvas', -40);
    await check(GRAPHIC_TOP, false, 'graphic dragged above the text');
    await page.screenshot({ path: `${out}/graphic-on-top.png` });
    for (const n of await exportWhite(page, 'graphic-on-top')) assert.ok(n < 50, `the graphic must cover the text in the export (${n})`);
    await dragRow(page, '.video-generated-canvas', 40);
    await check(TEXT_TOP, true, 'graphic dragged back below');
    await dragRow(page, '.video-text', 40);
    await check(GRAPHIC_TOP, false, 'text dragged below the graphic');
    await page.context().close();
  }), section('authoring', async () => {
    // Fixed-pixel code: the 1280x720 editor layer must match the 640x360 experiments page.
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage(); page.setDefaultTimeout(60000);
    let refineFails = false;
    await page.route('**/api/ai/director', (r) => r.fulfill({ json: { models: [{ name: 'stub' }] } }));
    await page.route('**/api/ai/graphics-agent**', (r) => r.fulfill({ json: { code: FIXED, critique: 'ok', satisfied: true } }));
    await page.route('**/api/ai/graphics-agent/plan', (r) => r.fulfill({ json: { plan: PLAN, apiCalls: 1 } }));
    await page.route('**/api/ai/graphics-agent/refine', (r) => (refineFails
      ? r.fulfill({ status: 502, json: { error: 'openrouter request failed (HTTP 503).', debugUpstream: { reason: 'No capacity right now', providerName: 'X' } } })
      : r.fulfill({ json: { code: FIXED, critique: 'ok', satisfied: true } })));
    await page.goto(base + '/experiments/graphics-agent');
    await page.locator('select option').first().waitFor({ state: 'attached' });
    await page.getByLabel('Drawing request').fill('x');
    const generate = page.getByRole('button', { name: 'Generate', exact: true });
    // A failed round shows the provider's reason and keeps the first round.
    refineFails = true; await generate.click();
    await page.getByRole('alert').filter({ hasText: 'Reason from X: No capacity right now' }).waitFor();
    assert.match(await page.locator('pre').last().innerText(), /No capacity right now/);
    refineFails = false; await generate.click();
    await page.getByText(/Satisfied after round/).waitFor();
    await page.waitForTimeout(300);
    const authored = await thumb(page, 640, 360);
    await page.evaluate(() => sessionStorage.setItem('clipflow-guest-start-ack', '1'));
    await page.getByRole('button', { name: 'Add to timeline' }).first().click();
    await page.getByText(NOTICE).waitFor(); // shown by an effect, so the page is interactive by now
    await page.getByText('New composition', { exact: true }).click(); await page.getByText('16:9', { exact: true }).click();
    await page.getByRole('button', { name: 'Create Project' }).click();
    await page.locator('.video-generated-canvas').waitFor();
    let diff;
    await until(async () => {
      const inEditor = await thumb(page, 1280, 720); let sum = 0, max = 0;
      for (let i = 0; i < authored.length; i++) { const d = Math.abs(authored[i] - inEditor[i]); sum += d; max = Math.max(max, d); }
      diff = { mean: sum / authored.length, max }; return (diff.mean < 1 && diff.max < 40) || diff;
    }, 'fixed-pixel code must look the same in the editor');
    console.log('Fixed-pixel difference 640x360 vs 1280x720 (0-255):', diff);
    await page.screenshot({ path: `${out}/fixed-pixel.png` });
    await page.context().close();
  }), section('quality', async () => {
    // Plan -> code -> image review (fails) -> one measured fix. Exactly 4 calls, every round kept.
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1400 } })).newPage(); page.setDefaultTimeout(60000);
    const sent = [];
    // Round 1: a small body with a part floating beside it. Round 2: larger, joined by helpers.
    const scene = (body) => `function drawBackground(ctx,t,w,h){ctx.fillStyle='#9cf';ctx.fillRect(0,0,w,h);} function drawSubject(ctx,t,w,h){${body}} function draw(ctx,t,w,h){drawBackground(ctx,t,w,h);drawSubject(ctx,t,w,h);}`;
    const first = scene("ctx.fillStyle='#a20';ctx.fillRect(300,170,30,30);ctx.fillRect(345+t,170,20,20);");
    const fixed = scene("ctx.fillStyle='#a20';smoothShape(ctx,[{x:220,y:120},{x:320,y:95},{x:420,y:120},{x:420,y:190},{x:320,y:205},{x:220,y:190}]);ctx.fill();var g=gait(t,1,0);jointedLimb(ctx,260,190,g.swing*0.5,40,-0.6*g.lift,40,24,12);jointedLimb(ctx,380,190,-g.swing*0.5,40,0,40,24,12);roundedLimb(ctx,400,130,470,100,30);");
    await page.route('**/api/ai/director', (r) => r.fulfill({ json: { models: [{ name: 'stub' }] } }));
    await page.route('**/api/ai/graphics-agent**', (r) => { sent.push(['code', r.request().postDataJSON()]); return r.fulfill({ json: { code: first, apiCalls: 1 } }); });
    await page.route('**/api/ai/graphics-agent/plan', (r) => { sent.push(['plan', r.request().postDataJSON()]); return r.fulfill({ json: { plan: PLAN, apiCalls: 1 } }); });
    await page.route('**/api/ai/graphics-agent/refine', (r) => {
      const body = r.request().postDataJSON(); sent.push([body.image ? 'image' : 'measured', body]);
      return body.image ? r.fulfill({ status: 502, json: { error: 'openrouter request failed (HTTP 503).', apiCalls: 1, debugUpstream: { reason: 'screening unavailable' } } })
        : r.fulfill({ json: { code: fixed, critique: 'Bigger and joined.', satisfied: false, apiCalls: 1 } });
    });
    await page.goto(base + '/experiments/graphics-agent');
    await page.locator('select option').first().waitFor({ state: 'attached' });
    await page.getByLabel('Drawing request').fill('x'); await page.getByRole('button', { name: 'Generate', exact: true }).click();
    await page.getByText('Finished at round 2').waitFor();
    assert.deepEqual(sent.map((e) => e[0]), ['plan', 'code', 'image', 'measured']);
    assert.deepEqual(sent.map((e) => e[1].maxCalls), [4, 3, 2, 1]);
    await page.getByText('API calls used: 4 of 4').waitFor();
    await page.getByText('measured, not seen by the model').waitFor();
    await page.getByText(/screening unavailable/).waitFor();
    const numbers = sent[3][1].measurements;
    assert.match(numbers, /too small/); assert.match(numbers, /1 piece\(s\)/);
    assert.equal(await page.getByRole('button', { name: 'Use this round' }).count(), 2);
    // The fixed drawing really measures as large, joined and moving in Chrome's own pixels.
    const measured = await page.locator('details', { hasText: 'Measured' }).allTextContents();
    assert.match(measured[1], /subject layer\): no problems found/, measured[1]);
    await page.getByRole('button', { name: 'Use this round' }).first().click();
    await page.getByText('Showing round 1').waitFor();
    await page.screenshot({ path: `${out}/quality.png`, fullPage: true });
    await page.context().close();
  })]);
  if (!only) console.log('PASS generated canvas: start-screen notice, handshake, StrictMode, fit, row + label, scrub, playback, error reporting, stacking in preview + export, authoring size, provider reason, plan + measured round.');
} finally { await browser.close(); }

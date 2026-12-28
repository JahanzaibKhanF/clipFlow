// Real Chrome, real /editor (React StrictMode in dev), real sandbox iframe + Worker.
// No model calls: the "Add to timeline" item is written straight to sessionStorage.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs BASE_URL=http://localhost:3000 node tests/ai-generated-canvas.browser.mjs
import assert from 'node:assert/strict';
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
  {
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
  }
  {
    // Bug 4 in portrait: 720x405, centred at y=438 of 1280.
    const { page } = await open('9:16', MOVING);
    await until(async () => { const p = await pixels(page, 720, 1280, [[4, 430], [4, 445], [715, 835], [715, 850]]); return same(p, [BLACK, GREEN, GREEN, BLACK]) || p; }, 'frame should be fitted and centred');
    await page.context().close();
  }
  {
    // Bug 1: a failure is reported once, not swallowed and not repeated per frame.
    const { page, sandboxErrors } = await open('16:9', 'this is not javascript');
    await until(async () => sandboxErrors.length > 0 || 'no console error yet', 'a broken layer should log an error');
    await page.waitForTimeout(1500);
    assert.equal(sandboxErrors.length, 1, sandboxErrors.join('\n'));
    console.log('Reported error:', sandboxErrors[0]);
    await page.context().close();
  }
  console.log('PASS generated canvas: start-screen notice, handshake, StrictMode, fit, row + label, scrub, playback, error reporting.');
} finally { await browser.close(); }

// AI Animate in the real editor: real Chrome, real sandbox. Model replies and the account are fake.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs BASE_URL=http://localhost:3000 node tests/ai-animate.browser.mjs
// ONLY=flow,change,errors,mobile picks sections.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3000', out = process.env.ARTIFACT_DIR || '/tmp/ai-animate'; await mkdir(out, { recursive: true });
const only = process.env.ONLY?.split(','), browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', args: ['--no-sandbox'] });
const drawing = (rgb) => `// cycle: 1\nfunction draw(ctx,t,w,h){ctx.fillStyle='rgb(${rgb})';ctx.fillRect(0,0,w,h);ctx.fillStyle='white';ctx.beginPath();ctx.arc(60+520*t/3,180,40,0,7);ctx.fill();}`;
const COLORS = ['200,40,40', '40,160,60', '220,160,20'], BLUE = '30,60,220';
const MODELS = ['gemini::gemini-4-hydrogen', 'gemini::gemini-3.8-flash', 'gemini::gemini-3.5-flash-lite'].map((name) => ({ name, size: 0 }));
const DAILY = { status: 429, json: { error: 'Daily free limit of 20 calls reached.', code: 'rate_limit', apiCalls: 0 } };
async function until(check, what, ms = 20000) {
  let last; const end = Date.now() + ms;
  while (Date.now() < end) { last = await check(); if (last === true) return; await new Promise((r) => setTimeout(r, 150)); }
  assert.fail(`${what}: ${JSON.stringify(last)}`);
}
async function start(page) {
  const step = page.getByText('Choose an aspect ratio');
  await until(async () => { if (!await step.isVisible()) await page.getByText('New composition', { exact: true }).click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(200); return step.isVisible(); }, 'ratio step', 60000);
  await page.getByRole('button', { name: /^16:9/ }).click(); await page.getByRole('button', { name: 'Create Project' }).click();
}
/** `ai.reply(path, body)` may take over; `ai.delay` slows every reply. `store.json` is the saved project. */
async function open({ device = { viewport: { width: 1440, height: 1000 } }, store = {}, resume = false } = {}) {
  const context = await browser.newContext({ ...device, acceptDownloads: true }), page = await context.newPage(); page.setDefaultTimeout(30000);
  const ai = { delay: 150, calls: [], reply: () => undefined }, errors = []; let written = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { user: { id: 'u', email: 'test@example.com', displayName: 'Test' } } }));
  await page.route(/\/api\/projects(\/p1)?$/, (r) => {
    const m = r.request().method(); if (m !== 'GET') { const p = r.request().postDataJSON(); store.ratio = p.aspectRatio ?? store.ratio; store.json = p.projectJson ?? store.json; }
    const row = { id: 'p1', name: 'x', aspect_ratio: store.ratio, project_json: store.json };
    return r.fulfill({ json: r.request().url().endsWith('p1') || m === 'POST' ? { project: row } : { projects: [] } });
  });
  await page.route('**/api/ai/director', (r) => r.fulfill({ json: { models: MODELS } }));
  await page.route('**/api/ai/graphics-agent**', async (r) => {
    const body = r.request().postDataJSON(), path = new URL(r.request().url()).pathname.replace('/api/ai/graphics-agent', ''); ai.calls.push({ path, body });
    await new Promise((done) => setTimeout(done, ai.delay));
    const own = ai.reply(path, body); if (own) return r.fulfill(own).catch(() => {});
    const json = path === '' ? { code: drawing(COLORS[written++ % 3]) } : path === '/refine' ? { code: drawing(BLUE), changes: ['blue'] }
      : { blind: { blind: { subject: 'a white ball', motion: 'rolling', unclear: '' } }, rank: { order: body.sets.map((_, i) => i), why: '' }, review: { good: [], problems: [] }, change: { change: { done: true, kept: true, why: 'It is blue now.' } } }[body.mode];
    return r.fulfill({ json: { ...json, apiCalls: 1 } }).catch(() => {}); // the page may have cancelled
  });
  await page.goto(base + '/editor' + (resume ? '?project=p1' : ''));
  if (!resume) await start(page);
  return { page, ai, store, errors, graphics: () => store.json?.generatedCanvases ?? [] };
}
const colour = (page, x = 640, y = 40) => page.evaluate(([x, y]) => { const c = [...document.querySelectorAll('canvas')].find((c) => c.width === 1280 && c.height === 720); return c && [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3).join(); }, [x, y]);
const near = (a, b) => !!a && a.split(',').every((v, i) => Math.abs(v - b.split(',')[i]) < 12);
const shows = (page, rgb, what) => until(async () => { const c = await colour(page); return near(c, rgb) || c; }, what);
const row = (page) => page.locator('.video-generated-canvas');
async function drag(page, x, y, dx, dy) { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 }); await page.mouse.move(x + dx, y + dy, { steps: 5 }); await page.mouse.up(); }
async function make(page, prompt, mode) { await page.getByLabel('What should be animated?').fill(prompt); await page.getByRole('tab', { name: mode }).click(); await page.getByRole('button', { name: 'Create animation' }).click(); }
const section = (name, run) => (!only || only.includes(name) ? run().then(() => console.log('ok', name)) : undefined);
try {
  await Promise.all([section('flow', async () => {
    const { page, ai, store, errors, graphics } = await open(); ai.delay = 700;
    await page.getByTitle('Text', { exact: true }).click(); await page.locator('button:has(svg.lucide-plus)').first().click(); await page.locator('.video-text').waitFor();
    await page.getByTitle('AI Animate', { exact: true }).click(); await make(page, 'a ball rolling', 'Best');
    await page.getByText('Planning and drawing version 1 of 3…').waitFor(); await page.getByText('Looking at the drawing…').waitFor();
    await page.getByLabel('Preview of Drawing 1').waitFor(); await page.screenshot({ path: `${out}/working.png` });
    // Keep editing in another panel; the job goes on.
    await page.getByTitle('Shapes', { exact: true }).click(); await page.getByRole('button', { name: 'Solid' }).click(); const before = ai.calls.length;
    await until(() => ai.calls.length > before, 'the job goes on in the background'); await page.getByTitle('AI Animate', { exact: true }).click();
    await page.getByRole('button', { name: 'Create animation' }).waitFor();
    assert.equal(await page.getByRole('radio').count(), 3); assert.equal(await page.getByRole('radio', { checked: true }).innerText().then((t) => /Best/.test(t)), true);
    assert.deepEqual(ai.calls.map((c) => c.body.mode ?? 'write'), ['write', 'blind', 'write', 'blind', 'write', 'blind', 'rank', 'review']);
    const best = store.best = await page.getByLabel(/^Preview of/).evaluate((c) => [...c.getContext('2d').getImageData(320, 20, 1, 1).data].slice(0, 3).join());
    await page.screenshot({ path: `${out}/result.png` });
    // At the playhead, one undo step even when Ctrl+Z comes at once.
    await page.getByTitle('Go to start', { exact: true }).click(); for (let i = 0; i < 30; i++) await page.getByTitle(/Next frame|Step forward/i).first().click();
    await page.getByRole('button', { name: 'Add to timeline' }).click(); await row(page).waitFor(); await page.keyboard.press('Control+z');
    await until(async () => (await row(page).count()) === 0, 'undo removes the graphic'); assert.equal(await page.locator('.video-text').count(), 1, 'undo must not touch earlier edits');
    await page.keyboard.press('Control+Shift+z'); await row(page).waitFor();
    await until(() => graphics().length === 1 || graphics(), 'saved'); const g0 = graphics()[0];
    assert.ok(Math.abs(g0.startTime - 1) < 0.05, `starts at the playhead, not ${g0.startTime}`); assert.ok(Math.abs(g0.endTime - g0.startTime - 6) < 0.01); assert.deepEqual([g0.width, g0.height], [1280, 720]);
    await shows(page, best, 'the graphic is on top in the preview');
    // Move and trim on the timeline, resize on the canvas, reorder, delete.
    let b = await row(page).boundingBox(); await drag(page, b.x + b.width - 2, b.y + b.height / 2, -b.width / 3, 0);
    await until(() => (graphics()[0].endTime < g0.endTime - 1) || graphics()[0], 'trimmed'); const g1 = graphics()[0];
    b = await row(page).boundingBox(); await drag(page, b.x + b.width / 2, b.y + b.height / 2, -40, 0);
    await until(() => (graphics()[0].startTime < g1.startTime - 0.05) || graphics()[0], 'moved'); const g2 = graphics()[0]; assert.ok(Math.abs((g2.endTime - g2.startTime) - (g1.endTime - g1.startTime)) < 0.02);
    b = await row(page).boundingBox(); await drag(page, b.x + b.width / 2, b.y + b.height / 2, 0, 40);
    await until(() => (graphics()[0].zIndex > g2.zIndex) || graphics()[0], 'reordered');
    b = await row(page).boundingBox(); await drag(page, b.x + b.width / 2, b.y + b.height / 2, 0, -80);
    const box = await page.locator('canvas').evaluateAll((all) => { const r = all.find((c) => c.width === 1280 && c.height === 720).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    await page.screenshot({ path: `${out}/before-resize.png` }); await drag(page, box.x + box.w - 2, box.y + box.h - 2, -box.w / 4, -box.h / 4);
    await until(() => (graphics()[0].width < 1200 && graphics()[0].width > 600) || graphics()[0], 'resized');
    await page.keyboard.press('Delete'); await until(async () => (await row(page).count()) === 0, 'deleted'); await page.keyboard.press('Control+z'); await row(page).waitFor();
    await until(() => (graphics()[0]?.width < 1200) || graphics(), 'saved again'); await page.screenshot({ path: `${out}/edited.png` });
    // Export, then reopen the saved project in a new browser.
    const wait = page.waitForEvent('download', { timeout: 90000 }); await page.getByRole('button', { name: 'Export', exact: true }).click(); const file = `${out}/export.mp4`; await (await wait).saveAs(file);
    const g = graphics()[0], x = Math.round(g.x + g.width / 2), y = Math.round(g.y + 40), px = execFileSync('ffmpeg', ['-v', 'error', '-ss', String((g.startTime + g.endTime) / 2), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    assert.ok(near([...px.subarray(0, 3)].join(), best), `exported colour ${[...px.subarray(0, 3)]} should be ${best}`);
    assert.deepEqual(errors, []); await page.context().close();
    const again = await open({ store, resume: true }); await row(again.page).waitFor();
    await until(async () => { const c = await colour(again.page, x, y); return near(c, best) || (await again.page.getByTitle(/Next frame|Step forward/i).first().click(), c); }, 'reopened project shows the graphic', 40000);
    await again.page.context().close();
  }), section('change', async () => {
    const { page, ai, graphics, errors } = await open(); await page.getByTitle('AI Animate', { exact: true }).click(); await make(page, 'a ball', 'Fast');
    await page.getByText('The reviewer sees: a white ball').waitFor(); assert.equal(ai.calls.length, 2); await page.getByRole('button', { name: 'Add to timeline' }).click(); await shows(page, COLORS[0], 'added');
    const ask = async () => { await page.getByLabel('What should change?').fill('make it blue'); await page.getByRole('button', { name: 'Change it' }).click(); await page.getByText('The change is visible and the rest is the same.').waitFor(); };
    await ask(); assert.equal(ai.calls[2].body.code, graphics()[0]?.code ?? drawing(COLORS[0])); assert.equal(ai.calls[2].body.change, 'make it blue');
    assert.ok(near(await colour(page), COLORS[0]), 'the old version stays until the user accepts'); await page.screenshot({ path: `${out}/change.png` });
    await page.getByRole('button', { name: 'Keep the old version' }).click(); await page.waitForTimeout(500); assert.ok(near(await colour(page), COLORS[0]));
    await ask(); await page.getByRole('button', { name: 'Use the new version' }).click(); await shows(page, BLUE, 'accepted');
    await until(() => graphics()[0]?.code === drawing(BLUE) || graphics().length, 'saved'); assert.equal(await row(page).count(), 1);
    await page.keyboard.press('Control+z'); await shows(page, COLORS[0], 'undo brings the old version back'); await page.keyboard.press('Control+Shift+z'); await shows(page, BLUE, 'redo');
    // A graphic deleted meanwhile: the new version can still be added.
    await ask(); await page.keyboard.press('Escape'); await row(page).click(); await page.keyboard.press('Delete'); await page.getByRole('button', { name: 'Add as a new graphic' }).click(); await row(page).waitFor();
    assert.deepEqual(errors, []); await page.context().close();
  }), section('errors', async () => {
    const { page, ai, errors } = await open(); await page.getByTitle('AI Animate', { exact: true }).click();
    ai.reply = () => DAILY; await make(page, 'a ball', 'Fast'); await page.getByRole('alert').filter({ hasText: "Today's free limit is used up" }).waitFor(); await page.screenshot({ path: `${out}/daily-limit.png` });
    // The first model is used up: the next one is used, and the user is told.
    ai.reply = (p, body) => (body.model === MODELS[0].name ? DAILY : undefined); await make(page, 'a ball', 'Fast'); await page.getByText("gemini-4-hydrogen reached today's free limit. Using gemini-3.8-flash.").waitFor(); await page.getByRole('radio').waitFor();
    ai.reply = (p) => (p === '/review' ? undefined : { json: { code: 'this is not code', apiCalls: 1 } }); await make(page, 'a ball', 'Fast'); await page.getByRole('alert').filter({ hasText: 'does not run' }).waitFor(); assert.equal(await page.getByRole('radio').count(), 1, 'finished drawings stay');
    // Cancel in the middle of the second drawing.
    ai.reply = () => undefined; ai.delay = 900; await make(page, 'another ball', 'Best'); await page.getByText('version 2 of 3').waitFor(); ai.delay = 5000; await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByText('Stopped. Finished drawings are kept.').waitFor({ timeout: 2000 }); const calls = ai.calls.length; await page.waitForTimeout(1500); assert.equal(ai.calls.length, calls); assert.equal(await page.getByRole('radio').count(), 2);
    await page.reload(); await start(page); await page.getByTitle('AI Animate', { exact: true }).click(); await page.getByRole('radio').first().waitFor(); assert.equal(await page.getByRole('radio').count(), 2, 'a reload keeps them');
    await page.route('**/api/ai/director', (r) => r.fulfill({ status: 503, body: 'no' })); await make(page, 'a ball', 'Fast'); await page.getByRole('alert').filter({ hasText: 'No AI key is set up' }).waitFor();
    assert.deepEqual(errors, []); await page.context().close();
  }), section('mobile', async () => {
    const { page, errors } = await open({ device: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } });
    const tool = page.getByRole('button', { name: 'AI Animate' }); await tool.click(); await make(page, 'a ball', 'Fast'); await page.getByText('The reviewer sees: a white ball').waitFor(); await page.screenshot({ path: `${out}/mobile.png` });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling'); const add = page.getByRole('button', { name: 'Add to timeline' }); await add.scrollIntoViewIfNeeded();
    const b = await add.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 390); await add.click(); await until(async () => near(await colour(page), COLORS[0]) || (await colour(page)), 'on the timeline'); await page.screenshot({ path: `${out}/mobile-added.png` });
    assert.deepEqual(errors, []); await page.context().close();
  })]);
} finally { await browser.close(); }

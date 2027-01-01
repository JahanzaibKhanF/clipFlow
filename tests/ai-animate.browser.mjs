// AI Animate in the real editor: real Chrome, real sandbox. Model replies and the account are fake.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs BASE_URL=http://localhost:3000 node tests/ai-animate.browser.mjs
// ONLY=flow,change,errors,mobile,transparent,live,video,specks picks sections.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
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
  const step = page.getByText('Choose a shape for your video');
  await until(async () => { if (!await step.isVisible()) await page.getByText('Empty project', { exact: true }).click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(200); return step.isVisible(); }, 'ratio step', 60000);
  await page.getByRole('button', { name: /^16:9/ }).click(); await page.getByRole('button', { name: 'Create Project' }).click();
}
/** `ai.reply(path, body)` may take over; `ai.delay` slows every reply. `store.json` is the saved project. */
async function open({ device = { viewport: { width: 1440, height: 1000 } }, store = {}, resume = false, picker = true } = {}) {
  const context = await browser.newContext({ ...device, acceptDownloads: true }), page = await context.newPage(); page.setDefaultTimeout(30000);
  const ai = { wait: () => undefined, delay: 150, calls: [], reply: () => undefined }, errors = []; let written = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  // OLD_ENCODER=1: export the way it was before (no temporal layers, a keyframe every 2 s), to see what the specks test measures.
  if (process.env.OLD_ENCODER) await page.addInitScript(() => { const real = VideoEncoder.isConfigSupported.bind(VideoEncoder); VideoEncoder.isConfigSupported = (c) => (c.scalabilityMode ? Promise.resolve({ supported: false }) : real(c)); const post = Worker.prototype.postMessage; let n = 0; Worker.prototype.postMessage = function (m, t) { if (m?.type === 'frame') m.keyFrame = n++ % 60 === 0; return post.call(this, m, t); }; });
  if (!picker) await page.addInitScript(() => { delete window.showOpenFilePicker; }); // a plain file input instead of the system dialog
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { user: { id: 'u', email: 'test@example.com', displayName: 'Test' } } }));
  await page.route(/\/api\/projects(\/p1)?$/, (r) => {
    const m = r.request().method(); if (m !== 'GET') { const p = r.request().postDataJSON(); store.ratio = p.aspectRatio ?? store.ratio; store.json = p.projectJson ?? store.json; }
    const row = { id: 'p1', name: 'x', aspect_ratio: store.ratio, project_json: store.json };
    return r.fulfill({ json: r.request().url().endsWith('p1') || m === 'POST' ? { project: row } : { projects: [] } });
  });
  await page.route('**/api/ai/director', (r) => r.fulfill({ json: { models: MODELS } }));
  await page.route('**/api/ai/graphics-agent**', async (r) => {
    const body = r.request().postDataJSON(), path = new URL(r.request().url()).pathname.replace('/api/ai/graphics-agent', ''); ai.calls.push({ path, body });
    await new Promise((done) => setTimeout(done, ai.wait(path) ?? ai.delay));
    const own = ai.reply(path, body); if (own) return r.fulfill(own).catch(() => {});
    const json = path === '' ? { code: drawing(COLORS[written++ % 3]) } : path === '/refine' ? { code: drawing(BLUE), changes: ['blue'] }
      : { blind: { blind: { subject: 'a white ball', motion: 'rolling', unclear: '' } }, rank: { order: body.sets.map((_, i) => i), why: '' }, review: { good: [], problems: [] }, change: { change: { done: true, kept: true, why: 'It is blue now.' } } }[body.mode];
    return r.fulfill({ json: { ...json, apiCalls: 1 } }).catch(() => {}); // the page may have cancelled
  });
  await page.addInitScript(() => { try { localStorage.setItem('clipflow:view', 'advanced'); } catch {} }); await page.goto(base + '/editor' + (resume ? '?project=p1' : ''));
  if (!resume) await start(page);
  return { page, ai, store, errors, graphics: () => store.json?.generatedCanvases ?? [] };
}
const colour = (page, x = 640, y = 40) => page.evaluate(([x, y]) => { const c = [...document.querySelectorAll('canvas')].find((c) => c.width === 1280 && c.height === 720); return c && [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3).join(); }, [x, y]);
const near = (a, b) => !!a && a.split(',').every((v, i) => Math.abs(v - b.split(',')[i]) < 12);
const shows = (page, rgb, what) => until(async () => { const c = await colour(page); return near(c, rgb) || c; }, what);
const row = (page) => page.locator('.video-generated-canvas');
async function drag(page, x, y, dx, dy) { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 }); await page.mouse.move(x + dx, y + dy, { steps: 5 }); await page.mouse.up(); }
async function make(page, prompt, mode) { await page.getByLabel('What should be animated?').fill(prompt); await page.getByRole('tab', { name: mode }).click(); await page.getByRole('button', { name: 'Create animation' }).click(); }
// A gradient with a striped shape swinging through it: what the encoder used to leave specks behind.
const SWING = `// cycle: 1
function draw(ctx,t,w,h){const g=ctx.createLinearGradient(0,0,0,h);g.addColorStop(0,'#6b92a3');g.addColorStop(.7,'#cfccc4');g.addColorStop(1,'#4c6034');ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
const x=160+110*t,y=170+30*Math.sin(t*Math.PI*4);ctx.lineCap='round';for(let i=0;i<9;i++){const a=Math.sin(t*Math.PI*4+i*.5)*.8;ctx.strokeStyle=i%2?'#8f3d10':'#dc7428';ctx.lineWidth=20-i;ctx.beginPath();ctx.moveTo(x-i*14,y+a*i*7);ctx.lineTo(x-i*14-14,y+a*(i+1)*7);ctx.stroke();}
ctx.fillStyle='#dc7428';ctx.beginPath();ctx.ellipse(x+45,y,60,34,0,0,7);ctx.fill();for(let i=0;i<4;i++){const a=Math.sin(t*Math.PI*4+i*1.6)*.9;ctx.strokeStyle=i%2?'#b4511a':'#f4e4cc';ctx.lineWidth=13;ctx.beginPath();ctx.moveTo(x+10+i*22,y+20);ctx.lineTo(x+10+i*22+a*45,y+75);ctx.stroke();}}`;
const BALL = "// cycle: 1\nfunction draw(ctx,t,w,h){ctx.fillStyle='rgb(250,120,20)';ctx.beginPath();ctx.arc(320,180,90,0,7);ctx.fill();}";
async function exportFile(page, name) { const wait = page.waitForEvent('download', { timeout: 90000 }); await page.getByRole('button', { name: 'Export', exact: true }).click(); const file = `${out}/${name}.mp4`; await (await wait).saveAs(file); return file; }
const section = (name, run) => (!only || only.includes(name) ? run().then(() => console.log('ok', name)) : undefined);
try {
  await Promise.all([section('flow', async () => {
    const { page, ai, store, errors, graphics } = await open(); ai.delay = 700;
    await page.getByTitle('Text', { exact: true }).click(); await page.locator('button:has(svg.lucide-plus)').first().click(); await page.locator('.video-text').waitFor();
    await page.getByTitle('AI Animate', { exact: true }).click(); await make(page, 'a ball rolling', 'Best');
    await page.getByText('Drawing three versions…').waitFor(); assert.equal(await page.getByRole('group', { name: /^Progress of Drawing/ }).count(), 3, 'three at the same time');
    await page.getByLabel('Preview of Drawing 1').waitFor(); await page.screenshot({ path: `${out}/working.png` });
    // Keep editing in another panel; the job goes on.
    await page.getByTitle('Shapes', { exact: true }).click(); await page.getByRole('button', { name: 'Solid' }).click(); await until(() => ai.calls.length === 8, 'the job goes on in the background'); await page.getByTitle('AI Animate', { exact: true }).click();
    await page.getByRole('button', { name: 'Create animation' }).waitFor();
    assert.equal(await page.getByRole('radio').count(), 3); assert.equal(await page.getByText('AI suggestion').count(), 1); assert.match(await page.getByRole('radio', { checked: true }).innerText(), /Drawing 1/);
    assert.deepEqual(ai.calls.map((c) => c.body.mode ?? 'write'), ['write', 'write', 'write', 'blind', 'blind', 'blind', 'rank', 'review']);
    // All three play side by side, small and large; Escape closes; the user's choice decides, not the suggestion.
    assert.ok(!/gemini|particle/i.test(await page.locator('body').innerText()), 'no model names outside the details');
    await page.getByRole('button', { name: 'Compare them large' }).click(); const dialog = page.getByRole('dialog', { name: 'Compare the drawings' }); assert.equal(await dialog.getByRole('img').count(), 3);
    await until(async () => (await dialog.getByRole('img').evaluateAll((all) => new Set(all.map((c) => c.getContext('2d').getImageData(320, 20, 1, 1).data.slice(0, 3).join())).size)) === 3, 'three different drawings play'); await page.screenshot({ path: `${out}/compare.png` });
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); await page.getByRole('radio').nth(1).click(); assert.match(await page.getByRole('radio', { checked: true }).innerText(), /Drawing 2/);
    await page.getByText('Details', { exact: true }).click(); await page.getByText(/gemini-4-hydrogen: ok/).first().waitFor();
    const best = store.best = await page.getByLabel('Preview of Drawing 2').evaluate((c) => [...c.getContext('2d').getImageData(320, 20, 1, 1).data].slice(0, 3).join());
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
    await page.getByText('The AI sees: a white ball').waitFor(); assert.equal(ai.calls.length, 2); await page.getByRole('button', { name: 'Add to timeline' }).click(); await shows(page, COLORS[0], 'added');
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
    // The first model is used up: the next one is used.
    ai.reply = (p, body) => (body.model === MODELS[0].name ? DAILY : undefined); await make(page, 'a ball', 'Fast'); await page.getByRole('radio').waitFor(); await page.getByRole('button', { name: 'Cancel' }).waitFor({ state: 'detached' }); assert.ok(!/gemini|main AI|backup/i.test(await page.locator('[role=status]').allInnerTexts().then((t) => t.join())), 'the drawing is simply shown');
    ai.reply = (p) => (p === '/review' ? undefined : { json: { code: 'this is not code', apiCalls: 1 } }); await make(page, 'a ball', 'Fast'); await page.getByRole('alert').filter({ hasText: 'did not work out' }).waitFor(); assert.equal(await page.getByRole('radio').count(), 1, 'finished drawings stay');
    // Cancel while two drawings are still being written.
    let nth = 0; ai.reply = () => undefined; ai.delay = 5000; const slowFor = ai.wait; ai.wait = (p) => (p === '' && ++nth === 1 ? 100 : p === '/review' ? 5000 : 5000); await make(page, 'another ball', 'Best'); await until(async () => (await page.getByRole('radio').count()) === 2, 'the first one is done'); await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByText('Stopped. Finished drawings are kept.').waitFor({ timeout: 2000 }); const calls = ai.calls.length; await page.waitForTimeout(1500); assert.equal(ai.calls.length, calls); assert.equal(await page.getByRole('radio').count(), 2); ai.wait = slowFor; ai.delay = 150;
    await page.reload(); await start(page); await page.getByTitle('AI Animate', { exact: true }).click(); await page.getByRole('radio').first().waitFor(); assert.equal(await page.getByRole('radio').count(), 2, 'a reload keeps them');
    // Kept for guests too, in another tab, with delete and undo.
    const tab = await page.context().newPage(); await tab.addInitScript(() => sessionStorage.setItem('clipflow-guest-start-ack', '1')); await tab.route('**/api/auth/me', (r) => r.fulfill({ status: 401, json: {} })); await tab.goto(base + '/editor'); await start(tab); await tab.getByTitle('AI Animate', { exact: true }).click(); await until(async () => (await tab.getByRole('radio').count()) === 2, 'a guest in a new tab sees them');
    await tab.getByRole('radio').nth(1).click(); await tab.getByRole('button', { name: 'Delete this drawing' }).click(); await until(async () => (await tab.getByRole('radio').count()) === 1, 'deleted'); await tab.getByRole('button', { name: 'Undo', exact: true }).last().click(); await until(async () => (await tab.getByRole('radio').count()) === 2, 'undo');
    await tab.getByRole('radio').nth(0).click(); await tab.getByRole('button', { name: 'Delete this drawing' }).click(); await tab.waitForTimeout(300); await tab.reload(); await start(tab); await tab.getByTitle('AI Animate', { exact: true }).click(); await tab.getByRole('button', { name: 'Add to timeline' }).waitFor(); assert.equal(await tab.getByRole('radio').count(), 1, 'deleted for good'); await tab.getByRole('button', { name: 'Add to timeline' }).click(); await row(tab).waitFor(); await tab.close();
    await page.route('**/api/ai/director', (r) => r.fulfill({ status: 503, body: 'no' })); await make(page, 'a ball', 'Fast'); await page.getByRole('alert').filter({ hasText: 'No AI key is set up' }).waitFor();
    assert.deepEqual(errors, []); await page.context().close();
  }), section('mobile', async () => {
    const { page, errors } = await open({ device: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } });
    const tool = page.getByRole('button', { name: 'AI Animate' }); await tool.click(); await make(page, 'a ball', 'Fast'); await page.getByText('The AI sees: a white ball').waitFor(); await page.screenshot({ path: `${out}/mobile.png` });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling'); const add = page.getByRole('button', { name: 'Add to timeline' }); await add.scrollIntoViewIfNeeded();
    const b = await add.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 390); await add.click(); await until(async () => near(await colour(page), COLORS[0]) || (await colour(page)), 'on the timeline'); await page.screenshot({ path: `${out}/mobile-added.png` });
    assert.deepEqual(errors, []); await page.context().close();
  }), section('transparent', async () => {
    const { page, ai, errors } = await open(); await page.getByTitle('Shapes', { exact: true }).click(); await page.getByRole('button', { name: 'Solid' }).click(); await page.getByTitle('AI Animate', { exact: true }).click();
    // The first answer paints a backdrop: it goes back once and comes back transparent.
    ai.reply = (p, body) => (p === '/refine' ? { json: { code: BALL, changes: [], apiCalls: 1 } } : undefined); await page.getByLabel('Background').selectOption('none'); await make(page, 'a ball', 'Fast'); await page.getByText('The AI sees').waitFor();
    assert.equal(ai.calls[0].body.background, 'none'); assert.match(ai.calls[1].body.runError, /must stay transparent/); assert.equal(ai.calls[2].body.background, 'none'); assert.equal(ai.calls.length, 3);
    await page.getByRole('button', { name: 'Add to timeline' }).click(); const under = '17,24,39', ball = '250,120,20';
    await until(async () => near(await colour(page, 640, 360), ball) || (await colour(page, 640, 360)), 'the subject is visible'); assert.ok(near(await colour(page, 40, 40), under), `what lies under it shows through, not ${await colour(page, 40, 40)}`);
    await page.screenshot({ path: `${out}/transparent.png` }); const file = await exportFile(page, 'transparent');
    const at = (x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).subarray(0, 3)].join();
    assert.ok(near(at(640, 360), ball) && near(at(40, 40), under), `exported: ${at(640, 360)} and ${at(40, 40)}`);
    await page.keyboard.press('Escape'); await page.locator('.fixed.inset-0').getByRole('button').first().click({ timeout: 3000 }).catch(() => {});
    // Asked twice, it still paints a backdrop: kept, and the user is told.
    ai.reply = () => undefined; await make(page, 'a ball', 'Fast'); await page.getByText('The AI drew a background although none was asked for.').waitFor(); assert.equal(await page.getByRole('radio').count(), 2);
    assert.deepEqual(errors, []); await page.context().close();
  }), section('live', async () => {
    // A real saved drawing, replayed as the live stream it was written in: stages, lines, estimate, rough preview, result.
    const code = await readFile(new URL('../docs/ai-audit/graphics-gemini/fish/draw-1-code.js', import.meta.url), 'utf8'), { page, ai, errors } = await open();
    await page.evaluate((code) => {
      const real = window.fetch; window.fetch = (url, init) => {
        if (!String(url).endsWith('/graphics-agent') || init?.headers?.Accept !== 'application/x-ndjson') return real(url, init);
        const text = 'My plan.\n```js\n' + code + '\n```', line = (o) => new TextEncoder().encode(JSON.stringify(o) + '\n'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
        return Promise.resolve(new Response(new ReadableStream({ async start(c) {
          await wait(1200); c.enqueue(line({ type: 'sent' })); await wait(500); for (let i = 1; i < 6; i++) { c.enqueue(line({ type: 'thinking', chars: i * 90 })); await wait(300); }
          for (let i = 0; i < 60; i++) { c.enqueue(line({ type: 'text', text: text.slice(text.length * i / 60, text.length * (i + 1) / 60) })); await wait(200); }
          c.enqueue(line({ type: 'done', status: 200, data: { code, apiCalls: 1, diagnostics: { queueMs: 1, startMs: 1700, thinkMs: 1500, writeMs: 12000 } } })); c.close();
        } }), { headers: { 'Content-Type': 'application/x-ndjson' } }));
      };
    }, code);
    await page.getByTitle('AI Animate', { exact: true }).click(); await make(page, 'a cartoon of a fish', 'Fast');
    const progress = page.getByRole('group', { name: 'Progress of Drawing 1' }), began = Date.now(); await progress.getByText('Waiting for the AI to begin').waitFor(); await progress.getByText('Thinking about the drawing').waitFor(); await progress.getByText(/Writing the code · \d+ lines/).waitFor(); await progress.getByText(/left \(estimate\)/).waitFor();
    const rough = page.getByLabel('Rough preview of Drawing 1'); await rough.waitFor({ timeout: 12000 }); const roughAt = Date.now() - began, coloured = () => rough.evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, 640, 360).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) n++; return n; }).catch(() => 0);
    await until(async () => (await coloured()) > 500 || coloured(), 'the rough preview paints'); await page.screenshot({ path: `${out}/live.png` }); assert.equal(await page.getByRole('button', { name: 'Add to timeline' }).count(), 0, 'an unfinished drawing cannot be added');
    await page.getByText('The AI sees').waitFor(); const doneAt = Date.now() - began; console.log(`rough preview after ${roughAt} ms, finished after ${doneAt} ms`); assert.ok(roughAt < doneAt - 2000); assert.equal(await rough.count(), 0);
    await page.getByText('Details', { exact: true }).click(); await page.getByText('until it began 2 s, thinking 2 s, writing 12 s', { exact: false }).waitFor(); await page.getByRole('button', { name: 'Add to timeline' }).click(); await row(page).waitFor(); assert.equal(ai.calls.length, 1, 'only the check'); assert.deepEqual(errors, []); await page.context().close();
  }), section('video', async () => {
    // A transparent drawing over the user's own video, with a real imported file.
    const src = `${out}/own.mp4`; execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x20a050:s=1280x720:r=30:d=4', '-pix_fmt', 'yuv420p', src]);
    const { page, ai, errors } = await open({ picker: false }); const pick = page.waitForEvent('filechooser'); await page.getByText('Import your media').click(); await (await pick).setFiles(src);
    await page.getByText('own.mp4').first().waitFor();
    const ball = '250,120,20', at = (file, x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).subarray(0, 3)].join();
    // The preview plays video in its own element, so the colour is read from the screen.
    const box = await page.locator('canvas').evaluateAll((all) => { const r = all.find((c) => c.width === 1280 && c.height === 720).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    const seen = async (x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-vf', `crop=2:2:${Math.round(box.x + x / 1280 * box.w)}:${Math.round(box.y + y / 720 * box.h)}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: await page.screenshot() }).subarray(0, 3)].join();
    let base; await until(async () => { base = await seen(60, 60); return Number(base.split(',')[1]) > 100 || base; }, 'the first frame of the video appears without a click');
    await page.getByTitle('AI Animate', { exact: true }).click(); ai.reply = (p) => (p === '' ? { json: { code: BALL, apiCalls: 1 } } : undefined); await page.getByLabel('Background').selectOption('none'); await page.getByLabel('Duration').selectOption('3'); await make(page, 'a ball', 'Fast'); await page.getByText('The AI sees').waitFor(); assert.equal(ai.calls.length, 2);
    await page.getByRole('button', { name: 'Add to timeline' }).click(); await until(async () => near(await seen(640, 360), ball) || seen(640, 360), 'the subject is on the video'); assert.ok(near(await seen(60, 60), base), 'the video shows around it'); await page.screenshot({ path: `${out}/over-video.png` });
    const file = await exportFile(page, 'over-video'); assert.ok(near(at(file, 640, 360), ball) && near(at(file, 60, 60), base), `exported: ${at(file, 640, 360)} and ${at(file, 60, 60)}`); assert.deepEqual(errors, []); await page.context().close();
  }), section('specks', async () => {
    // Exported frames against the same frames before encoding. A speck is a clear error where the picture itself is smooth.
    const { page, ai } = await open(); ai.reply = (p) => (p === '' ? { json: { code: SWING, apiCalls: 1 } } : undefined); await page.getByTitle('AI Animate', { exact: true }).click(); await page.getByLabel('Duration').selectOption('3'); await make(page, 'x', 'Fast');
    await page.getByText('The AI sees').waitFor(); await page.getByRole('button', { name: 'Add to timeline' }).click(); await row(page).waitFor(); const started = Date.now(), file = await exportFile(page, 'specks'), took = Date.now() - started, counts = [];
    for (const f of [14, 29, 44, 59, 74, 89]) {
      const png = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${f})`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 1 << 25 }).toString('base64');
      counts.push(await page.evaluate(async ([png, code, t]) => {
        const W = 1280, H = 720, px = (paint) => { const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), x = c.getContext('2d'); paint(x); return x.getImageData(0, 0, W, H).data; }, img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
        const got = px((x) => x.drawImage(img, 0, 0)), want = px((x) => { x.scale(2, 2); new Function(code + ';return draw')()(x, t, 640, 360); }), far = (a, b, i, j) => Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2]));
        let n = 0; for (let y = 16; y < H - 16; y++) for (let x = 16; x < W - 16; x++) { const i = (y * W + x) * 4; if (far(got, want, i, i) <= 18) continue; let smooth = true; for (let a = -16; a <= 16 && smooth; a += 4) for (let b = -16; b <= 16; b += 4) if (far(want, want, i, ((y + a) * W + x + b) * 4) > 18) { smooth = false; break; } if (smooth) n++; } return n;
      }, [png, SWING, f / 30]));
    }
    const kb = Math.round(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=size', '-of', 'csv=p=0', file])) / 1024); console.log(`specks per frame ${counts.join(', ')}; ${kb} KB, ${took} ms`);
    // Measured 2026-12-29: about 30 now, 87 to 103 with the old settings. 2027-01-02, same export code: 40 to 57; the encoder works against the clock, so it differs from run to run.
    assert.ok(counts.reduce((a, b) => a + b) <= (Number(process.env.MAX_SPECKS) || 70), `specks left behind: ${counts}`); await page.context().close();
  })]);
} finally { await browser.close(); }

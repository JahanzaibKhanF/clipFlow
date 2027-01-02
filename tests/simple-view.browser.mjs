// The Simple view in real Chrome: real editor, sandbox, undo and export. Model replies and the account are fake.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs BASE_URL=http://localhost:3000 node tests/simple-view.browser.mjs
// ONLY=switch,box,ask,trouble,busy,lost,titles,beside,kept,loose,files,pictures,live,phone picks sections.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3000', out = process.env.ARTIFACT_DIR || '/tmp/simple-view'; await mkdir(out, { recursive: true });
// clipflow.test is this computer under another name: there the AI routes refuse, as on the live site.
const only = process.env.ONLY?.split(','), browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', args: ['--no-sandbox', '--host-resolver-rules=MAP clipflow.test 127.0.0.1'] });
const ball = (rgb) => `// cycle: 1\nfunction draw(ctx,t,w,h){ctx.fillStyle='rgb(${rgb})';ctx.fillRect(0,0,w,h);ctx.fillStyle='white';ctx.beginPath();ctx.arc(60+520*t/3,180,40,0,7);ctx.fill();}`;
const RED = '200,40,40', BLUE = '30,60,220', MODELS = ['gemini::gemini-4-hydrogen', 'gemini::gemini-3.8-flash', 'gemini::gemini-3.5-flash-lite'].map((name) => ({ name, size: 0 }));
async function until(check, what, ms = 20000) { let last; const end = Date.now() + ms; while (Date.now() < end) { last = await check(); if (last === true) return; await new Promise((r) => setTimeout(r, 120)); } assert.fail(`${what}: ${JSON.stringify(last)}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open({ device = { viewport: { width: 1440, height: 900 } }, host = base, store = {}, resume = false, url, ratio = '16:9', prepare } = {}) {
  const context = await browser.newContext({ ...device, acceptDownloads: true }), page = await context.newPage(); page.setDefaultTimeout(30000); if (prepare) await page.addInitScript(prepare); page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
  const ai = page.ai = { delay: 100, calls: [], edits: [], drawing: () => undefined, edit: () => [], plans: [], asked: [], plan: () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball rolling' }] }) }; page.store = store;
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { user: { id: store.user ?? 'u', email: 'test@example.com', displayName: 'Test' } } }));
  await page.route(/\/api\/projects(\/p1)?$/, (r) => {
    const m = r.request().method(); if (m === 'DELETE') { store.json = undefined; return r.fulfill({ json: { ok: true } }); } if (m !== 'GET') { const p = r.request().postDataJSON(); store.ratio = p.aspectRatio ?? store.ratio; store.json = p.projectJson ?? store.json; }
    const row = { id: 'p1', name: 'x', aspect_ratio: store.ratio, project_json: store.json };
    return r.fulfill({ json: r.request().url().endsWith('p1') || m === 'POST' ? { project: row } : { projects: store.json ? [{ ...row, updated_at: '2026-12-30T10:00:00Z' }] : [] } });
  });
  await page.route('**/api/ai/director', async (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { models: MODELS } });
    const { input, model } = r.request().postDataJSON(); ai.edits.push({ ...input, model }); await sleep(ai.delay);
    const operations = ai.edit(input); if (operations.status) return r.fulfill(operations).catch(() => {});
    return r.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'result', text: JSON.stringify({ version: 1, summary: 'Edited.', operations }) }) + '\n' }).catch(() => {});
  });
  await page.route('**/api/ai/assistant', async (r) => {
    const body = r.request().postDataJSON(); ai.asked.push(body); await sleep(ai.delay); const plan = ai.plan(body);
    return r.fulfill(plan.status ? plan : { json: { plan, apiCalls: 1 } }).catch(() => {});
  });
  await page.route('**/api/ai/graphics-agent**', async (r) => {
    const body = r.request().postDataJSON(), path = new URL(r.request().url()).pathname.replace('/api/ai/graphics-agent', ''); ai.calls.push({ path, body }); await sleep(ai.delay);
    const own = ai.drawing(path, body); if (own) return r.fulfill(own).catch(() => {});
    const json = path === '' ? { code: ball(RED) } : path === '/refine' ? { code: ball(BLUE), changes: ['blue'] } : { blind: { blind: { subject: 'a ball', motion: 'rolling', unclear: '' } }, change: { change: { done: true, kept: true, why: 'It is blue now.' } } }[body.mode];
    return r.fulfill({ json: { ...json, apiCalls: 1 } }).catch(() => {});
  });
  await page.goto(url ?? host + '/editor' + (resume ? '?project=p1' : ''));
  if (!resume && !url) {
    const step = page.getByText('Choose a shape for your video');
    await until(async () => { if (!await step.isVisible()) await page.getByText('Empty project', { exact: true }).click({ timeout: 2000 }).catch(() => {}); await sleep(200); return step.isVisible(); }, 'ratio step', 60000);
    await page.getByRole('button', { name: new RegExp(`^${ratio}`) }).click(); await page.getByRole('button', { name: 'Create Project' }).click();
  }
  return page;
}
const box = (page) => page.getByLabel('What should happen in your video?'), create = (page) => page.getByRole('button', { name: 'Create', exact: true });
const say = async (page, text) => { await box(page).fill(text); await create(page).click(); };
const to = (page, view) => page.getByRole('button', { name: view, exact: true }).click();
const colour = (page, x = 640, y = 40) => page.evaluate(([x, y]) => { const c = [...document.querySelectorAll('canvas')].find((c) => c.width === 1280 && c.height === 720); return c && [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3).join(); }, [x, y]);
const near = (a, b) => !!a && a.split(',').every((v, i) => Math.abs(v - b.split(',')[i]) < 12);
const shows = (page, rgb, what) => until(async () => { const c = await colour(page); return near(c, rgb) || c; }, what);
const graphics = (page) => page.store.json?.generatedCanvases ?? [], texts = (page) => page.store.json?.texts ?? [];
const TITLE = { action: 'add', layer: 'text', values: { text: 'Hello', fontSize: 60, width: 400, height: 80, textX: 440, textY: 20, textColor: '#FFFF00', startTime: 0, endTime: 5 } };
const media = async (name, ...args) => { const file = `${out}/${name}`; execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, file]); return [name, (await readFile(file)).toString('base64')]; };
/** Puts files into the private file system, whose handles behave like real ones; the picker returns them, a drop carries them. */
const pick = async (page, files) => { await page.evaluate(async (files) => { const root = await navigator.storage.getDirectory(); for (const [n, b] of files) { const w = await (await root.getFileHandle(n, { create: true })).createWritable(); await w.write(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))); await w.close(); } window.showOpenFilePicker = () => Promise.all(files.map(([n]) => root.getFileHandle(n))); }, files); await page.getByRole('button', { name: 'Add photos, videos or music' }).click(); };
const drop = (page, files) => page.evaluate((files) => { const data = new DataTransfer(); for (const [n, b, type] of files) data.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], n, { type })); const go = (name) => document.querySelector('form').dispatchEvent(new DragEvent(name, { bubbles: true, cancelable: true, dataTransfer: data })); go('dragover'); return go('drop'); }, files);
const section = (name, run) => (!only || only.includes(name) ? run().then(() => console.log('ok', name), async (e) => { process.exitCode = 1; console.log('FAILED', name, e.message, e.stack.match(/simple-view.browser.mjs:\d+/g)?.join(' ')); for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: `${out}/failed-${name}-${i}.png` }).catch(() => {}); }) : undefined);

try {
  await Promise.all([section('switch', async () => {
    const page = await open(); await box(page).waitFor();
    for (const name of ['Play', 'Undo', 'Export', 'Advanced']) assert.equal(await page.getByRole('button', { name, exact: true }).count(), 1, name);
    assert.equal(await page.getByTitle('Shapes', { exact: true }).count(), 0, 'no panels');
    await page.screenshot({ path: `${out}/simple-empty.png` });
    // A drawing is started in Simple and finishes in Advanced. What was typed and the undo history move along.
    page.ai.delay = 1500; await say(page, 'a ball rolling'); await page.getByRole('button', { name: 'Cancel' }).waitFor(); await to(page, 'Advanced');
    await page.getByTitle('Text', { exact: true }).click(); await page.locator('button:has(svg.lucide-plus)').first().click(); await page.locator('.video-text').waitFor();
    await page.locator('.video-generated-canvas').waitFor(); assert.equal(page.ai.calls.filter((c) => c.path === '').length, 1, 'the job was not started again'); await sleep(800);
    await to(page, 'Simple'); await shows(page, RED, 'the drawing is in the preview'); await to(page, 'Undo'); await sleep(300); await to(page, 'Undo');
    await until(() => (graphics(page).length === 0 && texts(page).length === 0) || [graphics(page).length, texts(page).length], 'both steps undone');
    await to(page, 'Advanced'); await page.locator('body').click({ position: { x: 700, y: 300 } }); await page.keyboard.press('Control+Shift+z'); await sleep(300); await page.keyboard.press('Control+Shift+z');
    await page.locator('.video-text').waitFor(); await page.locator('.video-generated-canvas').waitFor();
    // An AI Director edit is started in Advanced and finishes in Simple.
    page.ai.edit = () => [TITLE]; await page.getByTitle('AI Director', { exact: true }).click(); await page.locator('#ai-prompt').fill('Add a title Hello'); await create(page).click(); await page.getByText(/^Cancel · /).waitFor();
    await to(page, 'Simple'); await until(() => texts(page).some((t) => t.text === 'Hello') || texts(page), 'the edit was applied'); assert.equal(page.ai.edits.length, 1);
    await page.getByRole('button', { name: 'Pause' }).waitFor(); await page.getByRole('button', { name: 'Pause' }).click();
    // The same moment stays in view, and the choice survives a reload.
    const at = await page.getByText(/ \/ /).innerText(); await to(page, 'Advanced'); await sleep(600); assert.equal(await page.locator('.player-time-display').innerText(), at, 'same moment');
    await until(() => !!page.url().match(/project=p1/) || page.url(), 'saved'); await page.reload(); await page.getByTitle('Shapes', { exact: true }).waitFor(); await to(page, 'Simple');
    { // Plain words while the video is made, and Cancel really stops it.
      // Inside the page, because a short film is finished before a click from outside arrives.
      let came = 0; const note = () => came++; page.on('download', note);
      await page.evaluate(() => { window.said = []; const look = new MutationObserver(() => { const stop = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel'); if (!stop) return; window.said.push(stop.closest('.fixed').innerText); if (window.said.length > 1) { look.disconnect(); stop.click(); } }); look.observe(document.body, { childList: true, subtree: true, characterData: true }); });
      await page.getByRole('button', { name: 'Export', exact: true }).click(); await until(() => page.evaluate(() => window.said.length > 1), 'the words of the export'); const said = (await page.evaluate(() => window.said)).join(' ');
      assert.match(said, /(Getting ready|Making your video|Almost done)…/); assert.doesNotMatch(said, /render|encod|frame|sample|shader|codec/i, 'no technical words');
      await page.getByText(/^(Getting ready|Making your video|Almost done)…$/).first().waitFor({ state: 'detached' }); await page.waitForTimeout(2500); assert.equal(came, 0, 'a stopped export gives no file'); page.off('download', note);
    }
    const wait = page.waitForEvent('download', { timeout: 90000 }); await page.getByRole('button', { name: 'Export', exact: true }).click(); await (await wait).saveAs(`${out}/export.mp4`); await page.getByRole('button', { name: 'Close' }).click();
    await page.reload(); await box(page).waitFor(); await page.screenshot({ path: `${out}/simple.png` }); assert.deepEqual(page.errors, []);
  }), section('live', async () => {
    const page = await open({ host: base.replace('localhost', 'clipflow.test') }); await page.getByTitle('Shapes', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Simple', exact: true }).count(), 0); assert.equal(await box(page).count(), 0);
    await page.goto(base.replace('localhost', 'clipflow.test') + '/editor'); await page.getByText('Empty project').waitFor(); await sleep(500); assert.equal(await page.getByLabel('Describe your video').count(), 0, 'no prompt box on the start page');
  }), section('once', async () => {
    // A movement with a beginning and an end. Red says how far it is: 20 at the beginning, 220 at the end.
    const page = await open(), { ai, store } = page, trip = (once) => `${once ? `// once: ${once}\n` : ''}function draw(ctx,t,w,h){ctx.fillStyle='rgb('+Math.round(20+200*t/${once || 3})+',60,90)';ctx.fillRect(0,0,w,h);}`;
    const red = async () => +(await colour(page) ?? '-1').split(',')[0], sees = (want, what) => until(async () => { const r = await red(); return Math.abs(r - want) < 8 || r; }, what);
    const seek = async (part) => { const b = await page.getByTitle('Seek', { exact: true }).boundingBox(); await page.mouse.click(b.x + b.width * part, b.y + b.height / 2); };
    ai.drawing = (path, body) => (path === '' ? { json: { code: trip(body.once), apiCalls: 1 } } : path === '/refine' ? { json: { code: trip(body.once ?? 8), changes: ['x'], apiCalls: 1 } } : undefined);
    ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the trip', text: 'a camera that flies in and then turns', movement: 'once', seconds: 8 }] });
    await say(page, 'a camera that flies in and then turns'); await page.getByText('Drew the trip').waitFor(); await until(() => ai.calls.map((c) => c.body.once).join() === '8,8' || ai.calls.map((c) => c.body.once), 'writer and reviewer know the length');
    await until(() => graphics(page).length === 1 || graphics(page), 'saved'); const g = graphics(page)[0]; assert.deepEqual([g.startTime, g.endTime, g.periodSeconds], [0, 8, 8]);
    await page.getByRole('button', { name: 'Pause' }).click({ timeout: 3000 }).catch(() => {}); // it may have ended already
    for (const part of [0.25, 0.5, 0.9]) { await seek(part); await sees(20 + 200 * part, `at ${part} of the trip`); }
    // The exported video shows the same one movement.
    const wait = page.waitForEvent('download', { timeout: 90000 }); await page.getByRole('button', { name: 'Export', exact: true }).click(); await (await wait).saveAs(`${out}/once.mp4`); await page.getByRole('button', { name: 'Close' }).click();
    const px = (t) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', `${out}/once.mp4`, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])[0];
    for (const t of [0.5, 2, 4, 5, 7.5]) assert.ok(Math.abs(px(t) - (20 + 200 * t / 8)) < 12, `export at ${t}: ${px(t)}`);
    // Shorter at the left cuts the beginning; at the right the end. The rest stays where it was.
    await to(page, 'Advanced'); const row = page.locator('.video-generated-canvas'); await row.waitFor(); await sleep(500);
    const pull = async (side, by) => { const b = await row.boundingBox(), x = side === 'left' ? b.x + 3 : b.x + b.width - 3; await page.mouse.move(x, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(x + by * b.width, b.y + b.height / 2, { steps: 6 }); await page.mouse.up(); };
    await pull('left', 0.25); await until(() => Math.abs((graphics(page)[0].movementStart ?? 0) - 2) < 0.2 || graphics(page)[0], 'the beginning is cut');
    const cut = graphics(page)[0]; assert.ok(Math.abs(cut.startTime - cut.movementStart) < 0.01); assert.equal(cut.endTime, 8);
    await pull('right', -1 / 6); await until(() => Math.abs(graphics(page)[0].endTime - 7) < 0.2 || graphics(page)[0], 'the end is cut'); assert.equal(graphics(page)[0].movementStart, cut.movementStart);
    await to(page, 'Simple'); await box(page).waitFor(); await seek(4 / graphics(page)[0].endTime); await sees(120, 'the middle has not shifted');
    // A change keeps the length; "longer" holds the last picture and says so; "repeat" makes it a loop again.
    const plan = (step) => { ai.plan = (b) => ({ steps: [{ what: 'the trip', text: 'do it', layer: b.layers[0].ref, ...step }] }); }; ai.calls.length = 0;
    plan({ kind: 'change', doing: 'change' }); await say(page, 'bluer'); await page.getByText('Changed the trip').first().waitFor(); assert.ok(ai.calls[0].path === '/refine' && !('once' in ai.calls[0].body)); await until(() => Math.abs(graphics(page)[0].movementStart - cut.movementStart) < 0.01 || graphics(page)[0], 'the cut stays');
    plan({ kind: 'edit', doing: 'move', seconds: 12 }); await say(page, '12 seconds long'); await page.getByText('After that its last picture stays.', { exact: false }).waitFor();
    await until(() => graphics(page)[0].endTime > 13 || graphics(page)[0], 'longer'); await seek(0.95); await sees(220, 'the last picture stays');
    plan({ kind: 'change', doing: 'change', movement: 'loop' }); ai.drawing = (path) => (path === '/refine' ? { json: { code: trip(), changes: ['x'], apiCalls: 1 } } : undefined); ai.calls.length = 0;
    await say(page, 'let it repeat'); await until(() => (graphics(page)[0].periodSeconds === 3 && !('movementStart' in graphics(page)[0])) || graphics(page)[0], 'a loop again'); assert.equal(ai.calls[0].body.once, 0);
    await to(page, 'Undo'); await until(() => graphics(page)[0].code.startsWith('// once: 8') || graphics(page)[0].code, 'one undo brings the trip back'); assert.ok(Math.abs(graphics(page)[0].movementStart - cut.movementStart) < 0.01);
    await page.reload(); await box(page).waitFor(); await seek(0.95); await sees(220, 'the same after a reload'); assert.deepEqual(page.errors, []);
  }), section('making', async () => {
    // The animation while the AI works. `ticks` counts its pictures (each begins with one clearRect; a picture can have two layers), `cost` the milliseconds they take.
    const page = await open({ prepare: () => { window.ticks = 0; window.cost = 0; const real = CanvasRenderingContext2D.prototype.clearRect; CanvasRenderingContext2D.prototype.clearRect = function (...a) { if (this.canvas.closest?.('[data-making]')) window.ticks++; return real.apply(this, a); }; } }), { ai } = page, shown = page.locator('[data-making]');
    const seen = () => page.evaluate(() => { const c = document.querySelector('[data-making] canvas'); if (!c) return null; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = [0, 0, 0, 0]; for (let i = 0; i < d.length; i++) n[i % 4] += d[i]; return n.map((v) => Math.round(v / (d.length / 4))); }), ticks = async (ms) => { const a = await page.evaluate(() => window.ticks); await sleep(ms); return (await page.evaluate(() => window.ticks)) - a; };
    const GREEN = ['#123a1c', '#2f8f45', '#a5d86a'], SAND = ['#1d5f8a', '#58b7d6', '#f2d9a0']; let release; const held = () => new Promise((r) => { release = r; }); let hold = held();
    ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball rolling', colors: GREEN }] }); ai.delay = 700; const wait = async (path) => { if (path !== '/review') await hold; }; await page.route('**/api/ai/graphics-agent**', async (r) => { await wait(new URL(r.request().url()).pathname.replace('/api/ai/graphics-agent', '')); await r.fallback(); });
    await say(page, 'a ball rolling'); await shown.getByText('Reading your words').waitFor({ timeout: 600 }); await shown.getByText('Planning the scene').waitFor(); await sleep(300);
    const green = await seen(); assert.ok(green[1] > green[2] * 1.4 && green[3] === 255, 'the colours of the plan: ' + green); assert.ok(!/%/.test(await page.locator('body').innerText())); await page.screenshot({ path: `${out}/making-1.png` });
    const box1 = await shown.boundingBox(), video = await page.evaluate(() => { const r = [...document.querySelectorAll('canvas')].find((c) => c.width === 1280).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }); [box1.x, box1.y, box1.width, box1.height].forEach((v, i) => assert.ok(Math.abs(v - video[i]) < 2, 'exactly over the video'));
    const rate = await ticks(2000); assert.ok(rate >= 7 && rate <= 23, 'about 10 a second: ' + rate); await sleep(3800); await page.screenshot({ path: `${out}/making-2.png` });
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); }); assert.ok(await ticks(800) <= 1, 'nothing while the page is hidden');
    await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); }); assert.ok(await ticks(800) >= 3, 'it goes on');
    release(); await page.locator('[data-making=end]').waitFor(); await sleep(350); await page.screenshot({ path: `${out}/making-3.png` }); await shown.waitFor({ state: 'detached' }); await shows(page, RED, 'the real picture'); assert.equal(await ticks(500), 0, 'nothing is left running'); await page.getByText('Drew the ball').waitFor();
    // A change: over the old picture, which stays visible.
    hold = held(); ai.plan = (b) => ({ steps: [{ kind: 'change', doing: 'change', what: 'the ball', text: 'make it blue', layer: b.layers[0].ref, colors: SAND }] }); await say(page, 'make it blue'); await shown.waitFor(); await sleep(900); const over = await seen(); assert.ok(over[3] > 50 && over[3] < 200, 'the old picture can be seen: ' + over); await page.screenshot({ path: `${out}/making-4.png` });
    release(); await shows(page, BLUE, 'changed'); await shown.waitFor({ state: 'detached' }); await page.getByText('Changed the ball').waitFor();
    // Cancel ends it. A title has no such animation.
    hold = held(); ai.plan = () => ({ steps: [{ kind: 'draw', what: 'a second ball', text: 'another' }] }); await say(page, 'another'); await shown.waitFor(); await page.getByRole('button', { name: 'Cancel' }).click(); await shown.waitFor({ state: 'detached' }); release(); await create(page).waitFor();
    ai.plan = () => ({ steps: [{ kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello"', words: 'Hello' }] }); ai.edit = () => [TITLE]; const before = await page.evaluate(() => window.ticks); await say(page, 'title Hello'); await page.getByText('Added the title').waitFor(); assert.equal(await page.evaluate(() => window.ticks), before);
    // Reduced motion: one still picture.
    await page.emulateMedia({ reducedMotion: 'reduce' }); hold = held(); ai.plan = () => ({ steps: [{ kind: 'draw', what: 'a third ball', text: 'another', colors: SAND }] }); await say(page, 'one more'); await shown.getByText('Planning the scene').waitFor(); await sleep(400); assert.ok((await seen())[3] > 50); assert.equal(await ticks(1200), 0, 'nothing moves'); release(); await shown.waitFor({ state: 'detached' });
    assert.deepEqual(page.errors, []);
  }), section('end', async () => {
    // Played to the end: the preview goes back to 0:00 and shows the first picture, not the last one. Play after a jump goes on from there.
    const page = await open(), { ai } = page, red = async () => +(await colour(page) ?? '-1').split(',')[0];
    ai.drawing = (path, body) => (path === '' ? { json: { code: `// once: ${body.once}\nfunction draw(ctx,t,w,h){ctx.fillStyle='rgb('+Math.round(20+200*t/${body.once ?? 3})+',60,90)';ctx.fillRect(0,0,w,h);}`, apiCalls: 1 } } : undefined); ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the trip', text: 'a trip', movement: 'once', seconds: 3 }] });
    await say(page, 'a trip'); await page.getByText('Drew the trip').waitFor();
    for (let i = 0; i < 3; i++) {
      if (i) await page.getByRole('button', { name: 'Play', exact: true }).click(); let most = 0; await until(async () => { most = Math.max(most, await red()); return (most > 170 && await page.getByRole('button', { name: 'Play', exact: true }).count() === 1) || most; }, 'played to the end');
      await sleep(700); assert.match(await page.getByText(/ \/ /).innerText(), /^0?0:00/); const now = await red(); assert.ok(Math.abs(now - 20) < 8, `the first picture at 0:00, not ${now}`);
    }
    const b = await page.getByTitle('Seek', { exact: true }).boundingBox(); await page.mouse.click(b.x + b.width * 0.5, b.y + b.height / 2); await until(async () => Math.abs(await red() - 120) < 12 || red(), 'the middle'); await page.getByRole('button', { name: 'Play', exact: true }).click(); await sleep(250); assert.ok(await red() > 100, 'goes on from the middle'); assert.deepEqual(page.errors, []);
  }), section('again', async () => {
    // The AI's answers for a title are refused: first twice, then always. Nothing is ever applied twice.
    const page = await open(), { ai } = page, BAD = { ...TITLE, values: { ...TITLE.values, textColor: 'white' } }, NOTITLE = { action: 'add', layer: 'shape', values: { kind: 'rect', x: 0, y: 0, width: 100, height: 100, fill: '#123456' } }; let answers = [BAD, BAD, TITLE];
    ai.plan = () => ({ steps: [{ kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello" at the bottom', words: 'Hello' }] }); ai.edit = () => [answers.shift()];
    await say(page, 'add the title Hello at the bottom'); await page.getByText('Added the title').waitFor(); assert.equal(ai.edits.length, 3); await until(() => texts(page).length === 1 || texts(page).length, 'one title'); assert.equal(await page.getByRole('alert').filter({ hasText: /./ }).count(), 0, 'no error was shown');
    await sleep(1500); assert.equal(texts(page).length, 1); await to(page, 'Undo'); await until(() => texts(page).length === 0 || texts(page).length, 'one Undo takes all of it back');
    // An answer without the title is corrected as well, and its box is never applied.
    answers = [NOTITLE, TITLE]; ai.edits.length = 0; await say(page, 'add the title Hello at the bottom'); await until(() => texts(page).length === 1 || texts(page).length, 'the title'); assert.equal(ai.edits.length, 2); assert.equal((page.store.json.shapes ?? []).length, 0);
    await to(page, 'Undo'); await until(() => texts(page).length === 0 || texts(page).length, 'undone');
    answers = [BAD, BAD, BAD, TITLE]; ai.edits.length = 0; await say(page, 'add the title Hello at the bottom'); const retry = page.getByRole('button', { name: 'Try again' }); await retry.waitFor(); assert.equal(ai.edits.length, 3); assert.equal(texts(page).length, 0);
    await retry.click(); await until(() => texts(page).length === 1 || texts(page).length, 'by hand'); assert.equal(ai.edits.length, 4); await sleep(1500); assert.equal(texts(page).length, 1); assert.deepEqual(page.errors, []);
  }), section('screens', async () => {
    // The preview is as large as the screen allows: the list stands beside it on wide screens and below it on a phone held upright.
    for (const [width, height, least, side] of [[1366, 600, 800, true], [1440, 900, 1030, true], [1920, 1080, 1270, true], [863, 360, 380, true], [412, 839, 390, false], [820, 1180, 790, false]]) {
      const page = await open({ device: { viewport: { width, height } } }), name = `${width}x${height}`; await box(page).waitFor(); await sleep(400);
      const view = await page.locator('.preview-stage > div').first().boundingBox(), words = await box(page).boundingBox(), play = await page.getByRole('button', { name: 'Play', exact: true }).boundingBox(), go = await create(page).boundingBox();
      assert.ok(view.width >= least, `${name}: ${view.width} wide`); assert.equal(words.x >= view.x + view.width, side, `${name}: the box is ${side ? 'beside' : 'below'}`);
      for (const b of [view, words, play, go]) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= width + .5 && b.y + b.height <= height + .5, `${name}: everything fits ${JSON.stringify(b)}`);
      assert.ok(words.width > 200, `${name}: room to write`); await page.screenshot({ path: `${out}/screen-${name}.png` }); assert.deepEqual(page.errors, []); await page.context().close();
    }
  }), section('phone', async () => {
    const page = await open({ device: devices['Pixel 7'] }); await box(page).waitFor(); const { width, height } = page.viewportSize();
    for (const what of [box(page), create(page), ...['Play', 'Undo', 'Export', 'Advanced'].map((name) => page.getByRole('button', { name, exact: true }))]) { const b = await what.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= height, 'everything fits on the screen'); }
    await say(page, 'a ball rolling'); await shows(page, RED, 'drawn on the phone'); await page.screenshot({ path: `${out}/phone.png` });
    await to(page, 'Advanced'); await page.getByLabel('Expand timeline').waitFor(); await page.locator('.video-generated-canvas').waitFor(); await to(page, 'Simple'); await box(page).waitFor(); assert.deepEqual(page.errors, []);
  }), section('box', async () => {
    const page = await open(), { ai } = page, list = page.getByRole('list', { name: 'What you asked for' });
    // Two steps from one sentence. The drawing comes first, the title lies in front of it, each is one undo step.
    const size = () => page.locator('.preview-stage').boundingBox().then((b) => `${b.width}x${b.height}`), before = await size();
    ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball rolling' }, { kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello" at the top' }] }); ai.edit = () => [TITLE]; ai.delay = 500;
    await say(page, 'a ball rolling, with the title Hello on top'); await page.getByText('Drawing the ball, step 1 of 2').waitFor(); assert.equal(await size(), before, 'the preview keeps its size while the AI works'); await page.screenshot({ path: `${out}/box-working.png` }); await page.getByText('Adding the title, step 2 of 2').waitFor(); await page.getByText('Added the title').waitFor();
    assert.equal(await box(page).inputValue(), '', 'the box is empty again'); assert.equal(ai.calls[0].body.prompt, 'a ball rolling'); assert.equal(ai.edits[0].prompt, 'Add something new: the title.\nDetails: Add the title "Hello" at the top'); assert.equal(ai.edits[0].fullRequest, 'a ball rolling, with the title Hello on top'); assert.equal(ai.edits[0].model, 'gemini::gemini-3.5-flash-lite');
    await until(() => (texts(page).length === 1 && graphics(page).length === 1) || [texts(page).length, graphics(page).length], 'both saved'); assert.ok(texts(page)[0].zIndex < graphics(page)[0].zIndex, 'the title is in front of the drawing'); assert.equal(graphics(page)[0].endTime, 6);
    assert.ok(!/gemini|gpt|qwen/i.test(await page.locator('body').innerText()), 'no model names'); await page.screenshot({ path: `${out}/box-done.png` });
    // Going on with "it" and "bigger": the planner hears what came before; the same layers change.
    ai.plan = (r) => ({ steps: [{ kind: 'change', what: 'the ball', text: 'make it blue', layer: r.layers.find((l) => l.kind === 'drawing').ref }] }); await say(page, 'make it blue'); await page.getByText('Changed the ball').waitFor();
    assert.deepEqual(ai.asked[1].history, [{ said: 'a ball rolling, with the title Hello on top', layers: ['drawing1', 'text1'] }]); assert.deepEqual(ai.asked[1].layers.map((l) => [l.ref, l.name]), [['drawing1', 'a ball rolling'], ['text1', 'Hello']]); await shows(page, BLUE, 'blue now');
    ai.plan = () => ({ steps: [{ kind: 'edit', what: 'the title', text: 'Make the title bigger', layer: 'text1' }, { kind: 'edit', doing: 'change', what: 'the ball', text: 'show it for 9 seconds', layer: 'drawing1', seconds: 9 }] }); ai.edit = (i) => [{ action: 'update', layer: 'text', targetId: i.selectedIds[0], values: { fontSize: 90, height: 120 } }];
    await say(page, 'title bigger, and show the ball longer'); await until(() => (texts(page)[0]?.fontSize === 90 && graphics(page)[0]?.endTime === 9) || [texts(page)[0]?.fontSize, graphics(page)[0]?.endTime], 'both changed'); assert.equal(graphics(page).length, 1);
    await page.getByRole('button', { name: 'Cancel' }).waitFor({ state: 'detached' });
    // Undo takes back one step at a time, in order.
    const now = () => [texts(page)[0]?.fontSize, graphics(page)[0]?.endTime, graphics(page)[0]?.code.includes(BLUE)].join();
    for (const [want, what] of [['90,6,true', 'length'], ['60,6,true', 'title size'], ['60,6,false', 'colour'], [',6,false', 'title'], [',,', 'drawing']]) { await to(page, 'Undo'); await until(() => now() === want || now(), `undo the ${what}`); if (what === 'title size') { await until(async () => await list.getByText('Undone', { exact: false }).count() === 2 || list.innerText(), 'exactly the two undone steps are marked'); await page.screenshot({ path: `${out}/undone.png` }); } }
    assert.equal(await size(), before, 'the preview keeps its size when the list grows'); assert.equal(await list.getByText('Undone').count(), 5);
    // Redo takes the marks away again. What is undone is not "done" for the planner.
    await page.locator('.preview-stage').click({ position: { x: 5, y: 5 } }); for (let i = 0; i < 2; i++) { await page.keyboard.press('Control+Shift+z'); await sleep(200); } await until(async () => await list.getByText('Undone').count() === 3 || list.innerText(), 'redo clears the marks');
    ai.plan = () => ({ steps: [], say: 'Choose a photo first.' }); await say(page, 'and now?'); await page.getByText('Choose a photo first.').waitFor(); assert.deepEqual(ai.asked.at(-1).history.map((h) => [h.layers.length, h.notDone]), [[2, undefined], [0, ['the ball']], [0, ['the title', 'the ball']]]);
    assert.equal(await list.getByRole('listitem').count() > 5, true); assert.deepEqual(page.errors, []);
  }), section('ask', async () => {
    const page = await open(), { ai } = page; let n = 0; ai.drawing = (path) => (path === '' ? { json: { code: ball(n++ ? '40,160,60' : RED), apiCalls: 1 } } : undefined);
    ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a red ball' }, { kind: 'draw', what: 'the other ball', text: 'a green ball' }] }); await say(page, 'two balls'); await page.getByText('Drew the other ball').waitFor(); assert.equal(ai.calls.filter((c) => c.path === '')[1].body.background, 'none', 'the second must not cover the first');
    ai.plan = () => ({ steps: [{ kind: 'change', what: '', text: 'make it blue', among: ['drawing1', 'drawing2'], ask: 'Which ball do you mean?' }] }); await say(page, 'make it blue');
    const group = page.getByRole('group', { name: 'Which ball do you mean?' }); await group.waitFor(); assert.deepEqual(await group.getByRole('button').allInnerTexts(), ['a red ball', 'a green ball']); await page.screenshot({ path: `${out}/ask.png` });
    await group.getByRole('button', { name: 'a green ball' }).click(); await page.getByText('Changed the drawing').waitFor(); await until(() => graphics(page).map((g) => g.code.includes(BLUE)).join() === 'false,true' || graphics(page).map((g) => g.code.slice(0, 80)), 'only the chosen one changed'); assert.equal(ai.asked.length, 2, 'the answer needs no new plan');
    ai.plan = () => ({ steps: [{ kind: 'edit', doing: 'remove', what: 'the red ball', text: 'remove it', layer: 'drawing1' }] }); await say(page, 'remove the red ball'); await page.getByText('Removed the red ball').waitFor(); await until(() => graphics(page).length === 1 || graphics(page).length, 'removed'); assert.deepEqual(page.errors, []);
  }), section('trouble', async () => {
    const page = await open(), { ai } = page, words = 'a ball rolling, with the title Hello on top', alert = page.locator('main').getByRole('alert');
    for (const [reply, text] of [[{ steps: [{ kind: 'dance' }] }, /did not understand/], [{ status: 429, json: { code: 'rate_limit', error: 'Gemini request failed (HTTP 429).' } }, /models are busy/], [{ steps: [], say: 'Choose a photo first.' }, /Choose a photo first/]]) { ai.plan = () => reply; await say(page, words); await alert.filter({ hasText: text }).waitFor(); assert.equal(await box(page).inputValue(), words, 'the words stay'); }
    // The second step fails: the first stays, and only the second is tried again.
    ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball' }, { kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello"' }] }); ai.edit = () => ({ status: 429, body: 'gemini-3.5-flash-lite request failed (HTTP 429).' });
    await say(page, words); await alert.filter({ hasText: 'models are busy' }).waitFor(); assert.ok(!/gemini/i.test(await page.locator('body').innerText())); await until(() => graphics(page).length === 1 || graphics(page).length, 'the drawing stays'); await page.screenshot({ path: `${out}/failed-step.png` });
    ai.edit = () => [TITLE]; await page.getByRole('button', { name: 'Try again' }).click(); await page.getByText('Added the title').waitFor(); assert.equal(ai.calls.filter((c) => c.path === '').length, 1, 'the drawing was not made again');
    // Cancel in the middle of a drawing, then go on.
    ai.delay = 1500; ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the second ball', text: 'another ball' }] }); await say(page, 'another ball'); await page.getByText('Drawing the second ball', { exact: true }).first().waitFor(); await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByText('Drawing the second ball: stopped').waitFor(); await sleep(2500); assert.equal(await page.getByRole('button', { name: 'Cancel' }).count(), 0); ai.delay = 100; await page.getByRole('button', { name: 'Go on' }).click(); await page.getByText('Drew the second ball').waitFor(); await until(() => graphics(page).length === 2 || graphics(page).length, 'exactly two drawings'); assert.deepEqual(page.errors, []);
  }), section('busy', async () => {
    const page = await open(), { ai } = page, status = page.locator('main').getByText('The AI is busy, trying again'), wait503 = { status: 502, json: { code: 'provider_request', error: 'gemini request failed (HTTP 503). Check model and structured-output compatibility.' } }, alert = page.locator('main').getByRole('alert');
    const names = [...MODELS, { name: 'openrouter::a/b:free', size: 0 }]; await page.route('**/api/ai/director', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { models: names } }) : r.fallback()));
    // Planner: busy twice, then a backup. AI Director: the same, in the same request.
    ai.plan = (b) => (b.backup ? { steps: [{ kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello"', words: 'Hello' }] } : wait503); const models = [];
    ai.edit = () => { models.push(ai.edits.at(-1).model); return models.length < 3 ? { status: 200, contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'error', message: 'gemini request failed (HTTP 503). Your scene was not changed.' }) + '\n' } : [TITLE]; };
    await say(page, 'title Hello'); await status.waitFor(); assert.equal(await alert.count(), 0); assert.ok(!/gemini|503|openrouter/i.test(await page.locator('body').innerText())); await page.screenshot({ path: `${out}/busy.png` });
    await page.getByText('Added the title').waitFor(); assert.deepEqual(ai.asked.map((b) => b.backup ?? 0), [0, 0, 1]); assert.deepEqual(models, ['gemini::gemini-3.5-flash-lite', 'gemini::gemini-3.5-flash-lite', 'openrouter::a/b:free']);
    // For some minutes the backups are asked first, without waiting; then everything is asked as usual again.
    await say(page, 'title Hello'); await until(() => ai.asked.length === 4 && models.length === 4 || [ai.asked.length, models.length], 'asked once each'); assert.deepEqual([ai.asked.at(-1).backup, models.at(-1)], [1, 'openrouter::a/b:free']); await create(page).waitFor(); await page.evaluate(() => localStorage.removeItem('clipflow:ai-resting'));
    // Cancel while it waits, for the planner and for a step. Nothing is asked afterwards.
    ai.plan = () => wait503; await say(page, 'blue title'); await status.waitFor(); await page.getByRole('button', { name: 'Cancel' }).click(); await create(page).waitFor(); await sleep(3000); assert.equal(ai.asked.length, 5); assert.equal(await box(page).inputValue(), 'blue title'); assert.equal(await alert.count(), 0);
    models.length = 0; ai.plan = () => ({ steps: [{ kind: 'edit', what: 'the title', text: 'Make it blue', layer: 'text1' }] }); await create(page).click(); await status.waitFor(); await page.getByRole('button', { name: 'Cancel' }).click(); await page.getByText('Changing the title: stopped').waitFor(); await sleep(3000); assert.equal(models.length, 1); assert.deepEqual(page.errors, []);
  }), section('lost', async () => {
    // From the start page, and nobody can plan it: words, files and shape stay, also after a reload, as a guest and signed in.
    const logo = await media('lost-logo.png', '-f', 'lavfi', '-i', 'color=c=0x2020e0:s=600x400', '-frames:v', '1'), busy = { status: 429, json: { code: 'rate_limit', error: 'Daily free limit' } }, words = 'a ball rolling, with my logo';
    const alert = (page) => page.locator('main').getByRole('alert').filter({ hasText: 'free limit is used up' }), start = (page) => page.getByLabel('Describe your video');
    const go = async (page, files) => { await start(page).waitFor(); if (files) { await pick(page, files); await page.getByLabel('Your files').getByText('lost-logo.png').waitFor(); } await start(page).fill(words); await page.getByRole('radio', { name: 'Tall' }).click(); await page.getByRole('button', { name: 'Start', exact: true }).click(); };
    // Only words: there is no project yet, so the start page comes back with them.
    const page = await open({ url: base + '/editor' }); page.ai.plan = () => busy; await go(page); await alert(page).waitFor(); assert.equal(await box(page).inputValue(), words); assert.ok(await create(page).isEnabled()); await page.screenshot({ path: `${out}/lost.png` });
    await box(page).fill(words + '!'); await page.reload(); await until(async () => await start(page).inputValue() === words + '!' || start(page).inputValue(), 'the changed words are back'); assert.equal(await page.getByRole('radio', { name: 'Tall' }).getAttribute('aria-checked'), 'true');
    page.ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball' }] }); await page.getByRole('button', { name: 'Start', exact: true }).click(); await page.getByText('Drew the ball').waitFor(); assert.equal(await box(page).inputValue(), ''); await page.goto(base + '/editor'); await start(page).waitFor(); await sleep(800); assert.equal(await start(page).inputValue(), '', 'a request that worked does not come back');
    // With a file and an account the project is saved: the reload opens it, with the words in the box and the picture in the video.
    const own = await open({ url: base + '/editor' }); own.ai.plan = () => busy; await go(own, [logo]); await alert(own).waitFor(); assert.equal(await box(own).inputValue(), words); await own.getByText('“lost-logo.png”').waitFor(); await until(() => own.store.json?.images?.length === 1 || own.store.json, 'saved'); await sleep(500); await own.screenshot({ path: `${out}/lost-files.png` });
    await own.reload(); await box(own).waitFor(); await until(async () => await box(own).inputValue() === words || box(own).inputValue(), 'the words are back'); await own.getByText('“lost-logo.png”').waitFor(); own.ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball' }] }); await create(own).click(); await own.getByText('Drew the ball').waitFor(); assert.equal(own.ai.asked.at(-1).layers[0].name, 'lost-logo.png'); assert.equal(await box(own).inputValue(), '');
    // A guest has no saved project: the start page keeps the file itself.
    const guest = await open({ url: 'about:blank' }); await guest.route('**/api/auth/me', (r) => r.fulfill({ json: { user: null } })); await guest.addInitScript(() => { try { sessionStorage.setItem('clipflow-guest-start-ack', '1'); } catch { /* the drawing sandbox */ } }); await guest.goto(base + '/editor'); guest.ai.plan = () => busy; await go(guest, [logo]); await alert(guest).waitFor();
    await guest.reload(); await guest.getByLabel('Your files').getByText('lost-logo.png').waitFor(); assert.equal(await start(guest).inputValue(), words); guest.ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball' }] }); await guest.getByRole('button', { name: 'Start', exact: true }).click(); await guest.getByText('Drew the ball').waitFor(); assert.equal(guest.ai.asked.at(-1).layers[0].name, 'lost-logo.png'); for (const p of [page, own, guest]) assert.deepEqual(p.errors, []);
  }), section('room', async () => {
    // From the start page with every project used, on a computer and a phone: the question comes before the planner is asked.
    for (const device of [undefined, { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true }]) {
      const page = await open({ url: 'about:blank', ...(device ? { device } : {}) }); let ids = ['a', 'b', 'c'], saves = 0; const removed = [];
      await page.route(/\/api\/projects(\/\w+)?$/, (r) => {
        const m = r.request().method(), id = r.request().url().split('/projects/')[1], row = (id) => ({ id, name: `Old ${id}`, aspect_ratio: '16:9', updated_at: '2026-12-30T10:00:00Z' });
        if (m === 'DELETE') { removed.push(id); ids = ids.filter((i) => i !== id); return r.fulfill({ json: { ok: true } }); }
        if (m === 'POST') { saves++; if (ids.length >= 3) return r.fulfill({ status: 403, json: { error: 'limit' } }); ids.push('p1'); }
        if (m === 'POST' || m === 'PUT') return r.fulfill({ json: { project: row('p1') } });
        return r.fulfill({ json: { projects: ids.map(row), limit: 3 } });
      });
      await page.goto(base + '/editor'); await page.getByText('Old a').waitFor(); await page.getByLabel('Describe your video').fill('a ball rolling'); await page.getByRole('button', { name: 'Start', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: /no room to save/ }); await dialog.waitFor(); await page.waitForTimeout(400); assert.equal(page.ai.asked.length, 0); await page.screenshot({ path: `${out}/room${device ? '-phone' : ''}.png` });
      if (device) { await dialog.getByRole('button', { name: 'Continue without saving' }).click(); await shows(page, RED, 'the work starts, unsaved'); await page.getByText('Not saved: project limit').waitFor(); assert.deepEqual(removed, []); assert.ok(saves > 0); }
      else {
        await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); assert.equal(await box(page).inputValue(), 'a ball rolling'); assert.equal(page.ai.asked.length, 0);
        await create(page).click(); await dialog.getByRole('button', { name: 'Delete Old b' }).click(); await dialog.getByRole('button', { name: 'Yes, delete it' }).click(); await shows(page, RED, 'the work starts'); await page.waitForURL(/project=p1/); assert.deepEqual(removed, ['b']);
      }
      assert.deepEqual(page.errors, []); await page.context().close();
    }
  }), section('titles', async () => {
    // Fake replies: the AI leaves the look out, as it is told to. The app gives it; preview and exported video show the same picture.
    const cases = [['16:9', 'title Grand Opening', 'Add the title "Grand Opening"', {}], ['9:16', 'neon title Grand Opening', 'Add the neon title "Grand Opening"', {}], ['1:1', 'typewriter title Grand Opening', 'Add the title "Grand Opening" like a typewriter', { textColor: '#FFD54A' }]];
    await Promise.all(cases.map(async ([ratio, words, text, values], n) => {
      const page = await open({ ratio }), { ai } = page, name = `${out}/title-${ratio.replace(':', 'x')}`; ai.plan = () => ({ steps: [{ kind: 'edit', doing: 'add', what: 'the title', text, words: 'Grand Opening' }] });
      ai.edit = () => [{ action: 'add', layer: 'text', values: { text: 'Grand Opening', ...values }, layout: { relativeTo: 'canvas', anchor: 'center' } }]; await say(page, words); await until(() => texts(page).length === 1 || texts(page).length, `title ${ratio}`);
      const t = texts(page)[0]; assert.equal(t.fontFamily, ['Space Grotesk', 'Space Grotesk', 'JetBrains Mono'][n]); assert.equal(t.animation, ['fadeInOut', 'fadeInOut', 'typewriter'][n]); if (n === 2) { assert.equal(t.textColor, '#FFD54A'); await page.getByText('Letters cannot appear one by one yet').first().waitFor(); }
      const pause = page.getByRole('button', { name: 'Pause', exact: true }); await sleep(1000); const play = page.getByRole('button', { name: 'Play', exact: true }); await play.click(); /* waits: a new title is played at once, to its end */ await pause.waitFor(); await sleep(2300); await pause.click(); await page.keyboard.press('Escape');
      const shot = await page.evaluate(() => { const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0]; return { w: c.width, h: c.height, url: c.toDataURL() }; }); await writeFile(`${name}-preview.png`, Buffer.from(shot.url.split(',')[1], 'base64'));
      const wait = page.waitForEvent('download', { timeout: 90000 }); await page.getByRole('button', { name: 'Export', exact: true }).click(); await (await wait).saveAs(`${name}.mp4`);
      const grey = (file, ...at) => execFileSync('ffmpeg', ['-v', 'error', ...at, '-i', file, '-frames:v', '1', '-vf', `scale=${shot.w}:${shot.h}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1e8 }), preview = grey(`${name}-preview.png`), film = grey(`${name}.mp4`, '-ss', '2.5');
      const seen = (d) => { let l = shot.w, r = 0, top = shot.h, b = 0; d.forEach((v, i) => { if (v > 120) { const x = i % shot.w, y = (i / shot.w) | 0; l = Math.min(l, x); r = Math.max(r, x); top = Math.min(top, y); b = Math.max(b, y); } }); return [l, r, top, b]; }, mean = (d) => d.reduce((a, v) => a + v, 0) / d.length;
      let far = 0; preview.forEach((v, i) => { far += Math.abs(v - film[i]); }); const a = seen(preview), b = seen(film), facts = JSON.stringify({ ratio, a, b, far: far / film.length, light: mean(film), w: shot.w, h: shot.h });
      assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 2) && far / film.length < 1.5, `preview and export: ${facts}`); assert.ok(a[0] > shot.w * .04 && a[1] < shot.w * .96 && a[1] - a[0] > shot.w * .3, `size and edges: ${facts}`);
      assert.ok(mean(grey(`${name}.mp4`, '-ss', '0.07')) < mean(film) * .6, 'fades in'); if (n < 2) assert.ok(mean(grey(`${name}.mp4`, '-ss', '4.9')) < mean(film) * .6, 'fades out'); assert.deepEqual(page.errors, []);
    }));
    // A title nobody gave a place keeps away from the main thing in every video shape; a place the user names wins.
    const THING = (y) => `function draw(ctx,t,w,h){const g=ctx.createLinearGradient(0,0,0,h);g.addColorStop(0,'#f2a65a');g.addColorStop(1,'#2b5d7d');ctx.fillStyle=g;ctx.fillRect(0,0,w,h);ctx.fillStyle='#2a1408';ctx.beginPath();ctx.moveTo(w*.5+8*Math.sin(t*2.0944),h*${y});ctx.lineTo(w*.68,h*(${y}+.5));ctx.lineTo(w*.32,h*(${y}+.5));ctx.fill();}`;
    await Promise.all([['top', .32, 'a boat on the sea with title Hello', (t) => t.textY < 130], ['bottom', .02, 'a boat on the sea with title Hello', (t) => t.textY > 480], ['wish', .32, 'a boat with title Hello in the middle', (t) => Math.abs(t.textY + t.height / 2 - 360) < 20]].map(async ([name, y, words, right]) => {
      const page = await open(), { ai } = page; ai.drawing = (path) => (path === '' ? { json: { code: THING(y), apiCalls: 1 } } : undefined);
      ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the boat', text: 'a boat' }, { kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello"', words: 'Hello', ...(name === 'wish' ? { position: 'middle' } : {}) }] });
      ai.edit = () => [{ action: 'add', layer: 'text', values: { text: 'Hello' }, layout: { relativeTo: 'canvas', anchor: 'center' } }]; await say(page, words); await until(() => texts(page).length === 1 || texts(page).length, 'title ' + name); await sleep(1200); await page.screenshot({ path: `${out}/calm-${name}.png` });
      assert.ok(right(texts(page)[0]), `${name}: ${texts(page)[0].textY}`); assert.deepEqual(page.errors, []); await page.close();
    }));
    // A project with a title added by hand: it stays exactly as it is, also when another title is added.
    const store = {}, first = await open({ store }); first.ai.plan = () => ({ steps: [{ kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello"', words: 'Hello' }] }); first.ai.edit = () => [TITLE]; await say(first, 'title Hello'); await until(() => texts(first).length === 1 || texts(first).length, 'first title'); await first.close();
    const hand = { ...store.json.texts[0], fontFamily: 'Arial', isBold: false, animation: 'none', textColor: 'white', shadowColor: 'transparent', shadowBlur: 0 }; store.json = { ...store.json, texts: [hand] };
    const again = await open({ store, resume: true }); await again.getByLabel('What should happen in your video?').waitFor({ timeout: 60000 }); await sleep(1500); again.ai.plan = first.ai.plan; again.ai.edit = () => [{ ...TITLE, values: { ...TITLE.values, text: 'New', textY: 500 } }]; await say(again, 'title New'); await until(() => texts(again).length === 2 || texts(again).length, 'second title');
    assert.deepEqual(texts(again).find((t) => t.id === hand.id), hand); assert.equal(texts(again).find((t) => t.id !== hand.id).fontFamily, 'Space Grotesk');
  }), section('beside', async () => {
    const page = await open(), { ai, store } = page, shapes = () => store.json?.shapes ?? [], BOX = '32,64,96', alert = page.locator('main').getByRole('alert');
    // The fake AI Director puts every box in a useless place, in front of everything: order, size and place must be mended.
    const shape = (more) => ({ action: 'add', layer: 'shape', values: { kind: 'rectangle', x: 5, y: 690, width: 40, height: 20, fill: '#204060', zIndex: -500, startTime: 0, endTime: 5, ...more } });
    const plan = (kind, place = 'behind') => (b) => ({ steps: [{ kind: 'edit', doing: 'add', what: 'a dark box', text: `Put a dark box ${place === 'behind' ? 'behind' : 'in front of'} it`, layer: b.layers.find((l) => l.kind === kind).ref, place }] });
    const put = async (words, count) => { await say(page, words); await until(() => shapes().length === count || [shapes().length], words); await page.getByRole('button', { name: 'Cancel' }).waitFor({ state: 'detached' }); return shapes().at(-1); };
    // Behind a title. (Its box is 400 wide; the word itself is narrower.)
    ai.plan = () => ({ steps: [{ kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello"', words: 'Hello' }] }); ai.edit = () => [{ ...TITLE, values: { ...TITLE.values, textAlign: 'center', textY: 100, startTime: 1, endTime: 4 } }]; await say(page, 'title Hello'); await until(() => texts(page).length === 1 || texts(page).length, 'title');
    ai.plan = plan('text'); ai.edit = () => [shape()]; const behind = await put('put a dark box behind the title', 1); assert.ok(behind.zIndex > texts(page)[0].zIndex, 'behind the title'); assert.ok(behind.width > 120 && behind.width < 330 && Math.abs(behind.x + behind.width / 2 - 640) < 12, JSON.stringify(behind)); assert.ok(behind.y < 112 && behind.y + behind.height > 145); assert.deepEqual([behind.startTime, behind.endTime], [1, 4]);
    // The letters lie in the middle of the box: the same border left and right, above and below, measured in the picture.
    await page.getByRole('button', { name: 'Play', exact: true }).click(); await sleep(2000); await page.getByRole('button', { name: 'Pause', exact: true }).click(); const inkOf = (b) => page.evaluate((b) => { const c = [...document.querySelectorAll('canvas')].find((c) => c.width === 1280 && c.height === 720), d = c.getContext('2d').getImageData(b.x, b.y, b.width, b.height).data; let l = b.width, t = b.height, r = 0, m = 0; for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) { const i = (y * b.width + x) * 4; if (d[i] > 150 && d[i + 1] > 150 && d[i + 2] < 90) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); m = Math.max(m, y); } } return { left: l, right: b.width - 1 - r, top: t, bottom: b.height - 1 - m }; }, b);
    await until(async () => (await inkOf(behind)).right < behind.width - 1 || inkOf(behind), 'the title is seen in its box'); const ink = await inkOf(behind); assert.ok(Math.abs(ink.top - ink.bottom) <= 3 && Math.abs(ink.left - ink.right) <= 6 && ink.top > 5, JSON.stringify(ink)); await page.screenshot({ path: `${out}/beside-title.png` });
    assert.match(ai.edits.at(-1).prompt, /a dark box, behind the existing layer of kind text named "Hello"/); assert.equal(ai.edits.at(-1).beside.place, 'behind'); assert.deepEqual(ai.edits.at(-1).selectedIds, []);
    // A drawing that fills everything hides whatever is behind it: say so. One without a background gets a box around what is painted.
    ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball' }] }); await say(page, 'a ball'); await page.getByText('Drew the ball').waitFor(); ai.plan = plan('drawing'); await say(page, 'a box behind the ball'); await alert.filter({ hasText: 'fills the whole video' }).waitFor(); assert.equal(shapes().length, 1);
    await to(page, 'Undo'); await until(() => graphics(page).length === 0 || graphics(page).length, 'undo'); ai.drawing = (path) => (path === '' ? { json: { code: "// cycle: 3\nfunction draw(ctx,t,w,h){ctx.fillStyle='rgb(200,40,40)';ctx.beginPath();ctx.arc(320+30*Math.sin(t*Math.PI*2/3),220,50,0,7);ctx.fill();}", apiCalls: 1 } } : undefined);
    ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the dot', text: 'a dot', background: 'none' }] }); await say(page, 'a dot'); await page.getByText('Drew the dot').waitFor(); ai.plan = plan('drawing'); const dot = await put('a box behind the dot', 2), d = graphics(page)[0];
    // Painted: x 240 to 400 and y 170 to 270 of 640x360, twice as large here.
    assert.ok(dot.x < 482 && dot.x > 420 && dot.x + dot.width > 798 && dot.x + dot.width < 860 && dot.y < 342 && dot.y > 280 && dot.y + dot.height > 538 && dot.y + dot.height < 600, JSON.stringify(dot)); assert.ok(dot.zIndex > d.zIndex); assert.ok(dot.zIndex > texts(page)[0].zIndex);
    await shows(page, BOX, 'y 40 is not the box').then(() => assert.fail('the box does not cover the top'), () => {}); await until(async () => { const c = await colour(page, Math.round(dot.x + 6), Math.round(dot.y + 6)); return near(c, BOX) || c; }, 'the box is seen around the dot'); await until(async () => near(await colour(page, 640, 440), RED) || colour(page, 640, 440), 'the dot is in front of the box'); await page.screenshot({ path: `${out}/beside.png` });
    // Behind and in front of a picture, and one Undo each.
    await pick(page, [await media('pic.png', '-f', 'lavfi', '-i', 'color=c=0x20a040:s=300x200', '-frames:v', '1')]); await until(() => store.json.images.length === 1 || store.json.images.length, 'picture'); const i = store.json.images[0], left = Math.round(i.imageX), top = Math.round(i.imageY), w = i.width * i.scaleX;
    ai.plan = plan('image'); const frame = await put('a box behind the picture', 3); assert.ok(frame.zIndex > i.zIndex && frame.zIndex < d.zIndex, 'between the picture and what was behind it'); await until(async () => near(await colour(page, left - 6, top + 40), BOX) || colour(page, left - 6, top + 40), 'a border around the picture'); assert.ok(near(await colour(page, left + 20, top + 20), '32,160,64'));
    ai.plan = plan('image', 'front'); ai.edit = () => [shape({ x: left + 10, y: top + 10, width: 40, height: 40 })]; const front = await put('a small box in front of the picture', 4); assert.ok(front.zIndex < i.zIndex); assert.deepEqual([front.x, front.width], [left + 10, 40]); await until(async () => near(await colour(page, left + 20, top + 20), BOX) || colour(page, left + 20, top + 20), 'in front'); assert.ok(w > 200); await page.screenshot({ path: `${out}/beside-picture.png` });
    for (const n of [3, 2]) { await to(page, 'Undo'); await until(() => shapes().length === n || shapes().length, 'one Undo each'); } assert.deepEqual(page.errors, []);
  }), section('kept', async () => {
    const page = await open(), { ai, store } = page, list = page.getByRole('list', { name: 'What you asked for' }), words = 'a ball rolling, with the title Hello on top', alert = page.locator('main').getByRole('alert');
    // The planner gives only the word to show, and the AI Director answers with a label instead of an edit.
    ai.plan = () => ({ steps: [{ kind: 'draw', doing: 'add', what: 'the ball', text: 'a ball rolling' }, { kind: 'edit', doing: 'add', what: 'the title', text: 'Hello', words: 'Hello', position: 'top' }] }); const reply = (summary) => ({ contentType: 'application/x-ndjson', status: 200, body: JSON.stringify({ type: 'result', text: JSON.stringify({ version: 1, summary, operations: [] }) }) + '\n' });
    ai.edit = () => reply('Clarification request'); await say(page, words); await alert.filter({ hasText: 'I am not sure what you mean here' }).waitFor(); assert.ok(!/clarification/i.test(await page.locator('body').innerText()));
    ai.edit = () => reply('What should the title say?'); await page.getByRole('button', { name: 'Try again' }).click(); await page.getByText('Adding the title: needs your answer').waitFor(); assert.equal(await page.getByText('What should the title say?').count(), 1); assert.equal(await alert.count(), 0, 'a question is not an error'); await page.screenshot({ path: `${out}/question.png` });
    ai.edit = () => [TITLE]; await page.getByRole('button', { name: 'Try again' }).click(); await page.getByText('Added the title').waitFor();
    assert.deepEqual(ai.edits.map((e) => [e.prompt, e.fullRequest]), Array(3).fill(['Add something new: the title.\nExact words to show: "Hello"\nPosition: top', words]), 'every try gets the complete instruction');
    // A reload keeps the list, with the undone mark; the finished work is not done again.
    await until(() => texts(page).length === 1 || texts(page).length, 'saved'); await to(page, 'Undo'); await list.getByText('Undone').waitFor(); await until(() => texts(page).length === 0 || texts(page).length, 'undone and saved'); await sleep(300);
    await page.reload(); await list.waitFor(); assert.deepEqual([await list.getByText(words).count(), await list.getByText('Undone').count(), await list.getByText('Drew the ball').count(), await page.getByRole('button', { name: 'Try again' }).count()], [1, 1, 1, 0]); assert.equal(ai.asked.length, 1);
    // Another account in the same browser does not see it; the first one still does. Deleting the project removes it.
    store.user = 'someone else'; await page.reload(); await box(page).waitFor(); await sleep(1000); assert.equal(await list.count(), 0, 'another account'); store.user = 'u'; await page.reload(); await list.waitFor();
    const kept = () => page.evaluate(() => new Promise((done) => { const r = indexedDB.open('clipflow-projects', 1); r.onsuccess = () => { const q = r.result.transaction('requests').objectStore('requests').getAllKeys(); q.onsuccess = () => { r.result.close(); done(q.result); }; }; })); assert.deepEqual(await kept(), ['u p1']);
    page.on('dialog', (d) => d.accept()); await page.goto(base + '/editor'); await page.getByTitle('Delete project').click({ force: true }); await page.getByText('Nothing here yet').waitFor(); await until(async () => (await kept()).length === 0 || kept(), 'deleted with the project'); assert.deepEqual(page.errors, []);
  }), section('loose', async () => {
    const page = await open(), { ai } = page; let first, better = true, release; const refine = () => ai.calls.filter((c) => c.path === '/refine' && c.body.problems).length;
    // The check sees a loose part in the first drawing; the repair is blue. Which of two is new is known only from the pictures.
    ai.drawing = (path, b) => { if (path === '/refine' && !b.problems) return { json: { code: ball(RED), apiCalls: 1 } }; if (b.mode === 'blind') { first ??= b.sets[0][0]; return { json: { blind: { subject: 'a ball', motion: '', unclear: '', ...(b.sets[0][0] === first ? { loose: [{ part: 'dot', wrong: 'floats beside the ball', fix: 'on the ball' }] } : {}) }, apiCalls: 1 } }; }
      if (b.mode === 'compare') { const old = b.sets.findIndex((s) => s[0] === first); return { json: { verdict: { better: better ? 1 - old : old, clearly: true, why: '' }, apiCalls: 1 } }; } };
    await page.route('**/api/ai/graphics-agent/refine', async (r) => { if (r.request().postDataJSON().problems) await new Promise((go) => { release = go; }); await r.fallback(); }); // others make a painted backdrop transparent
    const quiet = () => page.getByRole('button', { name: 'Cancel' }).count();
    await say(page, 'a ball rolling'); await until(() => !!release, 'the repair was asked for'); await shows(page, RED, 'the first drawing is shown while the repair runs'); assert.equal(await quiet(), 0, 'nothing to wait for'); await page.getByText('Drew the ball').waitFor(); await box(page).fill('next'); assert.ok(await create(page).isEnabled(), 'the next request can be sent'); assert.ok(await page.getByRole('button', { name: 'Export', exact: true }).isEnabled()); await page.screenshot({ path: `${out}/loose.png` });
    release(); release = undefined; await shows(page, BLUE, 'the better repair takes its place'); await page.getByText('A small mistake was repaired').waitFor(); assert.equal(refine(), 1); await until(() => graphics(page).length === 1 && graphics(page)[0].code.includes(BLUE) || graphics(page).length, 'saved');
    // Drawing and repair are one step: one Undo takes it away, Redo brings the repaired one.
    await to(page, 'Undo'); await until(() => graphics(page).length === 0 || graphics(page).length, 'one undo'); await page.getByText('Undone').waitFor(); await page.locator('.preview-stage').click({ position: { x: 5, y: 5 } }); await page.keyboard.press('Control+Shift+z'); await until(() => graphics(page)[0]?.code.includes(BLUE) || graphics(page).length, 'redo'); assert.equal(await page.getByText('Undone').count(), 0);
    // A drawing the user changed or exported is never exchanged, however good the repair is. One that is not better is not used, without a word.
    const notes = () => page.getByText('A small mistake was repaired').count(), codes = () => graphics(page).map((g) => g.code.includes(BLUE)).join(), third = async (words, before, n) => { first = undefined; await say(page, words); await until(() => !!release, words); await until(async () => await page.getByText('Drew the ball').count() === n || page.getByText('Drew the ball').count(), 'done'); await before(); release(); release = undefined; await sleep(2200); };
    await third('another ball', async () => { const d = page.waitForEvent('download', { timeout: 60000 }); await page.getByRole('button', { name: 'Export', exact: true }).click(); await d; await page.keyboard.press('Escape'); await page.getByRole('button', { name: /^(Close|Done)/ }).first().click({ timeout: 2000 }).catch(() => {}); }, 2); assert.deepEqual([codes(), await notes()], ['true,false', 1], 'exported');
    await third('a third ball', async () => { ai.plan = (b) => ({ steps: [{ kind: 'edit', doing: 'change', what: 'the ball', text: 'smaller', size: 0.5, layer: b.layers.find((l) => l.selected)?.ref ?? 'drawing3' }] }); await say(page, 'smaller'); await until(() => graphics(page).some((g) => g.width < 700) || graphics(page).map((g) => g.width), 'smaller'); ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball rolling' }] }); }, 3); assert.deepEqual([codes(), await notes()], ['true,false,false', 1], 'changed');
    better = false; await third('a fourth ball', async () => {}, 4); assert.deepEqual([codes(), await notes()], ['true,false,false,false', 1], 'not better'); assert.equal(await page.getByText(/first drawing is kept|could not check/).count(), 0, 'not a word'); assert.deepEqual(page.errors, []);
  }), section('files', async () => {
    const page = await open(), { ai, store } = page, status = (t) => page.locator('main').getByRole('status').filter({ hasText: t }), sent = []; page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.postData() ?? ''); });
    const tone = (s) => ['-f', 'lavfi', '-i', `sine=440:d=${s}`], tall = await media('tall.mp4', '-f', 'lavfi', '-i', 'color=c=0x20a040:s=360x640:r=30:d=3', ...tone(3), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'), song = await media('my-song.mp3', ...tone(20)), logo = await media('my-logo.png', '-f', 'lavfi', '-i', 'color=c=0x2020e0:s=3000x2000', '-frames:v', '1');
    // A drawing first. Then a big picture and music through "+": the picture is seen whole, the music is as long as the video.
    await say(page, 'a ball rolling'); await page.getByText('Drew the ball').waitFor(); await pick(page, [logo, song]); await status('Now say what to do with them').waitFor(); 
    await until(async () => near(await colour(page, 640, 360), '32,32,224') || colour(page, 640, 360), 'the picture is in the middle'); assert.ok(near(await colour(page), RED), 'the drawing is still around it');
    await until(() => store.json?.clips?.length === 1 && store.json.images.length === 1 || store.json?.clips, 'saved'); const [music] = store.json.clips, image = store.json.images[0], length = store.json.totalTime;
    assert.deepEqual([music.audioOnly, music.startPosition, music.endPosition, Math.round(music.duration), store.json.audio[0].endTime, store.json.primaryVideoDimensions.width], [true, 0, length, 20, length, 0]); assert.ok(length < 10, 'the music does not make the video longer');
    await page.screenshot({ path: `${out}/files.png` });
    // A dropped video keeps the shape of the project and is seen whole.
    assert.equal(await drop(page, [[...tall, 'video/mp4'], ['notes.txt', btoa('x'), 'text/plain']]), false, 'the browser does not open the file'); await status('“tall.mp4”').waitFor(); await page.getByText(/"notes.txt" was not added/).waitFor();
    await until(() => store.json.clips.length === 2 || store.json.clips.length, 'video saved'); const clip = store.json.clips.find((c) => !c.audioOnly); assert.deepEqual([clip.startPosition, clip.scale, clip.x, clip.y], [0, 720 / 640, (1280 - 360 * 720 / 640) / 2, 0]);
    // The planner learns names, kinds and lengths; the logo moves; nothing of a file leaves the browser.
    ai.plan = (b) => ({ steps: [{ kind: 'edit', doing: 'move', what: 'my logo', text: 'Move the logo to the top right corner', layer: b.layers.find((l) => l.kind === 'image').ref, position: 'top right corner' }] });
    ai.edit = (input) => [{ action: 'update', layer: 'image', targetId: input.selectedIds[0], values: { imageX: 600, imageY: 10 } }];
    await say(page, 'put my logo in the corner'); await page.getByText('Moved my logo').waitFor(); const layers = ai.asked.at(-1).layers; assert.deepEqual(layers.map((l) => [l.kind, l.name]).sort(), [['audio', 'my-song.mp3'], ['drawing', 'a ball rolling'], ['image', 'my-logo.png'], ['video', 'tall.mp4']]);
    for (const l of layers) assert.deepEqual(Object.keys(l).filter((k) => !['ref', 'id', 'kind', 'name', 'start', 'end', 'selected'].includes(k)), []); assert.deepEqual(ai.edits.at(-1).scene.video.map((v) => !!v.soundOnly).sort(), [false, true]);
    await until(() => store.json.images[0].imageX === 600 || store.json.images[0].imageX, 'moved'); for (const [name, data] of [tall, song, logo]) assert.ok(!sent.some((b) => b.includes(data.slice(200, 260))), `${name} was sent`);
    // One Undo per action; the export has the picture and the sound; a reload finds the picked files again.
    await to(page, 'Undo'); await until(() => store.json.images[0].imageX === image.imageX || store.json.images[0].imageX, 'undo');
    const wait = page.waitForEvent('download', { timeout: 90000 }); await page.getByRole('button', { name: 'Export', exact: true }).click(); await (await wait).saveAs(`${out}/files.mp4`); await page.getByRole('button', { name: 'Close' }).click();
    const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', `${out}/files.mp4`])).streams; assert.deepEqual(info.map((s) => s.codec_type).sort(), ['audio', 'video']); assert.equal(info.find((s) => s.codec_type === 'video').width, 1280);
    const loud = execFileSync('sh', ['-c', `ffmpeg -ss 3.5 -i "${out}/files.mp4" -af volumedetect -vn -f null - 2>&1 | grep mean_volume`]).toString(); assert.ok(+loud.match(/(-?[\d.]+) dB/)[1] > -40, `music after the end of the clip: ${loud}`);
    await page.reload(); await box(page).waitFor(); await until(async () => near(await colour(page, 640, 360), '32,32,224') || colour(page, 640, 360), 'the picture is back'); assert.deepEqual(page.errors, []);
    // On the start page files go along with the prompt; an empty project takes the length of its video.
    const other = await open({ url: base + '/editor' }); await other.getByLabel('Describe your video').waitFor(); await pick(other, [song, tall]); await other.getByLabel('Your files').getByText('tall.mp4').waitFor(); await other.screenshot({ path: `${out}/files-start.png` });
    other.ai.plan = () => ({ steps: [], say: 'What should happen?' }); await other.getByLabel('Describe your video').fill('make it nice'); await other.getByRole('button', { name: 'Start', exact: true }).click(); await other.locator('main').getByRole('status').filter({ hasText: 'What should happen?' }).waitFor();
    assert.deepEqual(other.ai.asked[0].layers.map((l) => l.kind).sort(), ['audio', 'video'], 'the files are there before the request is planned'); assert.ok(other.ai.asked[0].videoSeconds ?? other.ai.asked[0].total < 3.5); await other.screenshot({ path: `${out}/files-started.png` }); assert.deepEqual(other.errors, []);
  }), section('pictures', async () => {
    const page = await open(), { ai, store } = page, card = page.getByRole('list').filter({ has: page.getByTitle('Delete project') }), rows = () => page.evaluate(() => new Promise((done) => { const r = indexedDB.open('clipflow-projects', 1); r.onsuccess = () => { const q = r.result.transaction('pictures').objectStore('pictures').getAll(); q.onsuccess = () => { r.result.close(); done(q.result.map((x) => [x.key, x.value.size])); }; }; }));
    const middle = () => card.locator('img').evaluate(async (img) => { await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return [c.width, c.height, ...x.getImageData(c.width / 2, 8, 1, 1).data].slice(0, 5); });
    // An empty project has no picture: the grey box stays. (A black title with a black shadow on black is a blank frame.)
    ai.edit = () => [{ ...TITLE, values: { ...TITLE.values, textColor: '#000000', shadowColor: '#000000' } }]; ai.plan = () => ({ steps: [{ kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello"', words: 'Hello' }] });
    await say(page, 'title Hello'); await page.getByText('Added the title').waitFor(); await until(() => texts(page).length === 1 || texts(page).length, 'saved'); await sleep(2500); await page.goto(base + '/editor'); await page.getByTitle('Delete project').waitFor({ state: 'attached' }); await sleep(500); assert.deepEqual([await card.locator('img').count(), await card.locator('svg.lucide-film').count(), await rows()], [0, 1, []]);
    // A drawing makes one, small, of what the video shows.
    await card.getByRole('button').first().click(); await box(page).waitFor(); ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball rolling' }] }); await say(page, 'a ball rolling'); await page.getByText('Drew the ball').waitFor(); await until(async () => (await rows()).length === 1 || rows(), 'a picture is kept');
    const [[key, size]] = await rows(); assert.equal(key, 'u p1'); assert.ok(size > 200 && size < 60000, `${size} bytes`); assert.ok(!JSON.stringify(store.json).includes('data:image'), 'nothing of it goes to the server');
    await page.goto(base + '/editor'); await card.locator('img').waitFor(); const [w, h, ...rgb] = await middle(); assert.deepEqual([w, h], [320, 180]); assert.ok(near(rgb.join(), RED), rgb.join()); await page.screenshot({ path: `${out}/pictures.png` });
    // Another account sees the grey box; deleting the project deletes the picture.
    store.user = 'someone else'; await page.reload(); await page.getByTitle('Delete project').waitFor({ state: 'attached' }); await sleep(500); assert.equal(await card.locator('img').count(), 0, 'another account'); store.user = 'u'; await page.reload(); await card.locator('img').waitFor();
    page.on('dialog', (d) => d.accept()); await page.getByTitle('Delete project').click({ force: true }); await page.getByText('Nothing here yet').waitFor(); await until(async () => (await rows()).length === 0 || rows(), 'deleted with the project'); assert.deepEqual(page.errors, []);
  })].filter(Boolean));
} finally { await browser.close(); }

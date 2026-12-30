// The Simple view in real Chrome: real editor, sandbox, undo and export. Model replies and the account are fake.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs BASE_URL=http://localhost:3000 node tests/simple-view.browser.mjs
// ONLY=switch,box,ask,trouble,live,phone picks sections.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3000', out = process.env.ARTIFACT_DIR || '/tmp/simple-view'; await mkdir(out, { recursive: true });
// clipflow.test is this computer under another name: there the AI routes refuse, as on the live site.
const only = process.env.ONLY?.split(','), browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', args: ['--no-sandbox', '--host-resolver-rules=MAP clipflow.test 127.0.0.1'] });
const ball = (rgb) => `// cycle: 1\nfunction draw(ctx,t,w,h){ctx.fillStyle='rgb(${rgb})';ctx.fillRect(0,0,w,h);ctx.fillStyle='white';ctx.beginPath();ctx.arc(60+520*t/3,180,40,0,7);ctx.fill();}`;
const RED = '200,40,40', BLUE = '30,60,220', MODELS = ['gemini::gemini-4-hydrogen', 'gemini::gemini-3.8-flash', 'gemini::gemini-3.5-flash-lite'].map((name) => ({ name, size: 0 }));
async function until(check, what, ms = 20000) { let last; const end = Date.now() + ms; while (Date.now() < end) { last = await check(); if (last === true) return; await new Promise((r) => setTimeout(r, 120)); } assert.fail(`${what}: ${JSON.stringify(last)}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open({ device = { viewport: { width: 1440, height: 900 } }, host = base, store = {}, resume = false, url } = {}) {
  const context = await browser.newContext({ ...device, acceptDownloads: true }), page = await context.newPage(); page.setDefaultTimeout(30000); page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
  const ai = page.ai = { delay: 100, calls: [], edits: [], drawing: () => undefined, edit: () => [], plans: [], asked: [], plan: () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball rolling' }] }) }; page.store = store;
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { user: { id: 'u', email: 'test@example.com', displayName: 'Test' } } }));
  await page.route(/\/api\/projects(\/p1)?$/, (r) => {
    const m = r.request().method(); if (m !== 'GET') { const p = r.request().postDataJSON(); store.ratio = p.aspectRatio ?? store.ratio; store.json = p.projectJson ?? store.json; }
    const row = { id: 'p1', name: 'x', aspect_ratio: store.ratio, project_json: store.json };
    return r.fulfill({ json: r.request().url().endsWith('p1') || m === 'POST' ? { project: row } : { projects: [] } });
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
    await page.getByRole('button', { name: /^16:9/ }).click(); await page.getByRole('button', { name: 'Create Project' }).click();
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
    const wait = page.waitForEvent('download', { timeout: 90000 }); await page.getByRole('button', { name: 'Export', exact: true }).click(); await (await wait).saveAs(`${out}/export.mp4`); await page.getByRole('button', { name: 'Close' }).click();
    await page.reload(); await box(page).waitFor(); await page.screenshot({ path: `${out}/simple.png` }); assert.deepEqual(page.errors, []);
  }), section('live', async () => {
    const page = await open({ host: base.replace('localhost', 'clipflow.test') }); await page.getByTitle('Shapes', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Simple', exact: true }).count(), 0); assert.equal(await box(page).count(), 0);
    await page.goto(base.replace('localhost', 'clipflow.test') + '/editor'); await page.getByText('Empty project').waitFor(); await sleep(500); assert.equal(await page.getByLabel('Describe your video').count(), 0, 'no prompt box on the start page');
  }), section('phone', async () => {
    const page = await open({ device: devices['Pixel 7'] }); await box(page).waitFor(); const { width, height } = page.viewportSize();
    for (const what of [box(page), create(page), ...['Play', 'Undo', 'Export', 'Advanced'].map((name) => page.getByRole('button', { name, exact: true }))]) { const b = await what.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= height, 'everything fits on the screen'); }
    await say(page, 'a ball rolling'); await shows(page, RED, 'drawn on the phone'); await page.screenshot({ path: `${out}/phone.png` });
    await to(page, 'Advanced'); await page.getByLabel('Expand timeline').waitFor(); await page.locator('.video-generated-canvas').waitFor(); await to(page, 'Simple'); await box(page).waitFor(); assert.deepEqual(page.errors, []);
  }), section('box', async () => {
    const page = await open(), { ai } = page, list = page.getByRole('list', { name: 'What you asked for' });
    // Two steps from one sentence. The drawing comes first, the title lies in front of it, each is one undo step.
    ai.plan = () => ({ steps: [{ kind: 'draw', what: 'the ball', text: 'a ball rolling' }, { kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello" at the top' }] }); ai.edit = () => [TITLE]; ai.delay = 500;
    await say(page, 'a ball rolling, with the title Hello on top'); await page.getByText('Drawing the ball, step 1 of 2').waitFor(); await page.screenshot({ path: `${out}/box-working.png` }); await page.getByText('Adding the title, step 2 of 2').waitFor(); await page.getByText('Added the title').waitFor();
    assert.equal(await box(page).inputValue(), '', 'the box is empty again'); assert.equal(ai.calls[0].body.prompt, 'a ball rolling'); assert.equal(ai.edits[0].prompt, 'Add the title "Hello" at the top'); assert.equal(ai.edits[0].model, 'gemini::gemini-3.5-flash-lite');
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
    for (const [want, what] of [['90,6,true', 'length'], ['60,6,true', 'title size'], ['60,6,false', 'colour'], [',6,false', 'title'], [',,', 'drawing']]) { await to(page, 'Undo'); await until(() => now() === want || now(), `undo the ${what}`); }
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
  })].filter(Boolean));
} finally { await browser.close(); }

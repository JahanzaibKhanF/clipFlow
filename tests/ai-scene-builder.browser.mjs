// Real Chrome, real page, real picture library, real /editor. The planner is stubbed with the saved
// plans, so this makes no model calls. Needs a dev server and ffmpeg.
//   PLAYWRIGHT_MODULE=.../index.mjs BASE_URL=http://localhost:3000 [SHEETS=dir] node tests/ai-scene-builder.browser.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3000', out = process.env.ARTIFACT_DIR || '/tmp/ai-scene-builder', sheets = process.env.SHEETS;
await mkdir(out, { recursive: true }); if (sheets) await mkdir(sheets, { recursive: true });
const saved = JSON.parse(await readFile(new URL('./fixtures-scene-plans.json', import.meta.url), 'utf8'));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const only = process.env.ONLY?.split(',');
const section = async (name, run) => { if (only && !only.includes(name)) return; await run(); console.log('ok', name); };
async function until(check, message) {
  let last; const end = Date.now() + 20000;
  while (Date.now() < end) { last = await check(); if (last === true) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`${message}: ${JSON.stringify(last)}`);
}
async function build(entry, change = (p) => p) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true }), page = await context.newPage(); page.setDefaultTimeout(20000);
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ai/director', (r) => r.fulfill({ json: { models: [{ name: 'stub' }] } }));
  await page.route('**/api/ai/scene-builder/plan', (r) => r.fulfill({ json: { plan: change(structuredClone(entry.plan)), notes: [], apiCalls: 1 } }));
  await page.goto(base + '/experiments/scene-builder');
  await page.locator('select option').first().waitFor({ state: 'attached' });
  await page.getByLabel('Describe a scene').fill(entry.prompt);
  await page.getByRole('button', { name: 'Generate' }).click();
  await page.locator('canvas[data-ready=yes]').waitFor();
  await page.getByRole('button', { name: 'Pause' }).click();
  return { page, errors };
}
const setTime = (page, t) => page.getByLabel('Time', { exact: true }).evaluate((el, t) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(t)); el.dispatchEvent(new Event('input', { bubbles: true })); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }, t);
/** 160x90 RGB of the composition canvas. */
const small = (page) => page.evaluate(() => {
  const c = [...document.querySelectorAll('canvas')].find((c) => c.width === 1280 && c.height === 720), s = Object.assign(document.createElement('canvas'), { width: 160, height: 90 }), x = s.getContext('2d');
  x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, 160, 90); return [...x.getImageData(0, 0, 160, 90).data].filter((_, i) => i % 4 < 3);
});
const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
const videoFrame = (file, t) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=160:90:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 })];

try {
  if (!only || only.includes('sheets')) await Promise.all(saved.map(async (entry) => {
    const { page, errors } = await build(entry), d = entry.plan.duration, frames = [];
    for (let i = 0; i < 5; i++) { await setTime(page, d * [0.03, 0.2, 0.5, 0.71, 0.95][i]); frames.push(await page.locator('canvas').first().evaluate((c) => c.toDataURL('image/png'))); }
    if (sheets) {
      const url = await page.evaluate(async (frames) => {
        const c = Object.assign(document.createElement('canvas'), { width: 5 * 480, height: 270 }), x = c.getContext('2d');
        for (const [i, f] of frames.entries()) { const im = new Image(); im.src = f; await im.decode(); x.drawImage(im, i * 480 + 2, 0, 476, 270); }
        return c.toDataURL('image/png');
      }, frames);
      await writeFile(`${sheets}/${entry.name}.png`, Buffer.from(url.split(',')[1], 'base64'));
    }
    assert.equal(new Set(frames).size, 5, `${entry.name} should move`); assert.deepEqual(errors, []);
    if (entry.name === 'cat-park') {
      await page.getByText('No matching picture in the library.').waitFor(); await page.getByRole('note').waitFor();
      await page.screenshot({ path: `${out}/page.png`, fullPage: true });
      const before = frames[4]; await page.getByLabel('Change picture').first().selectOption('black-cat');
      await until(async () => (await page.locator('canvas[data-ready=yes]').count()) === 1 && (await page.locator('canvas').first().evaluate((c) => c.toDataURL('image/png'))) !== before, 'changing the picture should change the preview');
    }
    await page.context().close(); console.log('ok sheet', entry.name);
  }));
  await section('failure', async () => {
    const page = await (await browser.newContext()).newPage();
    await page.route('**/api/ai/director', (r) => r.fulfill({ json: { models: [{ name: 'stub' }] } }));
    await page.route('**/api/ai/scene-builder/plan', (r) => r.fulfill({ status: 502, json: { error: 'openrouter request failed.', apiCalls: 1, debugUpstream: { reason: 'Daily limit' } } }));
    await page.goto(base + '/experiments/scene-builder'); await page.locator('select option').first().waitFor({ state: 'attached' });
    await page.getByLabel('Describe a scene').fill('x'); await page.getByRole('button', { name: 'Generate' }).click();
    await page.getByRole('main').getByRole('alert').getByText('Reason: Daily limit').waitFor(); await page.getByText('Model calls used: 1').waitFor();
    await page.context().close();
  });
  const entry = saved.find((s) => s.name === 'cat-park');
  const seek = async (page, t) => { const s = page.getByTitle('Seek', { exact: true }), b = await s.boundingBox(); await s.click({ position: { x: (b.width * t) / 6, y: b.height / 2 } }); await page.waitForTimeout(150); };
  const shows = async (page, t, wanted, message) => { let d; await until(async () => { await seek(page, t); d = diff(await small(page), wanted); return d < 3 || d; }, message); return d.toFixed(2); };
  /** Preview frames, then the same scene opened in a new project. `before` can set up routes. */
  async function openEditor(times, before) {
    const { page, errors } = await build(entry), wanted = [];
    for (const t of times) { await setTime(page, t); wanted.push(await small(page)); }
    await before?.(page);
    await page.evaluate(() => sessionStorage.setItem('clipflow-guest-start-ack', '1'));
    await page.getByRole('button', { name: 'Open in editor' }).click();
    await page.getByText('Your graphic will be added when you create or open a project').waitFor();
    await page.getByText('New composition', { exact: true }).click(); await page.getByText('16:9', { exact: true }).click();
    await page.getByRole('button', { name: 'Create Project' }).click();
    const rows = page.locator('.video-image');
    await until(async () => { const n = await rows.count(); return n === 6 || n; }, 'five pictures and the gradient should be layers');
    return { page, errors, wanted, rows };
  }
  async function exportFile(page, name) {
    const download = page.waitForEvent('download', { timeout: 60000 });
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const file = `${out}/${name}.mp4`; await (await download).saveAs(file); await page.getByRole('button', { name: 'Close', exact: true }).click(); return file;
  }
  const compare = (file, t, wanted) => { const d = diff(videoFrame(file, t), wanted); console.log(`${file.split('/').pop()} vs preview ${t}s: ${d.toFixed(2)}/255`); assert.ok(d < 4, `export at ${t}s differs by ${d}`); };
  await Promise.all([section('editor', async () => {
    const times = [1, 3, 4.5], { page, errors, wanted, rows } = await openEditor(times);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('clipflow:pending-scene')), null);
    for (const [i, t] of times.entries()) console.log(`editor vs preview ${t}s: ${await shows(page, t, wanted[i], `editor should match the preview at ${t}s`)}/255`);
    await page.screenshot({ path: `${out}/editor.png` });
    const file = await exportFile(page, 'scene'); times.forEach((t, i) => compare(file, t, wanted[i]));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '3', '-i', file, '-frames:v', '1', `${out}/export-3s.png`]);
    // Undo removes the whole scene in one step; redo brings it back, pictures included.
    await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Control+z');
    await until(async () => { const n = await page.locator('.video-image, .video-shape').count(); return n === 0 || n; }, 'one undo should remove everything');
    await page.keyboard.press('Control+Shift+z'); await until(async () => { const n = await rows.count(); return n === 6 || n; }, 'redo');
    await shows(page, 3, wanted[1], 'redo should draw the scene again');
    assert.deepEqual(errors, []); await page.context().close();
  }), section('trim', async () => {
    // The second row is the still tree: trim 1.5s off its end, then move it 0.6s later -> 0.6s to 5.1s.
    const times = [0.3, 3, 5.6], { page, wanted, rows } = await openEditor(times), row = rows.nth(1), full = (await row.boundingBox()).width;
    const drag = async (x, dx) => { const b = await row.boundingBox(), y = b.y + b.height / 2, from = x === 'end' ? b.x + b.width - 2 : b.x + b.width / 2; await page.mouse.move(from, y); await page.mouse.down(); await page.mouse.move(from + dx, y, { steps: 6 }); await page.mouse.up(); };
    await drag('end', -full / 4); await drag('middle', full / 10);
    const b = await row.boundingBox(); assert.ok(Math.abs(b.width / full - 0.75) < 0.02, `trimmed to ${b.width / full}`);
    const edited = [];
    for (const [i, t] of times.entries()) { await seek(page, t); edited.push(await small(page)); const d = diff(edited[i], wanted[i]); console.log(`moved and trimmed, change at ${t}s: ${d.toFixed(2)}/255`); assert.ok(i === 1 ? d < 3 : d > 4, `tree at ${t}s (${d})`); }
    const file = await exportFile(page, 'trimmed'); times.forEach((t, i) => compare(file, t, edited[i]));
    await page.context().close();
  }), section('reopen', async () => {
    // The real autosave and the real restore, with the account and database replaced by this test.
    let project; const user = { id: 'u', email: 'test@example.com', displayName: 'Test' };
    const routes = async (page) => {
      await page.route('**/api/auth/me', (r) => r.fulfill({ json: { user } }));
      await page.route(/\/api\/projects(\/p1)?$/, (r) => {
        const m = r.request().method();
        if (m !== 'GET') project = r.request().postDataJSON();
        const row = { id: 'p1', name: 'x', aspect_ratio: project?.aspectRatio, project_json: project?.projectJson };
        return r.fulfill({ json: r.request().url().endsWith('p1') || m === 'POST' ? { project: row } : { projects: [] } });
      });
    };
    const { page, wanted } = await openEditor([1, 3], routes);
    await until(async () => project?.projectJson?.images?.length === 6 || 'not saved', 'autosave'); await page.context().close();
    assert.ok(project.projectJson.images.every((i) => i.svg && !('src' in i) && !('image' in i)));
    const again = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage(); again.setDefaultTimeout(20000); await routes(again);
    await again.goto(base + '/editor?project=p1'); await again.getByTitle('Seek', { exact: true }).waitFor();
    for (const [i, t] of [1, 3].entries()) console.log(`reopened vs preview ${t}s: ${await shows(again, t, wanted[i], `reopened project at ${t}s`)}/255`);
    assert.equal(await again.getByText('Looking for:').count(), 0, 'no file should be asked for');
    await again.context().close();
  })]);
} finally { await browser.close(); }

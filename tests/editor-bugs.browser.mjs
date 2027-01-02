// Accounts, saving, reopening, media, export and storage in real Chrome, against the REAL API routes on a throwaway
// database. Never run it against a server that has real keys; the first check below refuses that.
//   1. PORT=3199 PGLITE_MODULE=... node tests/support/fake-db.mjs
//   2. In a copy of the app WITHOUT any .env file: DATABASE_URL=postgresql://t:t@db.test.invalid/t JWT_SECRET=test ADMIN_PASSWORD=test-admin
//      CLOUDINARY_CLOUD_NAME=fake CLOUDINARY_API_KEY=fake CLOUDINARY_API_SECRET=fake GOOGLE_CLIENT_ID=fake GOOGLE_CLIENT_SECRET=fake FAKE_GOOGLE_PROFILE='{}'
//      NODE_OPTIONS="--import <repo>/tests/support/fake-services.mjs" npx next dev -p 3100
//   3. BASE_URL=http://localhost:3100 PLAYWRIGHT_MODULE=... node tests/editor-bugs.browser.mjs
// ONLY=api,google,... picks sections. One run at a time: "limits" and "notable" change things for the whole database.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3100', fake = process.env.FAKE_DB_URL || 'http://127.0.0.1:3199', out = process.env.ARTIFACT_DIR || '/tmp/editor-bugs'; await mkdir(out, { recursive: true });
const control = async (c = {}) => (await fetch(fake + '/control', { method: 'POST', body: JSON.stringify(c) })).json(), external = async () => (await fetch(fake + '/external')).json();
{ const before = (await control()).queries; await fetch(base + '/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'nobody@test.invalid', password: 'x' }) }); assert.ok((await control()).queries > before, 'this server does not use the fake database'); }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', args: ['--no-sandbox'] }), only = process.env.ONLY?.split(','), run = Date.now().toString(36);
const media = (name, ...args) => { const file = `${out}/${run}-${name}`; execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, file]); return file; };
const video = (size, colour, seconds) => ['-f', 'lavfi', '-i', `color=c=${colour}:s=${size}:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=440:d=${seconds}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'];
const FILES = { 'port.mp4': media('port.mp4', ...video('360x640', '0x20a040', 3)), 'land.mp4': media('land.mp4', ...video('640x360', '0x2040c0', 4)), 'red.png': media('red.png', '-f', 'lavfi', '-i', 'color=c=0xe02020:s=400x300', '-frames:v', '1'), 'song.mp3': media('song.mp3', '-f', 'lavfi', '-i', 'sine=300:d=1') };
async function until(check, what, ms = 20000) { let last; const end = Date.now() + ms; while (Date.now() < end) { last = await check(); if (last === true) return; await new Promise((r) => setTimeout(r, 120)); } assert.fail(`${what}: ${JSON.stringify(last)}`); }
const query = async (text, params = []) => (await (await fetch(fake + '/sql', { method: 'POST', body: JSON.stringify({ query: text, params: params.map(String) }) })).json()).rows;
/** The users for whom this cloud file is marked for deletion. */
const marks = async (id) => (await query('SELECT user_id FROM cloud_deletions WHERE public_id = $1', [id])).flat();
/** A fresh browser profile. The file picker returns files from the browser's private file system, whose handles behave like real ones. */
async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, extraHTTPHeaders: { 'x-nf-client-connection-ip': 'browser-' + run }, ...options }), page = await context.newPage(); page.setDefaultTimeout(20000); page.dialogs = []; page.errors = [];
  page.on('dialog', (d) => { page.dialogs.push(`${d.type()}: ${d.message()}`); d.accept().catch(() => {}); }); page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript(() => { window.showOpenFilePicker = async () => { const root = await navigator.storage.getDirectory(); return Promise.all((window.__pick ?? []).map((n) => root.getFileHandle(n))); }; });
  await page.route(/cloudinary\.com|google\.com|googleapis\.com/, (r) => r.abort()); await page.addInitScript(() => { try { localStorage.setItem('clipflow:view', 'advanced'); } catch {} }); await page.goto(base + '/editor'); return page;
}
const api = (page, path, body, method = body ? 'POST' : 'GET') => page.evaluate(async ([u, method, b]) => { const r = await fetch(u, { method, ...(b ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : {}) }); return { status: r.status, data: await r.json().catch(() => null) }; }, [path, method, body]);
const account = async (page, name) => { const r = await api(page, '/api/auth/signup', { email: `${name}-${run}@test.invalid`, password: 'password-1' }); assert.equal(r.status, 200); return r.data.user; };
const texts = (page) => page.locator('.video-text').count(), addText = async (page) => { await page.getByTitle('Text', { exact: true }).first().click(); await page.locator('button:has(svg.lucide-plus)').first().click(); };
/** Puts files into the private file system and picks them in the Media panel. */
const give = (page, files) => page.evaluate(async (files) => { const root = await navigator.storage.getDirectory(); for (const [n, b] of files) { const w = await (await root.getFileHandle(n, { create: true })).createWritable(); await w.write(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))); await w.close(); } window.__pick = files.map((f) => f[0]); }, files);
const bytes = async (...names) => Promise.all(names.map(async (n) => [n, FILES[n] ? (await readFile(FILES[n])).toString('base64') : btoa('nothing')]));
const importFiles = async (page, ...names) => { await give(page, await bytes(...names)); await page.getByTitle('Media', { exact: true }).first().click(); await page.locator('button:has(svg.lucide-plus)').first().click(); };
/** How many pixels of the preview have this colour, 0 to 1. */
const share = (page, [r, g, b]) => page.evaluate(([r, g, b]) => { let best = 0; for (const c of document.querySelectorAll('canvas')) { if (c.width < 200 || c.height < 200) continue; try { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, all = 0; for (let i = 0; i < d.length; i += 40) { all++; if (Math.abs(d[i] - r) < 30 && Math.abs(d[i + 1] - g) < 30 && Math.abs(d[i + 2] - b) < 30) n++; } best = Math.max(best, n / all); } catch {} } return best; }, [r, g, b]);
/** Exports the project; returns the size and streams of the downloaded file. */
const exportVideo = async (page, before) => { const file = page.waitForEvent('download', { timeout: 45000 }); await page.getByRole('button', { name: 'Export', exact: true }).click(); await before?.(); const path = `${out}/${run}-${Math.random().toString(36).slice(2)}.mp4`; await (await file.catch(async (e) => { await page.screenshot({ path: `${out}/export-timeout-${run}.png` }); throw e; })).saveAs(path); await page.getByText('Export complete!').waitFor(); const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name:format=duration', '-of', 'json', path])); return { streams: info.streams.map((s) => s.codec_type).sort(), duration: +info.format.duration, path }; };
const close = (page) => page.getByRole('button', { name: 'Close', exact: true }).click();
const RED = [224, 32, 32], GREEN = [32, 160, 64];
const ready = (page) => page.getByTitle('Media', { exact: true }).first().waitFor({ timeout: 45000 });
async function start(page, ratio = '16:9') { const create = page.getByRole('button', { name: 'Create', exact: true }); await page.getByText(/Your projects|What do you want to make?/).first().waitFor(); if (await create.count()) await create.click(); await page.getByText('Empty project', { exact: true }).click(); await page.getByRole('button', { name: new RegExp('^' + ratio) }).click(); await page.getByRole('button', { name: 'Create Project' }).click(); }
/** An account in an empty new project. */
async function editor(name, { ratio, ...options } = {}) { const page = await open(options); page.user = await account(page, name); await page.reload(); await start(page, ratio); await ready(page); return page; }
const saved = async (page) => { await page.waitForURL(/project=/, { timeout: 30000 }); await page.getByText('Saved', { exact: true }).waitFor(); return new URL(page.url()).searchParams.get('project'); };
const project = async (page, id) => (await api(page, '/api/projects/' + id)).data.project.project_json;
const section = (name, test) => (!only || only.includes(name) ? test().then(() => console.log('ok', name), (e) => { process.exitCode = 1; console.log('FAILED', name, e.message, e.stack.match(/editor-bugs.browser.mjs:\d+/)?.[0]); }) : undefined);
try {
  await Promise.all([section('api', async () => {
    const page = await open(), victim = await account(page, 'victim'), file = `clipflow/bg-removed/${victim.id}/abc`, json = { clips: [{ bgRemoved: { publicId: file } }] };
    const theirs = (await api(page, '/api/projects', { projectJson: json })).data.project.id, thief = await account(page, 'thief'), own = `clipflow/bg-removed/${thief.id}/own`;
    for (const [method, body] of [['GET'], ['PUT', { projectJson: {} }], ['DELETE']]) assert.equal((await api(page, '/api/projects/' + theirs, body, method)).status, 404, method);
    // Naming somebody else's cloud file in one's own project must not get it deleted.
    const mine = (await api(page, '/api/projects', { projectJson: { clips: [...json.clips, { bgRemoved: { publicId: own } }] } })).data.project.id; await api(page, '/api/projects/' + mine, { projectJson: json }, 'PUT'); await api(page, '/api/projects/' + mine, undefined, 'DELETE');
    assert.deepEqual(await marks(own), [thief.id], 'the own file is marked for deletion'); assert.deepEqual(await marks(file), [], 'the file of the other user is not'); assert.ok(!(await external()).some((e) => [own, file].includes(e.form?.public_id)), 'nothing is deleted at once');
    assert.equal((await api(page, '/api/projects/not-an-id')).status, 404);
    // Signing in twice in the same second.
    const twice = await Promise.all([1, 2, 3].map(() => api(page, '/api/auth/login', { email: thief.email, password: 'password-1' }))); assert.deepEqual(twice.map((r) => r.status), [200, 200, 200]);
  }), section('google', async () => {
    const page = await open(), owner = await account(page, 'google'), signIn = async (google) => {
      await control({ google }); const c = await browser.newContext(), to = await c.request.get(base + '/api/auth/google', { maxRedirects: 0 }), state = new URL(to.headers().location).searchParams.get('state');
      const back = await c.request.get(`${base}/api/auth/google/callback?code=x&state=${state}`, { maxRedirects: 0 }), me = await (await c.request.get(base + '/api/auth/me')).json(); await c.close(); return { to: back.headers().location, user: me.user };
    };
    const bad = await signIn({ sub: 'g-bad' + run, email: owner.email, email_verified: false }); assert.match(bad.to, /google_unverified/); assert.equal(bad.user, null, 'an unverified address opens nothing');
    assert.equal((await signIn({ sub: 'g-1' + run, email: owner.email, email_verified: true })).user.id, owner.id);
    // The Google account keeps its user when its address changes to one that another account uses.
    const other = await account(page, 'google2'); assert.equal((await signIn({ sub: 'g-1' + run, email: other.email, email_verified: true })).user.id, owner.id);
  }), section('saving', async () => {
    const page = await editor('saving'); let held;
    // The first save puts the id into the URL. That must not load the saved copy over newer edits.
    await page.route(/api\/projects\/[0-9a-f-]{36}$/, async (r) => { if (r.request().method() === 'GET' && !held) { held = true; await new Promise((d) => setTimeout(d, 800)); } await r.continue(); });
    await addText(page); await page.waitForURL(/project=/); await addText(page); await addText(page); await page.waitForTimeout(2500); assert.equal(await texts(page), 3, 'newer edits survive the first save'); const id = await saved(page); assert.equal((await project(page, id)).texts.length, 3);
    // Reloading right after an edit.
    await addText(page); await page.getByText('Not saved yet').waitFor(); await page.reload(); await ready(page); await until(async () => (await texts(page)) === 4 || texts(page), 'the last edit survives a reload'); assert.deepEqual(page.dialogs, []);
    // Undo right after opening must not empty the project.
    await page.keyboard.press('Control+z'); await page.waitForTimeout(900); assert.equal(await texts(page), 4, 'undo stops at the opened project');
    for (let i = 0; i < 4; i++) await page.getByTitle('Text', { exact: true }).first().click().then(() => page.getByLabel('Delete text').first().click()); await saved(page); assert.equal((await project(page, id)).texts.length, 0, 'an emptied project stays empty'); await page.keyboard.press('Control+z'); await until(async () => (await texts(page)) > 0, 'undo works for own edits');
    assert.deepEqual(page.errors, []);
  }), section('twotabs', async () => {
    const page = await editor('tabs'); await addText(page); const id = await saved(page), other = await page.context().newPage(); await other.goto(`${base}/editor?project=${id}`); await ready(other); await until(async () => (await texts(other)) === 1, 'open in the second tab'); await other.waitForTimeout(5000);
    await addText(page); await saved(page); // looking at it in another tab changed nothing
    await addText(other); await other.getByText(/changed in another tab/).waitFor(); assert.equal((await project(page, id)).texts.length, 2, 'the newer version is not overwritten'); await other.screenshot({ path: `${out}/conflict.png` });
    await addText(other); await other.getByRole('button', { name: 'Keep this version' }).click(); await until(async () => (await project(page, id)).texts.length === 3, 'the chosen version is saved');
    // Deleted in one tab while open in the other.
    await api(other, '/api/projects/' + id, undefined, 'DELETE'); await addText(other); await until(async () => !other.url().includes(id) && other.url().includes('project='), 'a new project is made for the open copy'); assert.equal((await project(other, await saved(other))).texts.length, 4);
  }), section('session', async () => {
    const page = await editor('session'); await addText(page); const id = await saved(page);
    // Sign out right after an edit: saved first, then the project is closed.
    await addText(page); await page.locator('button[aria-haspopup=menu]').click(); await page.getByRole('menuitem', { name: 'Sign out' }).click(); await page.getByText('Empty project', { exact: true }).waitFor(); assert.ok(!page.url().includes('project='));
    // The link asks for an account and opens after signing in.
    await page.goto(`${base}/editor?project=${id}`); await page.getByText('Your projects').or(page.getByText('What do you want to make?')).first().waitFor(); await page.getByRole('button', { name: 'Sign in' }).first().click(); const form = page.locator('form:has(input[type=password])'), send = form.locator('button[type=submit]');
    await form.locator('input[type=email]').fill(page.user.email); await form.locator('input[type=password]').fill('wrong-password'); await send.click(); await page.getByText('Incorrect email or password.').waitFor();
    await page.route('**/api/auth/login', (r) => r.abort(), { times: 1 }); await send.click(); await page.getByText('Could not reach the server.').waitFor(); assert.equal(await send.isEnabled(), true, 'the button is usable again');
    await form.locator('input[type=password]').fill('password-1'); await send.click(); await ready(page); await until(async () => (await texts(page)) === 2, 'the last edit was saved before signing out');
    // The session ends on the server while the project is open.
    const cookies = await page.context().cookies(); await page.context().clearCookies(); await addText(page); await page.getByText(/You were signed out/).waitFor(); assert.equal(await texts(page), 3); await page.context().addCookies(cookies);
    await page.getByRole('button', { name: 'Sign in' }).first().click(); await page.locator('form input[type=email]').fill(page.user.email); await page.locator('form input[type=password]').fill('password-1'); await page.locator('form:has(input[type=password]) button[type=submit]').click(); await until(async () => (await project(page, id)).texts.length === 3, 'saved after signing in again');
    // The database was asleep: the first answers fail. It asks again quietly, says "checking" meanwhile, and nobody is told that they are a guest.
    { let asleep = 3; const wake = async (r) => (asleep-- > 0 ? r.fulfill({ status: 503, json: {} }) : r.continue()); await page.route('**/api/auth/me', wake); await page.goto(base + '/editor'); await page.getByText('Checking your session').first().waitFor(); await until(() => asleep <= 2, 'the first answer failed'); assert.equal(await page.getByRole('button', { name: 'Sign in' }).count(), 0, 'not shown as a guest meanwhile');
      await page.getByText('Sign out').waitFor({ timeout: 12000 }); assert.ok(asleep < 0); assert.equal(await page.getByText(/Could not check your sign-in/).count(), 0); await page.unroute('**/api/auth/me', wake); }
    // The check of the session keeps failing: told, tried again, and saving starts by itself.
    let down = true; await page.route('**/api/auth/me', (r) => (down ? r.fulfill({ status: 503, json: {} }) : r.continue())); await page.goto(base + '/editor'); await page.getByText(/Could not check your sign-in/).waitFor(); await page.screenshot({ path: `${out}/session.png` }); down = false; await page.getByText('Sign out').waitFor({ timeout: 15000 });
  }),
  section('media', async () => {
    const page = await editor('media', { ratio: 'Original' });
    await importFiles(page, 'song.mp3', 'broken.mp4', 'port.mp4', 'land.mp4'); await page.getByText(/"broken.mp4" could not be read/).waitFor();
    const id = await saved(page), json = await project(page, id); assert.deepEqual(json.clips.map((c) => [c.sourceFileName, !!c.audioOnly, c.startPosition]), [['port.mp4', false, 0], ['land.mp4', false, json.clips[0].endPosition], ['song.mp3', true, 0]]); assert.deepEqual(json.primaryVideoDimensions, { width: 360, height: 640 }, 'the first video decides the size');
    const short = await editor('short'); await importFiles(short, 'land.mp4'); const time = (await project(short, await saved(short))).totalTime; assert.ok(time > 3.9 && time < 4.2, `a 4 s video makes a 4 s project, not ${time}`); assert.deepEqual([...page.errors, ...short.errors], []);
  }), section('restore', async () => {
    const page = await editor('restore', { ratio: 'Original' }); await importFiles(page, 'port.mp4'); await saved(page); await importFiles(page, 'red.png'); await page.waitForTimeout(500); const id = await saved(page), size = (p = page) => p.evaluate(() => { const c = [...document.querySelectorAll('canvas')].filter((x) => x.width > 200 && x.height > 200)[0]; return !!c && c.height > c.width; });
    await until(async () => (await share(page, RED)) > .01, 'the image is drawn'); assert.equal(await size(), true);
    await page.reload(); await ready(page); await until(async () => (await share(page, RED)) > .01 || share(page, RED), 'the image is drawn after a reload'); await until(async () => (await share(page, GREEN)) > .2 || share(page, GREEN), 'the video too'); assert.equal(await size(), true); await page.screenshot({ path: `${out}/restore.png` });
    // Another browser: no file is known. The layout stays, a wrong file is explained, the right ones link.
    const far = await open(); await far.context().addCookies(await page.context().cookies()); await far.goto(`${base}/editor?project=${id}`); await far.getByText('Locate files').waitFor(); await until(() => size(far), 'still upright without the file');
    await give(far, await bytes('land.mp4')); await far.getByText('Locate files').click(); await far.getByText(/No file was linked/).waitFor(); await far.screenshot({ path: `${out}/relink.png` });
    await give(far, await bytes('port.mp4', 'red.png')); await far.getByText('Locate files').click(); await until(async () => (await share(far, RED)) > .01 && (await share(far, GREEN)) > .2, 'linked again'); assert.deepEqual([...page.errors, ...far.errors], []);
  }), section('phone', async () => {
    const page = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); await account(page, 'phone'); for (let i = 0; i < 3; i++) await api(page, '/api/projects', { projectJson: {} }); assert.equal((await api(page, '/api/projects', { projectJson: {} })).status, 403);
    await page.reload(); await page.getByRole('heading', { name: 'Your projects' }).waitFor(); const bin = page.getByTitle('Delete project').first(); await bin.waitFor(); await until(async () => (await bin.evaluate((e) => getComputedStyle(e).opacity)) === '1', 'the delete button can be seen without a mouse'); await page.screenshot({ path: `${out}/phone.png` }); await bin.tap(); await until(async () => (await api(page, '/api/projects')).data.projects.length === 2, 'deleted');
  }),
  section('export', async () => {
    const page = await editor('export'); await importFiles(page, 'land.mp4'); await saved(page);
    for (let i = 0; i < 2; i++) { const video = await exportVideo(page); assert.deepEqual(video.streams, ['audio', 'video']); assert.ok(Math.abs(video.duration - 4) < .2, `as long as the project: ${video.duration}`); const loud = execFileSync('sh', ['-c', `ffmpeg -i "${video.path}" -af volumedetect -vn -f null - 2>&1`]).toString().match(/max_volume: (-?[\d.]+)/); assert.ok(+loud[1] > -30, `the sound can be heard: ${loud[1]} dB`); await close(page); }
    assert.deepEqual(page.errors, []);
  }),
  section('missing', async () => {
    // Files that are not linked: asked before exporting. A full storage: the video is still finished and downloaded.
    const page = await editor('missing'); await addText(page); await importFiles(page, 'port.mp4'); const id = await saved(page); await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('port.mp4')); await page.goto(`${base}/editor?project=${id}`); await page.getByText('Locate files').waitFor();
    await page.evaluate(() => { const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...a) { const r = put.apply(this, a); if (this.name === 'recent_videos') this.transaction.abort(); return r; }; });
    const video = await exportVideo(page, async () => { const ask = page.getByRole('dialog', { name: 'Before you export' }); await ask.getByText(/not linked.*port.mp4/).waitFor(); await page.screenshot({ path: `${out}/export-missing.png` }); await ask.getByRole('button', { name: 'Export anyway' }).click(); });
    assert.deepEqual(video.streams, ['video']); await page.getByText(/no copy could be kept/).first().waitFor(); await page.screenshot({ path: `${out}/export-full.png` });
  }), section('storage', async () => {
    const page = await editor('storage'); await addText(page); await saved(page); const names = () => page.evaluate(() => new Promise((ok) => { const r = indexedDB.open('video-editor-local', 1); r.onsuccess = () => { const q = r.result.transaction('recent_videos').objectStore('recent_videos').getAll(); q.onsuccess = () => { r.result.close(); ok(q.result.sort((a, b) => a.createdAt - b.createdAt).map((v) => v.name)); }; }; }));
    // Five older exports, one of them the only one this user may lose, and one of another account.
    await page.evaluate((me) => new Promise((ok) => { const r = indexedDB.open('video-editor-local', 1); r.onupgradeneeded = () => r.result.createObjectStore('recent_videos', { keyPath: 'id' }).createIndex('createdAt', 'createdAt'); r.onsuccess = () => { const t = r.result.transaction('recent_videos', 'readwrite'); ['theirs', 'old-1', 'old-2', 'old-3', 'old-4', 'old-5'].forEach((n, i) => t.objectStore('recent_videos').put({ id: n, name: n + '.mp4', blob: new Blob([new Uint8Array(1048576)], { type: 'video/mp4' }), mimeType: 'video/mp4', thumbnail: null, createdAt: 1000 + i, sizeBytes: 1048576, userId: n === 'theirs' ? 'somebody-else' : i % 2 ? me : undefined })); t.oncomplete = () => { r.result.close(); ok(); }; }; }), page.user.id);
    await page.getByTitle('Recent', { exact: true }).first().click(); const panel = page.getByRole('region', { name: 'Exported videos' }); await panel.getByText(/5 of 5 kept in this browser · 5.00 MB/).waitFor(); assert.equal(await panel.getByText('theirs.mp4').count(), 0, 'the export of another account is not shown');
    // Told first, and Cancel keeps everything.
    const ask = page.getByRole('dialog', { name: 'Before you export' }), go = page.getByRole('button', { name: 'Export', exact: true }); await go.click(); await ask.getByText('old-1.mp4').waitFor(); assert.equal(await ask.getByText('old-2.mp4').count(), 0); await page.screenshot({ path: `${out}/storage-ask.png` });
    const copy = page.waitForEvent('download'); await ask.getByRole('button', { name: 'Download' }).click(); assert.equal((await copy).suggestedFilename(), 'old-1.mp4'); await ask.getByRole('button', { name: 'Cancel' }).click(); assert.equal((await names()).length, 6);
    await exportVideo(page, () => ask.getByRole('button', { name: 'Export anyway' }).click()); await close(page); assert.deepEqual(await names(), ['theirs.mp4', 'old-2.mp4', 'old-3.mp4', 'old-4.mp4', 'old-5.mp4', 'export.mp4']); await panel.getByText('export.mp4').waitFor(); await page.screenshot({ path: `${out}/storage-panel.png` });
    await panel.getByRole('button', { name: 'Delete old-3.mp4' }).click(); await panel.getByText(/4 of 5/).waitFor();
    // Low space: said in the panel and before an export.
    await page.evaluate(() => { navigator.storage.estimate = async () => ({ usage: 9.8e9, quota: 1e10 }); window.dispatchEvent(new Event('clipflow:exports-changed')); }); await panel.getByRole('alert').getByText(/almost full: 190.73 MB left/).waitFor(); await go.click(); await ask.getByText(/almost full/).waitFor(); await ask.getByRole('button', { name: 'Cancel' }).click();
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400); await page.screenshot({ path: `${out}/storage-phone.png` }); await page.setViewportSize({ width: 1440, height: 900 }); if (!(await panel.count())) await page.getByTitle('Recent', { exact: true }).first().click();
    await panel.getByRole('button', { name: 'Delete all' }).click(); await panel.getByText(/0 of 5/).waitFor(); assert.deepEqual(await names(), ['theirs.mp4']); assert.match(page.dialogs.at(-1), /Delete all 4 exported videos.*projects are not touched/); assert.equal((await api(page, '/api/projects')).data.projects.length, 1); assert.deepEqual(page.errors, []);
  }),
  section('room', async () => {
    // All 3 projects are used. The user hears it before any AI works, and only the project they pick and confirm is deleted.
    const page = await editor('room'), list = async () => (await api(page, '/api/projects')).data.projects.map((p) => p.name).sort(), dialog = page.getByRole('dialog', { name: /no room to save|not saved yet/ }); let asked = 0;
    for (const name of ['One', 'Two', 'Three']) assert.equal((await api(page, '/api/projects', { name, aspectRatio: '16:9', projectJson: {} })).status, 201);
    await page.route('**/api/ai/**', (r) => { if (r.request().url().endsWith('/director') && r.request().method() === 'GET') return r.fulfill({ json: { models: ['gemini::gemini-4-hydrogen', 'gemini::gemini-3.5-flash-lite'].map((name) => ({ name, size: 0 })) } }); asked++;
      const path = new URL(r.request().url()).pathname; return r.fulfill({ json: { apiCalls: 1, ...(path.endsWith('/assistant') ? { plan: { steps: [{ kind: 'draw', what: 'the square', text: 'a red square' }] } } : path.endsWith('/review') ? { blind: { subject: 'a square', motion: '', unclear: '' } } : { code: "function draw(ctx,t,w,h){ctx.fillStyle='rgb(224,32,32)';ctx.fillRect(0,0,w,h);}" }) } }); });
    await page.getByRole('button', { name: 'Simple', exact: true }).click(); const words = page.getByLabel('What should happen in your video?'), create = page.getByRole('button', { name: 'Create', exact: true });
    await words.fill('a red square'); await create.click(); await dialog.waitFor(); await page.screenshot({ path: `${out}/room-before.png` });
    await dialog.getByRole('button', { name: 'Cancel' }).click(); await dialog.waitFor({ state: 'detached' }); assert.deepEqual([asked, await words.inputValue(), await list()], [0, 'a red square', ['One', 'Three', 'Two']], 'nothing started, nothing lost');
    await create.click(); await dialog.getByRole('button', { name: 'Delete Two' }).click(); await dialog.getByText('This cannot be undone.', { exact: false }).waitFor(); await page.screenshot({ path: `${out}/room-confirm.png` }); await dialog.getByRole('button', { name: 'Keep it' }).click();
    await page.keyboard.press('Delete'); assert.equal((await list()).length, 3, 'asking is not deleting'); assert.equal(asked, 0);
    await dialog.getByRole('button', { name: 'Delete Two' }).click(); await dialog.getByRole('button', { name: 'Yes, delete it' }).click(); await dialog.waitFor({ state: 'detached' });
    await until(async () => (await share(page, RED)) > 0.9, 'the work goes on by itself'); const id = await saved(page); assert.equal((await project(page, id)).generatedCanvases.length, 1); assert.deepEqual(await list(), ['One', 'Three', 'Untitled project']);
    // Without a question at the start: the refused save asks, and the open work is saved after deleting. Going on without saving is never asked again by itself.
    await page.evaluate(() => localStorage.setItem('clipflow:view', 'advanced')); await page.goto(base + '/editor'); await start(page); await ready(page); await addText(page); await dialog.waitFor(); await page.screenshot({ path: `${out}/room-later.png` });
    await dialog.getByRole('button', { name: 'Continue without saving' }).click(); await addText(page); await page.waitForTimeout(5000); assert.equal(await dialog.count(), 0); assert.equal(await texts(page), 2); assert.equal((await list()).length, 3);
    // Deleting fails: said, and nothing is lost. Then it works.
    await page.getByRole('button', { name: 'Not saved: project limit' }).click(); await page.route(/api\/projects\/[0-9a-f-]{36}$/, (r) => r.fulfill({ status: 500, json: {} }), { times: 1 });
    await dialog.getByRole('button', { name: 'Delete One' }).click(); await dialog.getByRole('button', { name: 'Yes, delete it' }).click(); await dialog.getByRole('alert').waitFor(); assert.equal((await list()).length, 3);
    await dialog.getByRole('button', { name: 'Yes, delete it' }).click(); await dialog.waitFor({ state: 'detached' }); const next = await saved(page); assert.notEqual(next, id); assert.equal((await project(page, next)).texts.length, 2, 'the open work is saved at once'); assert.deepEqual(await list(), ['Three', 'Untitled project', 'Untitled project']);
    assert.deepEqual(page.errors, []); assert.deepEqual(page.dialogs, []);
  }),
  section('limits', async () => {
    const page = await open(), owner = (await account(page, 'limits')).email, wrong = 'Incorrect email or password.';
    const send = async (path, ip, body) => { const r = await fetch(base + path, { method: 'POST', headers: { 'x-nf-client-connection-ip': ip + run }, body: JSON.stringify(body) }); return { status: r.status, wait: +r.headers.get('retry-after'), error: (await r.json()).error, cookie: r.headers.get('set-cookie') }; };
    const user = (ip, password, email = owner) => send('/api/auth/login', ip, { email, password }), admin = (ip, password) => send('/api/admin/login', ip, { password }), count = (list, status) => list.filter((r) => r.status === status).length;
    // 20 guesses at the same moment: five are checked, and then even the right password has to wait.
    const guesses = await Promise.all(Array.from({ length: 20 }, () => user('a', 'guess'))); assert.deepEqual([count(guesses, 401), count(guesses, 429)], [5, 15]); assert.equal(guesses.find((r) => r.status === 401).error, wrong);
    const late = await user('a', 'password-1'); assert.equal(late.status, 429); assert.match(late.error, /^Too many attempts. Try again in 15 minutes.$/); assert.ok(late.wait > 800 && late.wait <= 900); assert.equal(late.cookie, null);
    assert.equal((await user('b', 'password-1')).status, 200, 'the owner can still sign in from another address'); assert.equal((await user('a', 'guess', owner.toUpperCase() + ' ')).status, 429, 'another spelling is the same account');
    // An address that does not exist is limited in the same way, so nothing is given away.
    const nobody = []; for (let i = 0; i < 6; i++) nobody.push(await user('c', 'guess', `nobody-${run}@test.invalid`)); assert.deepEqual(nobody.map((r) => r.status), [401, 401, 401, 401, 401, 429]);
    // One address, many accounts: 30. The next address is not affected.
    const many = await Promise.all(Array.from({ length: 34 }, (_, i) => user('d', 'guess', `many-${i}-${run}@test.invalid`))); assert.equal(count(many, 401), 30); assert.equal(count(many, 429), 4);
    // One account, many addresses: 20 in all (five were used above, the right one was given back).
    const spread = []; for (let i = 0; i < 17; i++) spread.push((await user('e' + i, 'guess')).status); assert.equal(spread.filter((s) => s === 401).length, 15); assert.equal(spread.at(-1), 429);
    // Right passwords never add up, and the wait ends.
    const second = (await account(page, 'limits2')).email; for (let i = 0; i < 25; i++) assert.equal((await user('f', 'password-1', second)).status, 200); await query("UPDATE login_attempts SET ends_at = now() - interval '1 second'"); assert.equal((await user('a', 'password-1')).status, 200, 'after the wait');
    // Admin.
    const tries = await Promise.all(Array.from({ length: 9 }, () => admin('g', 'guess'))); assert.deepEqual([count(tries, 401), count(tries, 429)], [5, 4]); const blocked = await admin('g', 'test-admin'); assert.equal(blocked.status, 429); assert.equal(blocked.cookie, null); assert.equal((await admin('h', 'test-admin')).status, 200);
    // What a person sees, and nothing readable is stored.
    const seen = await open({ extraHTTPHeaders: { 'x-nf-client-connection-ip': 'g' + run } }); await seen.goto(base + '/settings'); await seen.locator('input[type=password]').fill('test-admin'); await seen.keyboard.press('Enter'); await seen.getByText(/Too many attempts. Try again in/).waitFor(); await seen.screenshot({ path: `${out}/limit-admin.png` });
    const rows = (await query('SELECT key FROM login_attempts')).flat(); assert.ok(rows.length && rows.every((k) => /^[0-9a-f]{64}$/.test(k)));
  }),
  section('cloud', async () => {
    // Bug 30. A cloud copy without a clip is only marked, unmarked by undo, and deleted after a week if no project uses it.
    const page = await open(), me = await account(page, 'cloud'), file = (n) => `clipflow/bg-removed/${me.id}/${n}`, json = (...names) => ({ projectJson: { clips: names.map((n) => ({ bgRemoved: { publicId: file(n) } })) } });
    const id = (await api(page, '/api/projects', json('a', 'b'))).data.project.id, put = (...names) => api(page, '/api/projects/' + id, json(...names), 'PUT'), list = () => api(page, '/api/projects'), gone = async (n) => (await external()).filter((e) => e.form?.public_id === file(n)).length, older = (n, days) => query('UPDATE cloud_deletions SET marked_at = now() - make_interval(days => $2) WHERE public_id = $1', [file(n), days]);
    await put('b'); assert.equal((await marks(file('a'))).length, 1); await put('a', 'b'); assert.equal((await marks(file('a'))).length, 0, 'undo takes the mark away');
    await put('b'); await older('a', 6); await list(); assert.equal(await gone('a'), 0, 'kept for a week');
    // Marked, old, but another project of the user has it: never deleted.
    const second = (await api(page, '/api/projects', json())).data.project.id; await query("UPDATE projects SET project_json = $1::jsonb WHERE id = $2", [JSON.stringify(json('a').projectJson), second]); await older('a', 8); await list(); await until(async () => (await marks(file('a'))).length === 0, 'off the list'); assert.equal(await gone('a'), 0, 'a project uses it');
    await api(page, '/api/projects/' + second, undefined, 'DELETE'); assert.equal((await marks(file('a'))).length, 1, 'deleting the project marks it'); await older('a', 8); await control({ cloudFail: true }); await list(); await until(async () => (await gone('a')) === 1, 'tried'); await page.waitForTimeout(300); await control({ cloudFail: false }); assert.equal((await marks(file('a'))).length, 1, 'a failed deletion is tried again later'); await older('a', 8); await list(); await until(async () => (await marks(file('a'))).length === 0, 'deleted'); assert.equal(await gone('a'), 2); assert.equal(await gone('b'), 0);
    await api(page, '/api/bg-removed', { publicIds: [file('c'), 'clipflow/bg-removed/somebody/x'] }, 'DELETE'); assert.equal((await marks(file('c'))).length, 1); assert.equal((await marks('clipflow/bg-removed/somebody/x')).length, 0);
  }), section('undo', async () => {
    // Bug 27. Remove a background-removed clip, undo, reload: its copy in this browser is still there.
    const page = await editor('undo'); await importFiles(page, 'port.mp4', 'land.mp4'); const id = await saved(page), json = await project(page, id), BLUE = [32, 64, 192], publicId = `clipflow/bg-removed/${page.user.id}/clip`; json.clips.find((c) => c.sourceFileName === 'port.mp4').bgRemoved = { assetId: 'asset', publicId, url: 'https://res.cloudinary.com/x' }; json.clips.find((c) => c.sourceFileName === 'land.mp4').bgRemoved = { assetId: 'asset2' }; await api(page, '/api/projects/' + id, { projectJson: json }, 'PUT');
    const local = (add, assetId) => page.evaluate(([b, projectId, assetId]) => new Promise((ok) => { const r = indexedDB.open('clipflow-bg-removed', 1); r.onupgradeneeded = () => r.result.createObjectStore('clips', { keyPath: 'assetId' }).createIndex('projectId', 'projectId'); r.onsuccess = () => { const s = r.result.transaction('clips', 'readwrite').objectStore('clips'); if (b) s.put({ assetId, projectId, blob: new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], { type: 'video/mp4' }), createdAt: Date.now() - 120000 }); const q = s.count(); q.onsuccess = () => { r.result.close(); ok(q.result); }; }; }), [add, id, assetId]);
    for (const [name, assetId] of [['port.mp4', 'asset'], ['land.mp4', 'asset2']]) await local((await readFile(FILES[name])).toString('base64'), assetId); await page.reload(); await ready(page); const green = async () => (await share(page, GREEN)) > .1; await until(green, 'the copy of this browser is shown').catch(async (e) => { await page.screenshot({ path: `${out}/undo.png` }); throw e; });
    await page.getByText('port.mp4').first().click(); await page.keyboard.press('Delete'); await until(async () => !(await green()), 'the clip is gone'); await page.getByTitle('Seek', { exact: true }).click(); await until(async () => (await share(page, BLUE)) > .1, 'the second clip has its copy too'); await page.getByTitle('Go to start', { exact: true }).click(); await until(async () => (await project(page, id)).clips.length === 1, 'saved without it'); assert.equal((await marks(publicId)).length, 1); await page.waitForTimeout(500);
    await page.keyboard.press('Control+z'); await until(green, 'undo brings it back'); await until(async () => (await project(page, id)).clips.length === 2, 'saved again'); assert.equal((await marks(publicId)).length, 0); assert.equal(await local(), 2, 'the local copy was not deleted'); await page.reload(); await ready(page); await until(green, 'still there after a reload'); assert.deepEqual(page.errors, []);
  }), section('othertab', async () => {
    // Signing in or out in another tab is noticed when this tab gets the focus, without touching its work.
    const page = await open(), focus = (p) => p.evaluate(() => window.dispatchEvent(new Event('focus'))), signedIn = (p) => p.locator('button[aria-haspopup=menu]').count(); await start(page); await page.getByRole('button', { name: /Continue as guest/ }).click(); await ready(page); await addText(page); await addText(page); await page.screenshot({ path: `${out}/othertab0.png` }); assert.equal(await texts(page), 2);
    const other = await page.context().newPage(); await other.goto(base + '/editor'); await account(other, 'tab-a'); await focus(page); await saved(page); assert.equal(await texts(page), 2, 'the work of the guest is still there, and saved'); const id = new URL(page.url()).searchParams.get('project'); assert.equal((await project(page, id)).texts.length, 2);
    await api(other, '/api/auth/logout', {}); await addText(page); await focus(page); await page.getByText(/signed out in another tab/).waitFor(); assert.equal(await texts(page), 3); await page.screenshot({ path: `${out}/othertab.png` });
    // Another account: the open project must not be saved into it.
    await account(other, 'tab-b'); await focus(page); await page.getByText(/Another account is signed in now/).waitFor(); await addText(page); await page.waitForTimeout(5500); assert.equal(await texts(page), 4); assert.equal((await api(other, '/api/projects')).data.projects.length, 0, 'nothing went into the other account');
    await api(other, '/api/auth/login', { email: `tab-a-${run}@test.invalid`, password: 'password-1' }); await focus(page); await until(async () => (await project(page, id)).texts.length === 4, 'the first account again: saved'); assert.deepEqual(page.errors, []);
  }),
  // next section
  ]);
  // Alone, because it acts on the whole server: the table for the limits is missing.
  if (!only || only.includes('notable')) await section('notable', async () => {
    const page = await open(), me = await account(page, 'notable'), owner = me.email, user = (ip, password) => fetch(base + '/api/auth/login', { method: 'POST', headers: { 'x-nf-client-connection-ip': ip + run }, body: JSON.stringify({ email: owner, password }) }).then((r) => r.status);
    await control({ missing: 'login_attempts' }); try {
      for (let i = 0; i < 8; i++) assert.equal(await user('x', 'password-1'), 200, 'sign-in works'); const bad = []; for (let i = 0; i < 6; i++) bad.push(await user('y', 'guess')); assert.deepEqual(bad, [401, 401, 401, 401, 401, 429], 'still limited by this server'); assert.equal(await user('x', 'password-1'), 200);
      await control({ missing: 'cloud_deletions' }); const id = (await api(page, '/api/projects', { projectJson: { clips: [{ bgRemoved: { publicId: `clipflow/bg-removed/${me.id}/z` } }] } })).data.project.id; assert.equal((await api(page, '/api/projects/' + id, { projectJson: {} }, 'PUT')).status, 200, 'saving works'); assert.equal((await api(page, '/api/projects')).status, 200);
    } finally { await control({ missing: '' }); }
  });
} finally { await browser.close(); }

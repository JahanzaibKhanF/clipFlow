// Accounts, saving, reopening, media, export and storage in real Chrome, against the REAL API routes on a throwaway
// database. Never run it against a server that has real keys; the first check below refuses that.
//   1. PORT=3199 PGLITE_MODULE=... node tests/support/fake-db.mjs
//   2. In a copy of the app WITHOUT any .env file: DATABASE_URL=postgresql://t:t@db.test.invalid/t JWT_SECRET=test
//      CLOUDINARY_CLOUD_NAME=fake CLOUDINARY_API_KEY=fake CLOUDINARY_API_SECRET=fake GOOGLE_CLIENT_ID=fake GOOGLE_CLIENT_SECRET=fake
//      NODE_OPTIONS="--import <repo>/tests/support/fake-services.mjs" npx next dev -p 3100
//   3. BASE_URL=http://localhost:3100 PLAYWRIGHT_MODULE=... node tests/editor-bugs.browser.mjs
// ONLY=api,google,... picks sections.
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
/** A fresh browser profile. The file picker returns files from the browser's private file system, whose handles behave like real ones. */
async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...options }), page = await context.newPage(); page.setDefaultTimeout(20000); page.dialogs = []; page.errors = [];
  page.on('dialog', (d) => { page.dialogs.push(`${d.type()}: ${d.message()}`); d.accept().catch(() => {}); }); page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript(() => { window.showOpenFilePicker = async () => { const root = await navigator.storage.getDirectory(); return Promise.all((window.__pick ?? []).map((n) => root.getFileHandle(n))); }; });
  await page.route(/cloudinary\.com|google\.com|googleapis\.com/, (r) => r.abort()); await page.goto(base + '/editor'); return page;
}
const api = (page, path, body, method = body ? 'POST' : 'GET') => page.evaluate(async ([u, method, b]) => { const r = await fetch(u, { method, ...(b ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : {}) }); return { status: r.status, data: await r.json().catch(() => null) }; }, [path, method, body]);
const account = async (page, name) => { const r = await api(page, '/api/auth/signup', { email: `${name}-${run}@test.invalid`, password: 'password-1' }); assert.equal(r.status, 200); return r.data.user; };
const texts = (page) => page.locator('.video-text').count(), addText = async (page) => { await page.getByTitle('Text', { exact: true }).first().click(); await page.locator('button:has(svg.lucide-plus)').first().click(); };
const ready = (page) => page.getByTitle('Media', { exact: true }).first().waitFor({ timeout: 45000 });
async function start(page, ratio = '16:9') { const create = page.getByRole('button', { name: 'Create', exact: true }); await page.getByText(/Your projects|Start creating/).first().waitFor(); if (await create.count()) await create.click(); await page.getByText('New composition', { exact: true }).click(); await page.getByRole('button', { name: new RegExp('^' + ratio) }).click(); await page.getByRole('button', { name: 'Create Project' }).click(); }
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
    await until(async () => (await external()).some((e) => e.form?.public_id === own), 'the own file is deleted'); assert.ok(!(await external()).some((e) => e.form?.public_id === file), 'the file of the other user is not');
    assert.equal((await api(page, '/api/projects/not-an-id')).status, 404);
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
    await addText(page); await page.locator('button[aria-haspopup=menu]').click(); await page.getByRole('menuitem', { name: 'Sign out' }).click(); await page.getByText('New composition', { exact: true }).waitFor(); assert.ok(!page.url().includes('project='));
    // The link asks for an account and opens after signing in.
    await page.goto(`${base}/editor?project=${id}`); await page.getByText('Your projects').or(page.getByText('Start creating')).first().waitFor(); await page.getByRole('button', { name: 'Sign in' }).first().click(); const form = page.locator('form'), send = form.locator('button[type=submit]');
    await form.locator('input[type=email]').fill(page.user.email); await form.locator('input[type=password]').fill('wrong-password'); await send.click(); await page.getByText('Incorrect email or password.').waitFor();
    await page.route('**/api/auth/login', (r) => r.abort(), { times: 1 }); await send.click(); await page.getByText('Could not reach the server.').waitFor(); assert.equal(await send.isEnabled(), true, 'the button is usable again');
    await form.locator('input[type=password]').fill('password-1'); await send.click(); await ready(page); await until(async () => (await texts(page)) === 2, 'the last edit was saved before signing out');
    // The session ends on the server while the project is open.
    const cookies = await page.context().cookies(); await page.context().clearCookies(); await addText(page); await page.getByText(/You were signed out/).waitFor(); assert.equal(await texts(page), 3); await page.context().addCookies(cookies);
    await page.getByRole('button', { name: 'Sign in' }).first().click(); await page.locator('form input[type=email]').fill(page.user.email); await page.locator('form input[type=password]').fill('password-1'); await page.locator('form button[type=submit]').click(); await until(async () => (await project(page, id)).texts.length === 3, 'saved after signing in again');
    // The check of the session fails once: told, tried again, and saving starts by itself.
    let down = true; await page.route('**/api/auth/me', (r) => (down ? r.fulfill({ status: 503, json: {} }) : r.continue())); await page.goto(base + '/editor'); await page.getByText(/Could not check your sign-in/).waitFor(); await page.screenshot({ path: `${out}/session.png` }); down = false; await page.getByText('Sign out').waitFor({ timeout: 15000 });
  }),
  // next section
  ]);
} finally { await browser.close(); }

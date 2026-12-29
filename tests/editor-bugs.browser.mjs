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
const section = (name, test) => (!only || only.includes(name) ? test().then(() => console.log('ok', name)) : undefined);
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
  }),
  // next section
  ]);
} finally { await browser.close(); }

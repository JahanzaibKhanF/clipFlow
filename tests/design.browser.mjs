// The look of the app: screenshots of the start page, Simple view and Advanced (desktop, phone, light mode),
// each checked for small text, weak contrast and the old colours. No AI, no database: every answer is made up here.
// OUT_DIR=<folder> decides where the pictures go. ONLY=desktop,phone,light picks parts.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://localhost:3000', out = process.env.OUT_DIR || '/tmp/clipflow-design', only = process.env.ONLY?.split(',');
mkdirSync(out, { recursive: true });
const code = `function draw(ctx,t,w,h){ctx.clearRect(0,0,w,h);ctx.fillStyle='#8fb7a4';ctx.beginPath();ctx.arc(w*.3+w*.4*((t/5)%1),h*.6,h*.2,0,7);ctx.fill();}`;
const MODELS = ['gemini::gemini-4-hydrogen', 'gemini::gemini-3.8-flash', 'gemini::gemini-3.5-flash-lite'].map((name) => ({ name, size: 0 }));
const project = { graphics: [{ id: 'g1', code, prompt: 'a ball rolling', startTime: 0, endTime: 6, zIndex: 1, animation: 'none' }], texts: [] };
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });

/** Text below 13px, words that are hard to read on their own background, and purple anywhere. */
const look = (page) => page.evaluate(() => {
  const rgb = (s) => { const m = s.match(/[\d.]+/g)?.map(Number); return m ? [m[0], m[1], m[2], m[3] ?? 1] : null; };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const purple = (c) => c && c[3] > .05 && c[2] > 150 && c[0] > 90 && c[2] - c[1] > 70;
  const back = (e) => { const stack = []; for (let n = e; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.backgroundImage !== 'none') return null; const c = rgb(s.backgroundColor); if (c?.[3]) { stack.push(c); if (c[3] === 1) break; } } return stack.reverse().reduce((b, c) => over(c, b), [255, 255, 255]); };
  const small = new Set(), weak = new Set(), old = new Set();
  for (const e of document.querySelectorAll('body *')) {
    const s = getComputedStyle(e), box = e.getBoundingClientRect(); if (!box.width || !box.height || s.visibility === 'hidden' || e.closest('nextjs-portal')) continue;
    // The colours a user can pick from are not the look of the app.
    if (!e.matches('.w-5.h-5.cursor-pointer')) for (const k of ['color', 'backgroundColor', 'borderTopColor', 'fill', 'stroke']) if ((k !== 'borderTopColor' || parseFloat(s.borderTopWidth)) && purple(rgb(s[k]))) old.add(`${k} ${s[k]} ${e.className}`);
    const words = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim(); if (!words || e.closest('.sr-only')) continue;
    if (parseFloat(s.fontSize) < 13) small.add(`${s.fontSize} "${words.slice(0, 40)}"`);
    if (e.closest(':disabled') || [...document.querySelectorAll('video,img,canvas')].some((m) => m.parentElement.contains(e))) continue;
    const c = rgb(s.color), b = back(e); let opacity = 1; for (let n = e; n; n = n.parentElement) opacity *= +getComputedStyle(n).opacity;
    if (!c || !b) continue; const f = over([c[0], c[1], c[2], c[3] * opacity], b), [x, y] = [lum(f), lum(b)].sort((p, q) => q - p), ratio = (x + .05) / (y + .05);
    if (ratio < 4.5) weak.add(`${ratio.toFixed(1)} "${words.slice(0, 40)}" ${s.color} on ${b.map(Math.round)}`);
  }
  return { small: [...small], weak: [...weak], old: [...old] };
});

async function shots(name, device, theme) {
  const context = await browser.newContext(device ?? { viewport: { width: 1440, height: 900 } }), page = await context.newPage(), errors = [], found = {}; page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));
  if (theme === 'light') await context.addInitScript(() => { if (window === top) localStorage.setItem('clipflow-theme', 'light'); });
  const row = (id, title, aspect_ratio) => ({ id, name: title, aspect_ratio, thumbnail_url: null, updated_at: '2026-12-28T10:00:00Z' });
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/api/auth/me') return r.fulfill({ json: { user: { id: 'u1', email: 'someone@test.invalid', displayName: 'Someone' } } });
    if (path === '/api/projects') return r.fulfill({ json: r.request().method() === 'GET' ? { projects: [row('p1', 'Rolling ball', '16:9'), row('p2', 'Birthday', '9:16'), row('p3', 'Shop intro', '1:1')] } : { project: row('p1', 'Rolling ball', '16:9') } });
    if (path === '/api/projects/p1') return r.fulfill({ json: { project: { ...row('p1', 'Rolling ball', '16:9'), project_json: { version: 1, generatedCanvases: project.graphics.map((g) => ({ ...g, x: 0, y: 0, width: 640, height: 360, opacity: 1, rotation: 0 })), texts: [], totalTime: 6 } } } });
    if (path === '/api/ai/assistant') return r.fulfill({ json: { plan: { steps: [{ kind: 'draw', what: 'the ball', text: 'a ball rolling' }] }, apiCalls: 1 } });
    if (path === '/api/ai/director' && r.request().method() === 'GET') return r.fulfill({ json: { models: MODELS } });
    if (path === '/api/ai/graphics-agent') return r.request().method() === 'GET' ? r.continue() : r.fulfill({ json: { code, apiCalls: 1 } });
    if (path === '/api/ai/graphics-agent/review') return r.fulfill({ json: { blind: { blind: { subject: 'a ball', motion: 'rolling', unclear: '' } }, apiCalls: 1 } });
    return r.fulfill({ json: {} });
  });
  const keep = async (what) => { await page.waitForTimeout(500); await page.screenshot({ path: `${out}/${name}-${what}.png` }); found[what] = await look(page); };
  await page.goto(`${base}/editor`); await page.getByText('Rolling ball').waitFor(); await page.getByLabel('Describe your video').waitFor(); await page.waitForLoadState('networkidle').catch(() => {}); await keep('start');
  // The prompt of the start page goes straight to work, once.
  await page.getByLabel('Describe your video').fill('a ball rolling'); await page.getByRole('button', { name: 'Start', exact: true }).click(); await page.getByText('Drew the ball').waitFor().catch(async (e) => { await page.screenshot({ path: `${out}/${name}-failed.png` }); throw e; }); await page.getByRole('button', { name: 'Pause' }).click(); await keep('simple');
  assert.equal(await page.getByText('Drew the ball').count(), 1);
  await page.getByRole('button', { name: 'Advanced', exact: true }).click(); await page.waitForTimeout(800);
  if (!device) { await page.getByTitle('Text', { exact: true }).click(); await page.locator('button:has(svg.lucide-plus)').first().click(); await page.locator('.video-text').click(); }
  await keep('advanced');
  assert.deepEqual(errors, []); await context.close(); return found;
}
const parts = { desktop: () => shots('desktop'), phone: () => shots('phone', devices['Pixel 7']), light: () => shots('light', undefined, 'light'), 'phone-light': () => shots('phone-light', devices['Pixel 7'], 'light') };
try {
  const all = await Promise.all(Object.entries(parts).filter(([n]) => !only || only.includes(n)).map(async ([n, run]) => [n, await run()]));
  let bad = 0; for (const [n, found] of all) for (const [page, r] of Object.entries(found)) for (const [kind, list] of Object.entries(r)) for (const line of list) { bad++; console.log(`${n} ${page} ${kind}: ${line}`); }
  assert.equal(bad, 0, `${bad} places to fix`); console.log('design ok');
} finally { await browser.close(); }

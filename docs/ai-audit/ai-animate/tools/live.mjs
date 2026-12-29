// MAKES REAL MODEL CALLS: one Fast run, one "change it", one Best run, through the AI Animate panel of the real editor.
//   PLAYWRIGHT_MODULE=... BASE_URL=http://localhost:3000 node live.mjs <outDir> <fast prompt> <change> <best prompt>
// Hard caps for the whole session, failed calls included: 6 writer and 15 reviewer calls. Past a cap the page gets a
// daily-limit reply, as if Google had sent it.
import { mkdirSync, writeFileSync } from 'node:fs'; import http from 'node:http';
import { saveSet } from '../../graphics-gemini/tools/lib.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright'), BASE = process.env.BASE_URL || 'http://localhost:3000';
const [out, fast, change, best] = process.argv.slice(2), CAP = { writer: 6, reviewer: 15 }, used = { writer: 0, reviewer: 0 }, log = []; mkdirSync(out, { recursive: true });
const post = (path, body) => new Promise((done, fail) => { const r = http.request(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, (m) => { let t = ''; m.on('data', (d) => (t += d)); m.on('end', () => { try { done({ status: m.statusCode, json: JSON.parse(t) }); } catch { done({ status: 502, json: { error: 'no JSON' } }); } }); }); r.on('error', fail); r.end(JSON.stringify(body)); });
const browser = await chromium.launch({ executablePath: '/bin/google-chrome', args: ['--no-sandbox'] }), page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage(); page.setDefaultTimeout(60000);
page.on('pageerror', (e) => console.log('pageerror', e.message)); let run = 'fast', n = 0; const seen = new Set();
await page.route('**/api/ai/graphics-agent**', async (r) => {
  const body = r.request().postDataJSON(), path = new URL(r.request().url()).pathname, kind = path.endsWith('/review') ? 'reviewer' : 'writer', model = (body.reviewer ?? body.model).split('::')[1], t = Date.now();
  const last = body.sets?.at(-1); if (last && !seen.has(last[8])) { seen.add(last[8]); saveSet(out, `${run}-${n}`, last); }
  const full = used[kind] >= CAP[kind]; if (!full) used[kind]++;
  const reply = full ? { status: 429, json: { error: 'Daily limit of this test reached.', code: 'rate_limit', apiCalls: 0 } } : await post(path, body), d = reply.json;
  if (kind === 'writer' && reply.status === 200) writeFileSync(`${out}/${run}-${++n}-code.js`, d.code + '\n');
  const row = { run, kind, what: body.mode ?? (body.runError ? 'repair' : body.change ? 'change' : body.problems ? 'fix' : `take ${body.take}`), model, status: reply.status, capped: full || undefined, seconds: Math.round((Date.now() - t) / 1000), n, asked: body.problems, runError: body.runError, blind: d.blind, order: d.order, why: d.why, problems: d.problems, verdict: d.verdict, change: d.change, changes: d.changes, error: d.error, reason: d.debugUpstream?.reason };
  log.push(row); writeFileSync(`${out}/log.json`, JSON.stringify({ used, log }, null, 1)); console.log(`[writer ${used.writer}/6 | reviewer ${used.reviewer}/15]`, run, row.what, model, reply.status, row.seconds + 's', d.error ?? '');
  await r.fulfill(reply).catch(() => {});
});
const ready = page.getByText('Choose an aspect ratio'), done = () => page.getByRole('button', { name: 'Cancel', exact: true }).waitFor({ state: 'detached', timeout: 2400000 }), panel = () => page.getByTitle('AI Animate', { exact: true }).click();
const said = async (name) => { await page.waitForTimeout(600); await page.screenshot({ path: `${out}/${name}.png` }); console.log(name, (await page.getByRole('alert').allInnerTexts()).join(' '), (await page.getByRole('radio').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join(' | ')); };
const make = async (prompt, mode, background) => { await page.getByLabel('What should be animated?').fill(prompt); await page.getByLabel('Duration').selectOption('6'); await page.getByLabel('Background').selectOption(background); await page.getByRole('tab', { name: mode }).click(); await page.getByRole('button', { name: 'Create animation' }).click(); await page.waitForTimeout(3000); };
await page.goto(BASE + '/editor', { timeout: 90000 }); await page.evaluate(() => sessionStorage.setItem('clipflow-guest-start-ack', '1'));
for (; !await ready.isVisible(); await page.waitForTimeout(300)) await page.getByText('New composition', { exact: true }).click({ timeout: 2000 }).catch(() => {});
await page.getByRole('button', { name: /^16:9/ }).click(); await page.getByRole('button', { name: 'Create Project' }).click(); await panel();
await make(fast, 'Fast', 'none'); await done(); await said('fast-result');
if (await page.getByRole('radio').count()) {
  await page.getByRole('button', { name: 'Add to timeline' }).click(); await page.locator('.video-generated-canvas').waitFor(); run = 'change';
  await page.getByLabel('What should change?').fill(change); await page.getByRole('button', { name: 'Change it' }).click(); await page.waitForTimeout(3000); await done(); await said('change-result');
  const use = page.getByRole('button', { name: 'Use the new version' }); if (await use.count()) { await use.click(); await said('change-accepted'); }
}
run = 'best'; await make(best, 'Best', 'scene'); await page.waitForTimeout(20000); await page.screenshot({ path: `${out}/best-working.png` }); await done(); await said('best-result'); await browser.close();

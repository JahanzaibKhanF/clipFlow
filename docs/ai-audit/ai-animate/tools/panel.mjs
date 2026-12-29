// MAKES REAL MODEL CALLS through the AI Animate panel: node panel.mjs <outDir> <name> <Fast|Best> "<prompt>" <max writer calls> <max reviewer calls>
// Past a limit the page gets a daily-limit reply. A model whose day is over in the quota ledger is refused by our server and not counted.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright'), BASE = process.env.BASE_URL || 'http://localhost:3000';
const [out, name, mode, prompt, W, R] = process.argv.slice(2), used = { writer: 0, reviewer: 0 }, max = { writer: Number(W), reviewer: Number(R) }; mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: '/bin/google-chrome', args: ['--no-sandbox'] }), page = await (await b.newContext({ viewport: { width: 1440, height: 1200 } })).newPage(); page.setDefaultTimeout(60000);
const spent = (m) => { try { return (JSON.parse(readFileSync(process.env.GEMINI_QUOTA_FILE || tmpdir() + '/clipflow-gemini-quota.json')).count[m] ?? 0) >= 20 && !m.includes('lite'); } catch { return false; } };
await page.route('**/api/ai/graphics-agent**', async (r) => {
  const body = r.request().postDataJSON(), kind = r.request().url().endsWith('/review') ? 'reviewer' : 'writer', model = (body.reviewer ?? body.model).split('::')[1];
  if (spent(model)) return r.continue();
  if (used[kind] >= max[kind]) return r.fulfill({ status: 429, json: { error: 'Daily limit of this test reached.', code: 'rate_limit', apiCalls: 0 } });
  used[kind]++; console.log(kind, used[kind], model, body.mode ?? body.effort ?? ''); await r.continue();
});
await page.goto(BASE + '/editor', { timeout: 90000 }); await page.evaluate(() => sessionStorage.setItem('clipflow-guest-start-ack', '1'));
for (const st = page.getByText('Choose an aspect ratio'); !await st.isVisible(); await page.waitForTimeout(300)) await page.getByText('New composition', { exact: true }).click({ timeout: 2000 }).catch(() => {});
await page.getByRole('button', { name: /^16:9/ }).click(); await page.getByRole('button', { name: 'Create Project' }).click(); await page.getByTitle('AI Animate', { exact: true }).click();
await page.getByLabel('What should be animated?').fill(prompt); await page.getByRole('tab', { name: mode }).click(); const t0 = Date.now(); await page.getByRole('button', { name: 'Create animation' }).click(); await page.waitForTimeout(500);
const seen = [], cancel = page.getByRole('button', { name: 'Cancel', exact: true }); let shots = 0, firstRough, firstDrawing;
while (await cancel.count()) {
  const s = Math.round((Date.now() - t0) / 1000), now = await page.locator('[role=group][aria-label^="Progress of"]').allInnerTexts(), notice = await page.locator('p[role=status]').allInnerTexts(), rough = await page.getByLabel(/^Rough preview of/).filter({ visible: true }).count();
  seen.push({ s, progress: now.map((x) => x.replace(/\s+/g, ' ')), notice }); if (rough && firstRough === undefined) firstRough = s; if (firstDrawing === undefined && await page.getByRole('button', { name: 'Add to timeline' }).count()) firstDrawing = s;
  if (rough && shots < 4 && s >= (firstRough ?? 0) + shots * 12) await page.screenshot({ path: `${out}/${name}-rough-${++shots}.png` });
  await page.waitForTimeout(1500);
}
const seconds = Math.round((Date.now() - t0) / 1000); await page.getByText('Details', { exact: true }).click(); await page.waitForTimeout(800); await page.screenshot({ path: `${out}/${name}-result.png` });
const details = (await page.locator('details li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')), errors = await page.getByRole('alert').allInnerTexts();
if (await page.getByRole('button', { name: 'Compare them large' }).count()) { await page.getByRole('button', { name: 'Compare them large' }).click(); await page.waitForTimeout(2500); await page.screenshot({ path: `${out}/${name}-compare.png` }); }
const drawings = await page.evaluate(() => new Promise((ok) => { const q = indexedDB.open('clipflow-ai-animate'); q.onsuccess = () => { const g = q.result.transaction('drawings').objectStore('drawings').getAll(); g.onsuccess = () => ok(g.result.map(({ thumb, ...d }) => d)); }; }));
for (const d of drawings) writeFileSync(`${out}/${name}-${d.name.replace(' ', '-').toLowerCase()}.js`, d.code + '\n');
const summary = { prompt, mode, seconds, firstRough, firstDrawing, used, details, errors, drawings: drawings.map(({ code, ...d }) => d) }; writeFileSync(`${out}/${name}.json`, JSON.stringify({ ...summary, seen }, null, 1)); console.log(JSON.stringify(summary, null, 1)); await b.close();

// MAKES ONE REAL MODEL CALL and records its live stream: node stream.mjs <out.json> <model> <low|medium> "<prompt>" [startWithinMs]
// Saved: when each line arrived, the text, the timings and the code. The recordings are replayed by tests/ai-animate.browser.mjs.
import http from 'node:http'; import { writeFileSync } from 'node:fs';
const [out, model, effort, prompt, limit] = process.argv.slice(2), t0 = Date.now(), lines = []; let rest = '';
const r = http.request((process.env.BASE_URL || 'http://localhost:3000') + '/api/ai/graphics-agent', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' } }, (m) => {
  m.setEncoding('utf8'); m.on('data', (d) => { const all = (rest + d).split('\n'); rest = all.pop(); for (const l of all) if (l) lines.push({ ms: Date.now() - t0, ...JSON.parse(l) }); });
  m.on('end', () => { const done = lines.at(-1); writeFileSync(out, JSON.stringify({ model, effort, prompt, lines })); if (done?.data?.code) writeFileSync(out.replace('.json', '.js'), done.data.code + '\n');
    const d = done?.data?.diagnostics ?? done?.data ?? {}; console.log(model, effort, done?.status, JSON.stringify({ error: done?.data?.error, reason: done?.data?.debugUpstream?.reason, queueMs: d.queueMs, startMs: d.startMs, thinkMs: d.thinkMs, writeMs: d.writeMs, thoughtTokens: d.thoughtTokens, outputTokens: d.outputTokens, chars: done?.data?.code?.length, pieces: lines.length })); });
});
r.end(JSON.stringify({ prompt, model: 'gemini::' + model, effort, take: 1, maxCalls: 1, ...(limit ? { startWithinMs: Number(limit) } : {}) }));

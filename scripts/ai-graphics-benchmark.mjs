#!/usr/bin/env node
// Dev-only tool. NOT part of the app build (nothing in app/ or src/ imports this).
//
// Phase 3 Stage 1 graphics benchmark (docs/ai-audit/phase3-graphics-comparison-plan.md):
// compares option A (direct SVG) and option B (procedural JSON -> native layers) on the
// SAME 8 drawing prompts, against ONE free model. Reuses the pacing/resume/rawReply-
// persistence design from scripts/ai-benchmark.mjs. Stage 2 (sandboxed Canvas code,
// option C) is explicitly out of scope here and not touched.
//
// Validation reuses the app's existing, unmodified validators — nothing here
// re-implements or loosens them:
//  - Option A: src/utils/ai/svgExperiment/validate.ts's validateSvg(). It needs a real
//    DOM (DOMParser/XMLSerializer/TreeWalker/document.implementation); this script uses
//    jsdom (a new devDependency, confirmed with the user before installing it) purely to
//    supply that DOM, not to change what the validator checks.
//  - Option B: src/utils/ai/editorProtocol.ts's parseEditorResponse() — the exact function
//    the real AI Director calls for a "draw" response, which itself calls the unmodified
//    compileDrawing() plus a final PLAN_SCHEMA check.
//
// Screenshots: the existing visual-check tooling (Playwright-driven browser screenshots,
// compositeFrame's real Canvas2D rendering) needs a real browser or the native 'canvas'
// package. Neither is installed in this environment, and building new rendering
// infrastructure is explicitly out of scope for this benchmark (per the plan's step 5) —
// so no screenshots are produced here. This is disclosed in the report, not silently
// skipped.
//
// Usage: node scripts/ai-graphics-benchmark.mjs
// Requires OPENROUTER_API_KEY and OPENROUTER_MODELS (comma-separated ":free" IDs,
// including nvidia/nemotron-3.5-super-vl:free) in .env.development.local or the
// environment. Only ":free" models are ever used; the provider's own allowlist guard
// rejects anything else before a request.

import { JSDOM } from "jsdom";
import { readFile, writeFile, appendFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDir, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MODEL = "nvidia/nemotron-3.5-super-vl:free";
const MAX_CALLS = 16;

// --- Load .env.development.local without ever logging its contents ---
async function loadEnvFile(file) {
  const text = await readFile(file, "utf8").catch(() => "");
  for (const line of text.split("\n")) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (!m) continue;
    let value = m[2];
    if (value.length >= 2 && ((value[0] === '"' && value.at(-1) === '"') || (value[0] === "'" && value.at(-1) === "'"))) {
      value = value.slice(1, -1);
    }
    if (!(m[1] in process.env)) process.env[m[1]] = value;
  }
}

// --- Minimal TS -> ESM (data: URL) loader, same approach scripts/ai-benchmark.mjs uses,
// so this script imports the real application modules unmodified. ---
const moduleCache = new Map();
async function loadTsModule(file) {
  file = resolve(file);
  if (moduleCache.has(file)) return moduleCache.get(file);
  const source = await readFile(file, "utf8");
  let code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  code = code.replace(/import ['"]server-only['"];?/g, "");
  for (const m of [...code.matchAll(/from ["']([^"']+)["']/g)]) {
    const spec = m[1];
    const replacement = spec.startsWith(".") ? await loadTsModule(resolve(dirname(file), spec + ".ts")) : pathToFileURL(require.resolve(spec)).href;
    code = code.replace(m[0], "from " + JSON.stringify(replacement));
  }
  const url = "data:text/javascript;base64," + Buffer.from(code).toString("base64");
  moduleCache.set(file, url);
  return url;
}
const importSrc = (relPath) => loadTsModule(resolve(root, relPath)).then((url) => import(url));

// --- validateSvg (src/utils/ai/svgExperiment/validate.ts) needs a real DOM. jsdom
// supplies exactly the APIs it calls (DOMParser, XMLSerializer, document.implementation,
// createTreeWalker/NodeFilter) — nothing about the validator itself changes. ---
function installJsdom() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  globalThis.document = dom.window.document;
  globalThis.DOMParser = dom.window.DOMParser;
  globalThis.XMLSerializer = dom.window.XMLSerializer;
  globalThis.NodeFilter = dom.window.NodeFilter;
}

// Duplicated verbatim from app/api/ai/svg-experiment/route.ts's SYSTEM constant, which
// isn't exported. Keep this in sync by hand if that file's prompt ever changes; not
// touching that route to export it, per "don't change product code without asking first".
const SVG_SYSTEM = 'Output only compact SVG: xmlns="http://www.w3.org/2000/svg", viewBox="0 0 640 480". Compose one coherent illustration inside that box with margins and consistent proportions; place related parts together and draw back-to-front. Prefer circles, ellipses, rects, lines and short M/L/Q/C paths over many coordinates. Allowed: svg,g,path,rect,circle,ellipse,line,polygon,polyline,text,tspan,animate,animateTransform. Use presentation attributes. No prose, markdown, comments, style, scripts, events, URLs, href/xlink, images or defs. For requested motion nest animate or animateTransform directly INSIDE the specific moving part or subgroup, not the whole subject unless requested. rotate values use angle cx cy around that part; isolate multiple transforms with nested groups. dur 0.1s–60s; repeatCount may be indefinite. Keep the drawing simple and readable, below 400 elements/32 animations. Output all closing tags.';

export const PROMPTS = [
  { id: "logo-reveal", label: "Logo reveal", text: "Animate a logo reveal: a shape that grows into view from nothing and stays on screen." },
  { id: "growing-circle", label: "Growing circle", text: "Draw a circle that grows larger over time." },
  { id: "checkmark", label: "Drawn checkmark", text: "Draw a checkmark that appears to be drawn one stroke at a time." },
  { id: "bouncing-ball", label: "Bouncing ball", text: "Draw a ball that bounces up and down." },
  { id: "progress-bar", label: "Progress bar", text: "Draw a progress bar that fills up from empty to full." },
  { id: "spinning-star", label: "Spinning star", text: "Draw a five-pointed star that spins continuously." },
  { id: "line-draw", label: "Line draw-in", text: "Draw a straight line that draws itself from left to right, like an underline appearing." },
  { id: "pulsing-heart", label: "Pulsing heart", text: "Draw a heart that pulses, growing and shrinking repeatedly." },
];
export const OPTIONS = ["A", "B"];

// --- One call, through the real provider + the real, unmodified validator for its
// option. Transport-layer failures (HTTP/ProviderError) are kept separate from
// validation-layer rejections, so a rejected plan keeps the real validator's own
// message instead of a generic transport error. ---
async function runOneCall(deps, { option, prompt, timeoutMs }) {
  const { createProvider, publicError, parseEditorResponse, validateSvg } = deps;
  const canvas = { width: 640, height: 480 };
  const isA = option === "A";
  const messages = isA
    ? [{ role: "system", content: SVG_SYSTEM }, { role: "user", content: prompt.text }]
    : [{ role: "system", content: deps.DRAWING_INSTRUCTIONS }, { role: "user", content: prompt.text }];
  const schema = isA ? undefined : deps.DRAWING_SCHEMA;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const provider = createProvider("openrouter", controller.signal);
  const startedAt = Date.now();
  let httpStatus = null, errorCode = null, servedModel = null, inputTokens = null, outputTokens = null, truncated = false, text = null, transportError = null;
  try {
    await provider.validate(MODEL);
    const events = [];
    for await (const ev of provider.generate({ model: MODEL, messages, schema, maxTokens: 2048, contextSize: 4096 })) events.push(ev);
    text = events.filter((e) => e.type === "delta").map((e) => e.text).join("");
    const finish = events.find((e) => e.type === "finish");
    httpStatus = 200;
    servedModel = finish?.usage?.servedModel ?? null;
    inputTokens = finish?.usage?.inputTokens ?? null;
    outputTokens = finish?.usage?.outputTokens ?? null;
    truncated = !!finish?.truncated;
  } catch (err) {
    const perr = publicError(err);
    httpStatus = perr.status ?? null;
    errorCode = perr.code ?? null;
    transportError = perr.message;
  } finally {
    clearTimeout(timer);
    provider.abort();
  }
  let accepted = false, rejectReason = transportError, nodes = null, animations = null, operations = null;
  if (!transportError) {
    if (truncated) {
      rejectReason = "Truncated: the assistant reached its output limit before finishing.";
    } else {
      try {
        if (isA) {
          const result = validateSvg(text); // existing, unmodified validator
          nodes = result.nodes;
          animations = result.animations;
          // Additive, benchmark-only non-emptiness check — validateSvg itself doesn't
          // guarantee visible content, only safe/well-formed markup. Not a change to
          // validateSvg; just an extra bar this benchmark applies on top of it, the
          // same way option B's own compileDrawing already refuses an empty drawing.
          if (result.nodes <= 1) throw new Error("Validated SVG has no visible child elements.");
          accepted = true;
        } else {
          const plan = parseEditorResponse(text, canvas); // the real Director's own "draw" path
          operations = plan.operations.length;
          accepted = true;
        }
      } catch (err) {
        rejectReason = err instanceof Error ? err.message : String(err);
      }
    }
  }
  const wallMs = Date.now() - startedAt;
  return {
    option, promptId: prompt.id, promptLabel: prompt.label, model: MODEL, servedModel, httpStatus, errorCode,
    wallMs, inputTokens, outputTokens, truncated, accepted, nodes, animations, operations,
    rejectReason: rejectReason ? String(rejectReason).slice(0, 400) : null,
    rawReply: text !== null && text !== undefined ? String(text).slice(0, 4000) : null,
  };
}

// --- Pure summary logic (unit-tested with fabricated rows, no network) ---
function median(sortedNums) {
  if (!sortedNums.length) return null;
  const mid = Math.floor(sortedNums.length / 2);
  return sortedNums.length % 2 ? sortedNums[mid] : (sortedNums[mid - 1] + sortedNums[mid]) / 2;
}
export function summarizeGraphicsResults(results) {
  const totalCalls = results.length;
  const successCount = results.filter((r) => r.accepted).length;
  const byOption = {};
  for (const r of results) {
    const entry = (byOption[r.option] ??= { calls: 0, accepted: 0, wallTimes: [] });
    entry.calls++;
    if (r.accepted) entry.accepted++;
    if (typeof r.wallMs === "number") entry.wallTimes.push(r.wallMs);
  }
  for (const entry of Object.values(byOption)) {
    entry.successRate = entry.calls ? entry.accepted / entry.calls : 0;
    entry.medianWallMs = median([...entry.wallTimes].sort((a, b) => a - b));
    delete entry.wallTimes;
  }
  const failures = results.filter((r) => !r.accepted).map((r) => ({ option: r.option, promptId: r.promptId, httpStatus: r.httpStatus, errorCode: r.errorCode, rejectReason: r.rejectReason }));
  const stoppedOn429 = results.some((r) => r.httpStatus === 429 || r.errorCode === "rate_limit");
  return { totalCalls, successCount, successRate: totalCalls ? successCount / totalCalls : 0, byOption, failures, stoppedOn429 };
}

export function formatGraphicsReport({ results, summary, callsUsed, callsPlanned, stoppedOn429, model, startedAt, finishedAt }) {
  const rows = results.map((r) => `| ${r.option} | ${r.promptLabel} | ${r.httpStatus ?? "—"}${r.errorCode ? ` (${r.errorCode})` : ""} | ${Math.round(r.wallMs)} | ${r.inputTokens ?? "—"} | ${r.outputTokens ?? "—"} | ${r.accepted ? "yes" : "no"} | ${(r.accepted ? "" : (r.rejectReason ?? "")).replace(/\|/g, "\\|").replace(/\n/g, " ")} |`).join("\n");
  const optionLines = Object.entries(summary.byOption).map(([option, o]) => `- **Option ${option}**: ${o.accepted}/${o.calls} accepted (${(o.successRate * 100).toFixed(0)}%), median ${o.medianWallMs !== null ? Math.round(o.medianWallMs) + "ms" : "—"}`).join("\n");
  const failureLines = summary.failures.length
    ? summary.failures.map((f) => `- Option ${f.option} / ${f.promptId}: HTTP ${f.httpStatus ?? "—"}${f.errorCode ? ` (${f.errorCode})` : ""} — ${f.rejectReason ?? ""}`).join("\n")
    : "- None.";
  return `# Phase 3 Stage 1 — graphics generation benchmark (SVG vs. procedural JSON)

This report used **${callsUsed} live, real HTTP call${callsUsed === 1 ? "" : "s"} to OpenRouter's free tier** — no paid models, no mocks — out of a planned ${callsPlanned}${stoppedOn429 ? ", stopped early after receiving an HTTP 429 rate-limit response" : ""}. Window: ${startedAt} → ${finishedAt}.

Model tested: \`${model}\` only (see Limitations). Options: **A** = direct SVG, validated by the existing, unmodified \`validateSvg()\`. **B** = procedural JSON, validated by the existing, unmodified \`parseEditorResponse()\` → \`compileDrawing()\` (the real Director's "draw" path) → native layers. Same 8 prompts sent to both options, independently, no conversation history. No screenshots were produced — the existing visual-check tooling (Playwright, or the native \`canvas\` package for \`compositeFrame\`) is not installed in this environment, and installing a renderer was out of scope for this benchmark; this is a disclosed gap, not a silent omission.

## Results

| Option | Prompt | HTTP/status | Wall ms | In tok | Out tok | Accepted | Reject reason |
|---|---|---|---:|---:|---:|---|---|
${rows}

## Summary

- Total calls made: ${summary.totalCalls} (budget was ${callsPlanned}; hard cap is ${MAX_CALLS})
- Overall accepted rate: ${summary.successCount}/${summary.totalCalls} (${(summary.successRate * 100).toFixed(0)}%)
- Stopped early on a 429: ${stoppedOn429 ? "yes" : "no"}
- Cost: $0 (\`:free\`-suffixed OpenRouter model only; no paid model was configured or requested)

By option:
${optionLines}

Failures:
${failureLines}

## Limitations — not claimed beyond what this run actually showed

- **Single model.** Every result above is \`${model}\` only. It says nothing about the other
  free models configured in \`OPENROUTER_MODELS\`, any paid model, or how this model performs
  on different prompts. Do not read "A passed, B failed" (or vice versa) as a verdict on the
  representation in general — only on this model, on these 8 prompts, at this time.
- No retries were attempted; a single malformed/truncated/rejected response counts as a
  failure, matching this benchmark's one-call-per-cell policy.
- No screenshots/visual check was performed (see above) — "accepted" reflects schema/safety
  validation only, not recognizability or drawing quality.
- Free-tier availability and rate limits fluctuate; re-running this script later can produce
  different results for the same model and prompts.
`;
}

async function main() {
  installJsdom();
  await loadEnvFile(resolve(root, ".env.development.local"));
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    console.error("OPENROUTER_API_KEY is not set. No live calls were made.");
    process.exitCode = 1;
    return;
  }
  const configured = (process.env.OPENROUTER_MODELS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const free = configured.filter((id) => id.endsWith(":free") && !id.startsWith("openrouter/"));
  if (!free.includes(MODEL)) {
    console.error(`"${MODEL}" is not a ":free" model configured in OPENROUTER_MODELS. No live calls were made.`);
    process.exitCode = 1;
    return;
  }

  const [{ createProvider, publicError }, { parseEditorResponse }, { DRAWING_SCHEMA, DRAWING_INSTRUCTIONS }, { validateSvg }] = await Promise.all([
    importSrc("src/server/ai/providers.ts"),
    importSrc("src/utils/ai/editorProtocol.ts"),
    importSrc("src/utils/ai/drawingCompiler.ts"),
    importSrc("src/utils/ai/svgExperiment/validate.ts"),
  ]);
  const deps = { createProvider, publicError, parseEditorResponse, DRAWING_SCHEMA, DRAWING_INSTRUCTIONS, validateSvg };

  const sidecarPath = resolve(root, "docs/ai-audit/artifacts/phase3-stage1/results.ndjson");
  await mkdir(dirname(sidecarPath), { recursive: true });
  const priorText = await readFile(sidecarPath, "utf8").catch(() => "");
  const priorResults = priorText.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const done = new Set(priorResults.map((r) => `${r.option}::${r.promptId}`));

  const tasks = [];
  for (const prompt of PROMPTS) for (const option of OPTIONS) {
    if (!done.has(`${option}::${prompt.id}`)) tasks.push({ option, prompt });
  }
  const remainingBudget = Math.max(0, MAX_CALLS - priorResults.length);
  if (tasks.length > remainingBudget) tasks.length = remainingBudget;

  const startedAt = new Date().toISOString();
  if (priorResults.length) console.log(`[ai-graphics-benchmark] Resuming: ${priorResults.length} call(s) already recorded in ${sidecarPath}; ${remainingBudget} remaining in the ${MAX_CALLS}-call budget.`);
  console.log(`[ai-graphics-benchmark] ${tasks.length} planned call(s) this run, model=${MODEL}. One at a time, >=4s apart, stopping immediately on HTTP 429.`);
  const results = [...priorResults];
  let stoppedThisRun = false;
  for (let i = 0; i < tasks.length && !stoppedThisRun; i++) {
    if (i > 0) await sleep(4000);
    const { option, prompt } = tasks[i];
    console.log(`[ai-graphics-benchmark] (${i + 1}/${tasks.length}) Option ${option} — ${prompt.label}`);
    const result = await runOneCall(deps, { option, prompt, timeoutMs: 180000 });
    results.push(result);
    await appendFile(sidecarPath, JSON.stringify(result) + "\n");
    console.log(`[ai-graphics-benchmark]   -> HTTP ${result.httpStatus ?? "?"}${result.errorCode ? ` (${result.errorCode})` : ""}, ${result.wallMs}ms, accepted=${result.accepted}${result.accepted ? "" : `, reason="${result.rejectReason}"`}`);
    if (result.httpStatus === 429 || result.errorCode === "rate_limit") {
      stoppedThisRun = true;
      console.log(`[ai-graphics-benchmark] Stopping immediately: HTTP 429.`);
    }
  }
  const stoppedOn429 = results.some((r) => r.httpStatus === 429 || r.errorCode === "rate_limit");
  const finishedAt = new Date().toISOString();
  console.log(`[ai-graphics-benchmark] Done. ${results.length} total call(s) recorded (${results.length - priorResults.length} made this run).`);

  const summary = summarizeGraphicsResults(results);
  const report = formatGraphicsReport({ results, summary, callsUsed: results.length, callsPlanned: MAX_CALLS, stoppedOn429, model: MODEL, startedAt, finishedAt });
  const outPath = resolve(root, "docs/ai-audit/phase3-stage1-results.md");
  await writeFile(outPath, report);
  console.log(`[ai-graphics-benchmark] Wrote ${outPath}`);
  console.log(`[ai-graphics-benchmark] Requests used (cumulative): ${results.length}`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err) => {
    console.error("[ai-graphics-benchmark] Failed:", err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}

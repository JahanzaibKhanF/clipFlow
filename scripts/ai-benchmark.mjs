#!/usr/bin/env node
// Dev-only tool. NOT part of the app build (nothing in app/ or src/ imports this).
//
// Live free-model benchmark for the AI Director. Sends a fixed set of plain-English
// edit prompts through the exact same provider path the app uses
// (src/server/ai/providers.ts -> src/utils/ai/editorProtocol.ts -> parseEditorResponse
// / applyPlan / executeEditorPlan / assertRequestedOutcomes), against one fixed
// in-memory timeline fixture. No prompt-specific logic lives here: every validation
// step below is the app's own existing exported function, called unmodified.
//
// Usage: node scripts/ai-benchmark.mjs
// Requires OPENROUTER_API_KEY and OPENROUTER_MODELS (comma-separated ":free" IDs)
// in .env.development.local or the environment. Only ":free" models are ever used;
// the existing provider's own allowlist guard rejects anything else before a request.

import { readFile, writeFile, appendFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDir, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

// --- Minimal TS -> ESM (data: URL) loader, same approach tests/ai-providers.test.mjs
// uses, so this script imports the real application modules unmodified. ---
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

// --- compileTextLayout (src/utils/ai/textLayout.ts) requires a real browser Canvas
// for font measurement and refuses to run without one ("Automatic text layout
// requires the editor's Canvas font measurements."). That check is correct product
// behavior, not something to weaken — it exists so layout is never silently
// mis-measured. This script runs in plain Node, so it supplies the missing browser
// primitive (a crude monospace width approximation) rather than skip or loosen any
// validation: every bounds/overflow/conflict check in that file still runs for real,
// against this approximate measurement instead of an exact one. Confined to this
// dev script only; nothing in src/ or app/ changes. ---
function installTextMeasurementShim() {
  const ctx = {
    font: "",
    measureText(str) {
      const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? "16");
      return { width: str.length * size * 0.55 };
    },
  };
  const canvas = { getContext: (type) => (type === "2d" ? ctx : null) };
  globalThis.document = { createElement: (tag) => (tag === "canvas" ? canvas : null) };
}

// --- Fixed fixture: one video clip with linked audio, one title text layer ---
function buildFixture() {
  const canvas = { width: 1280, height: 720 };
  const doc = {
    clips: [{
      id: "clip-1", duration: 12, startTime: 0, endTime: 12, startPosition: 0, endPosition: 12,
      src: "fixture://clip-1.mp4", video: "video1", transition: "none",
      x: 0, y: 0, scale: 1, width: 1280, height: 720, muted: false, animation: "none", zIndex: 1,
    }],
    texts: [{
      id: "text-1", text: "Weekend Vlog", textAlign: "center", textX: 340, textY: 60, width: 600, height: 120,
      fontSize: 64, lineHeight: 1.2, fontFamily: "Inter", textColor: "#ffffff", backgroundColor: "transparent",
      shadowColor: "transparent", shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
      isBold: false, isItalic: false, isUnderline: false, opacity: 1, startTime: 0, endTime: 12,
      animation: "none", rotation: 0, zIndex: 2,
    }],
    images: [], blurs: [], shapes: [], brushes: [],
    audio: [{ id: "audio-1", clipId: "clip-1", name: "clip-1 audio", startTime: 0, endTime: 12, volume: 1, muted: false }],
    effects: [],
    layerOrder: [{ type: "video", zIndex: 1 }, { type: "text", zIndex: 2 }],
    totalTime: 12,
  };
  return { canvas, doc };
}

export const PROMPTS = [
  { id: "add-heading", label: "Add heading", text: "Add a bold heading near the bottom that says \"Subscribe Now\"." },
  { id: "mute-audio", label: "Mute audio", text: "Mute the video's audio." },
  { id: "fade-in-out", label: "Fade in/out", text: "Make the title fade in at the start and fade out at the end." },
  { id: "slide-in", label: "Slide-in motion", text: "Make the title slide in from the left." },
  { id: "color-size", label: "Color/size change", text: "Make the title text blue and noticeably bigger." },
  { id: "trim", label: "Trim", text: "Trim the video clip so it starts 2 seconds later and ends 2 seconds earlier." },
  { id: "relative-timing", label: "Relative timing", text: "Move the video clip so it starts one second after the title." },
  { id: "vague", label: "Vague request", text: "Make this look better.", expectClarification: true },
];

// --- One call, through the real provider + validation chain. Transport-layer
// failures (HTTP/ProviderError) are kept separate from validation-layer
// rejections, so a rejected plan keeps the app's own real message instead of
// the provider's generic transport error text. ---
async function runOneCall(deps, { model, prompt, canvas, doc, timeoutMs }) {
  const { createProvider, publicError, prepareDirectorRequest, parseEditorResponse, inspectCapabilities, prepareLayoutFonts, applyPlan, executeEditorPlan, sceneForModel, assertRequestedOutcomes } = deps;
  const input = { prompt: prompt.text, canvas, totalTime: doc.totalTime, selectedIds: [], scene: sceneForModel(doc, canvas), contextPolicy: "complete", conversation: [] };
  const { messages, format } = prepareDirectorRequest(input);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const provider = createProvider("openrouter", controller.signal);
  const startedAt = Date.now();
  let httpStatus = null, errorCode = null, servedModel = null, inputTokens = null, outputTokens = null, truncated = false, text = null, transportError = null;
  try {
    await provider.validate(model);
    const events = [];
    for await (const ev of provider.generate({ model, messages, schema: format, maxTokens: 4096, contextSize: 8192 })) events.push(ev);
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
  let accepted = false, rejectReason = transportError;
  // Only meaningful for a prompt that explicitly expects a clarification response
  // (currently just "vague"). null means "not applicable" for every other prompt —
  // never counted as a pass or a fail, and kept separate from `accepted`/`rejectReason`,
  // which retain their original meaning and values unchanged.
  let correctClarification = prompt.expectClarification ? false : null;
  if (!transportError) {
    if (truncated) {
      rejectReason = "Truncated: the assistant reached its output limit before finishing.";
    } else {
      try {
        const inspected = inspectCapabilities(text);
        if (inspected !== null) {
          rejectReason = "Model requested tool inspection; this single-call benchmark does not grant a second call.";
        } else {
          const plan = parseEditorResponse(text, canvas);
          if (prompt.expectClarification && plan.operations.length === 0 && typeof plan.summary === "string" && plan.summary.trim().length > 0) {
            correctClarification = true;
          }
          await prepareLayoutFonts(plan);
          applyPlan(doc, plan, canvas);
          const proposed = executeEditorPlan(doc, plan, canvas);
          assertRequestedOutcomes(input, plan, doc, proposed);
          accepted = true;
          rejectReason = null;
        }
      } catch (err) {
        rejectReason = err instanceof Error ? err.message : String(err);
      }
    }
  }
  const wallMs = Date.now() - startedAt;
  return {
    model, promptId: prompt.id, promptLabel: prompt.label, servedModel, httpStatus, errorCode,
    wallMs, inputTokens, outputTokens, truncated, accepted, correctClarification,
    rejectReason: rejectReason ? String(rejectReason).slice(0, 400) : null,
    // Bounded, header/credential-free copy of the model's own raw reply text, so a
    // failure can be diagnosed later without another live call. Never includes the
    // API key, request headers or anything beyond what the model itself generated.
    rawReply: text !== null && text !== undefined ? String(text).slice(0, 4000) : null,
  };
}

// --- Pure summary logic (unit-tested with fabricated rows in tests/ai-benchmark.test.mjs) ---
function median(sortedNums) {
  if (!sortedNums.length) return null;
  const mid = Math.floor(sortedNums.length / 2);
  return sortedNums.length % 2 ? sortedNums[mid] : (sortedNums[mid - 1] + sortedNums[mid]) / 2;
}
// A row's correctClarification is true/false only when that prompt expected one
// (currently just "vague"); undefined/null (including every pre-existing row
// recorded before this field existed) means "not applicable" and is never counted.
const clarificationApplicable = (r) => r.correctClarification === true || r.correctClarification === false;
export function summarizeResults(results) {
  const totalCalls = results.length;
  const successCount = results.filter((r) => r.accepted).length;
  const failureCount = totalCalls - successCount;
  const successRate = totalCalls ? successCount / totalCalls : 0;
  const wallTimes = results.map((r) => r.wallMs).filter((n) => typeof n === "number" && Number.isFinite(n)).sort((a, b) => a - b);
  const byModel = {};
  for (const r of results) {
    const entry = (byModel[r.model] ??= { calls: 0, accepted: 0, wallTimes: [], clarificationExpected: 0, clarificationCorrect: 0 });
    entry.calls++;
    if (r.accepted) entry.accepted++;
    if (typeof r.wallMs === "number") entry.wallTimes.push(r.wallMs);
    if (clarificationApplicable(r)) {
      entry.clarificationExpected++;
      if (r.correctClarification) entry.clarificationCorrect++;
    }
  }
  for (const entry of Object.values(byModel)) {
    entry.successRate = entry.calls ? entry.accepted / entry.calls : 0;
    entry.medianWallMs = median([...entry.wallTimes].sort((a, b) => a - b));
    delete entry.wallTimes;
  }
  const failures = results.filter((r) => !r.accepted).map((r) => ({ model: r.model, promptId: r.promptId, httpStatus: r.httpStatus, errorCode: r.errorCode, rejectReason: r.rejectReason }));
  const stoppedOn429 = results.some((r) => r.httpStatus === 429 || r.errorCode === "rate_limit");
  const clarificationExpected = results.filter(clarificationApplicable).length;
  const clarificationCorrect = results.filter((r) => r.correctClarification === true).length;
  return { totalCalls, successCount, failureCount, successRate, medianWallMs: median(wallTimes), byModel, failures, stoppedOn429, clarificationExpected, clarificationCorrect };
}

export function formatMarkdownReport({ results, summary, callsUsed, callsPlanned, stoppedOn429, models, startedAt, finishedAt }) {
  const rows = results.map((r) => `| ${r.model} | ${r.promptLabel} | ${r.servedModel ?? "—"} | ${r.httpStatus ?? "—"}${r.errorCode ? ` (${r.errorCode})` : ""} | ${Math.round(r.wallMs)} | ${r.inputTokens ?? "—"} | ${r.outputTokens ?? "—"} | ${r.accepted ? "yes" : "no"} | ${r.correctClarification === true ? "yes" : r.correctClarification === false ? "no" : "—"} | ${(r.accepted ? "" : (r.rejectReason ?? "")).replace(/\|/g, "\\|").replace(/\n/g, " ")} |`).join("\n");
  const modelLines = Object.entries(summary.byModel).map(([model, m]) => `- **${model}**: ${m.accepted}/${m.calls} applied (${(m.successRate * 100).toFixed(0)}%)${m.clarificationExpected ? `, ${m.clarificationCorrect}/${m.clarificationExpected} correct clarification${m.clarificationExpected === 1 ? "" : "s"}` : ""}, median ${m.medianWallMs !== null ? Math.round(m.medianWallMs) + "ms" : "—"}`).join("\n");
  const failureLines = summary.failures.length
    ? summary.failures.map((f) => `- ${f.model} / ${f.promptId}: HTTP ${f.httpStatus ?? "—"}${f.errorCode ? ` (${f.errorCode})` : ""} — ${f.rejectReason ?? ""}`).join("\n")
    : "- None.";
  return `# Phase 8 — Free-model benchmark for the AI Director

This report used **${callsUsed} live, real HTTP call${callsUsed === 1 ? "" : "s"} to OpenRouter's free-tier models** — no paid models, no mocks — out of a planned ${callsPlanned}${stoppedOn429 ? ", stopped early after receiving an HTTP 429 rate-limit response" : ""}. Window: ${startedAt} → ${finishedAt}.

Models tested (read from \`OPENROUTER_MODELS\`, filtered to \`:free\` IDs that do not start with \`openrouter/\`): ${models.join(", ")}.

Fixture: one video clip with linked audio and one title text layer (\`src/types/types.ts\` shapes), unchanged across every call — each of the 8 prompts was sent independently, with no conversation history. Every call went through the app's own \`src/server/ai/providers.ts\` → \`prepareDirectorRequest\` → provider → \`parseEditorResponse\` / \`applyPlan\` / \`executeEditorPlan\` / \`assertRequestedOutcomes\` chain, unmodified. "Accepted" means that whole chain accepted the plan exactly as the real app would; a rejection's reason is the app's own real validation message, not an invented one.

## Results

| Model | Prompt | Served model | HTTP/status | Wall ms | In tok | Out tok | Accepted | Correct clarification | Reject reason |
|---|---|---|---|---:|---:|---:|---|---|---|
${rows}

## Summary

- Total calls made: ${summary.totalCalls} (budget was ${callsPlanned}; hard cap is 24)
- Overall success rate: ${summary.successCount}/${summary.totalCalls} (${(summary.successRate * 100).toFixed(0)}%)
- Correct clarifications: ${summary.clarificationExpected ? `${summary.clarificationCorrect}/${summary.clarificationExpected}` : "n/a (no prompt expecting one was run)"}
- Overall median wall time: ${summary.medianWallMs !== null ? Math.round(summary.medianWallMs) + "ms" : "n/a"}
- Stopped early on a 429: ${stoppedOn429 ? "yes" : "no"}
- Cost: $0 (every call used a \`:free\`-suffixed OpenRouter model; no paid model was configured or requested)

By model:
${modelLines}

Failures:
${failureLines}

## Limitations — not claimed beyond what this run actually showed

- Single run, 8 prompts, one fixed fixture. This is not a statistically significant
  benchmark of model quality — it is a one-time snapshot of whether each free model's
  raw output passes the app's real validation chain for these specific prompts, at
  this specific time. Free-tier availability and rate limits fluctuate; re-running
  this script later can produce different results for the same models.
- No retries and no multi-turn correction were attempted (this is a single-call
  budget: ${callsPlanned} planned calls for ${models.length} model(s) × ${PROMPTS.length} prompts). The app's
  real Director does attempt one correction call on an invalid first response;
  this benchmark intentionally does not, to stay inside the call budget.
- "Accepted" reflects the app's existing validation/outcome-check code exactly as
  shipped; it does not judge visual/creative quality beyond what that code checks.
`;
}

// --- --prompt=<id> --model=<id> [--repeat=N] : repeat ONE prompt/model pair N
// times for diagnosis (e.g. a model that's unclear whether it fails consistently).
// Bypasses the resume/dedup logic entirely (repeats are intentionally not unique)
// and writes to its own sidecar, never touching the main results.ndjson/report so
// a diagnostic run can't corrupt or inflate the main benchmark's per-prompt counts. ---
function parseCliArgs(argv) {
  const args = {};
  for (const arg of argv) {
    const m = /^--([a-zA-Z][\w-]*)(?:=(.*))?$/.exec(arg);
    if (m) args[m[1]] = m[2] ?? "true";
  }
  return args;
}
async function runDiagnosticRepeat(deps, { promptId, model, repeat, canvas, doc, timeoutMs }) {
  const prompt = PROMPTS.find((p) => p.id === promptId);
  if (!prompt) throw new Error(`Unknown --prompt "${promptId}". Known ids: ${PROMPTS.map((p) => p.id).join(", ")}`);
  const diagPath = resolve(root, `docs/ai-audit/artifacts/phase8-benchmark/diagnostic-${promptId}-${model.replace(/[^a-z0-9]+/gi, "_")}.ndjson`);
  await mkdir(dirname(diagPath), { recursive: true });
  console.log(`[ai-benchmark] Diagnostic mode: "${prompt.label}" on ${model}, ${repeat} call(s), one at a time, >=4s apart, stopping immediately on HTTP 429. NOT written to the main Phase 8 report.`);
  for (let i = 0; i < repeat; i++) {
    if (i > 0) await sleep(4000);
    console.log(`[ai-benchmark] (diagnostic ${i + 1}/${repeat}) ${model} — ${prompt.label}`);
    const result = await runOneCall(deps, { model, prompt, canvas, doc, timeoutMs });
    await appendFile(diagPath, JSON.stringify(result) + "\n");
    console.log(`[ai-benchmark]   -> HTTP ${result.httpStatus ?? "?"}${result.errorCode ? ` (${result.errorCode})` : ""}, ${result.wallMs}ms, accepted=${result.accepted}${result.accepted ? "" : `, reason="${result.rejectReason}"`}`);
    console.log(`[ai-benchmark]   raw reply (${result.rawReply ? result.rawReply.length : 0} chars${result.rawReply && result.rawReply.length >= 4000 ? "+, truncated to 4000" : ""}):\n${result.rawReply ?? "(none — transport error before any reply)"}`);
    if (result.httpStatus === 429 || result.errorCode === "rate_limit") {
      console.log(`[ai-benchmark] Stopping immediately: HTTP 429 from ${model}.`);
      break;
    }
  }
  console.log(`[ai-benchmark] Diagnostic results saved to ${diagPath}`);
}

async function main() {
  installTextMeasurementShim();
  await loadEnvFile(resolve(root, ".env.development.local"));
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    console.error("OPENROUTER_API_KEY is not set. No live calls were made.");
    process.exitCode = 1;
    return;
  }
  const configured = (process.env.OPENROUTER_MODELS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  let models = configured.filter((id) => id.endsWith(":free") && !id.startsWith("openrouter/"));
  // Optional run-order override, e.g. to try a model that 429'd last time last.
  // Can only reorder models already present in OPENROUTER_MODELS, never add one.
  const orderOverride = (process.env.AI_BENCHMARK_MODEL_ORDER ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (orderOverride.length) {
    const allowed = new Set(models);
    const ordered = orderOverride.filter((id) => allowed.has(id));
    models = [...ordered, ...models.filter((id) => !ordered.includes(id))];
  }
  if (!models.length) {
    console.error("No free (\":free\", non \"openrouter/\") models found in OPENROUTER_MODELS. No live calls were made.");
    process.exitCode = 1;
    return;
  }

  const [{ createProvider, publicError }, { prepareDirectorRequest, parseEditorResponse, inspectCapabilities, prepareLayoutFonts }, { applyPlan, executeEditorPlan, sceneForModel }, { assertRequestedOutcomes }, { DIRECTOR_TIMEOUT_MS }] = await Promise.all([
    importSrc("src/server/ai/providers.ts"),
    importSrc("src/utils/ai/editorProtocol.ts"),
    importSrc("src/utils/ai/editorPlan.ts"),
    importSrc("src/utils/ai/conversation.ts"),
    importSrc("src/utils/ai/directorLimits.ts"),
  ]);
  const deps = { createProvider, publicError, prepareDirectorRequest, parseEditorResponse, inspectCapabilities, prepareLayoutFonts, applyPlan, executeEditorPlan, sceneForModel, assertRequestedOutcomes };

  const { canvas, doc } = buildFixture();

  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.prompt) {
    if (!cli.model) throw new Error("--model is required together with --prompt.");
    if (!models.includes(cli.model)) throw new Error(`"${cli.model}" is not one of the configured free models: ${models.join(", ")}`);
    const repeat = Math.max(1, Math.min(10, parseInt(cli.repeat ?? "1", 10) || 1));
    await runDiagnosticRepeat(deps, { promptId: cli.prompt, model: cli.model, repeat, canvas, doc, timeoutMs: DIRECTOR_TIMEOUT_MS });
    return;
  }

  const MAX_CALLS = 24;

  // Crash-resilient incremental persistence: each completed call is appended to
  // this sidecar immediately, so a killed/interrupted run (e.g. the host process
  // exiting mid-benchmark) never loses already-made live calls. On the next
  // invocation, any (model, prompt) pair already recorded here is skipped and
  // counted against the same 24-call budget, rather than re-run or discarded.
  const sidecarPath = resolve(root, "docs/ai-audit/artifacts/phase8-benchmark/results.ndjson");
  await mkdir(dirname(sidecarPath), { recursive: true });
  const priorText = await readFile(sidecarPath, "utf8").catch(() => "");
  const priorResults = priorText.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const done = new Set(priorResults.map((r) => `${r.model}::${r.promptId}`));

  const tasks = [];
  for (const model of models) for (const prompt of PROMPTS) {
    if (!done.has(`${model}::${prompt.id}`)) tasks.push({ model, prompt });
  }
  const remainingBudget = Math.max(0, MAX_CALLS - priorResults.length);
  if (tasks.length > remainingBudget) tasks.length = remainingBudget;

  const startedAt = new Date().toISOString();
  if (priorResults.length) console.log(`[ai-benchmark] Resuming: ${priorResults.length} call(s) already recorded in ${sidecarPath}; ${remainingBudget} remaining in the 24-call budget.`);
  console.log(`[ai-benchmark] ${tasks.length} planned call(s) this run across ${models.length} model(s) x ${PROMPTS.length} prompts. One at a time, >=4s apart, stopping immediately on HTTP 429.`);
  const results = [...priorResults];
  // A 429 recorded in an earlier (resumed) run must not prevent this run from
  // trying at all — it only stops *this* run's own loop if a *new* 429 happens.
  let stoppedThisRun = false;
  for (let i = 0; i < tasks.length && !stoppedThisRun; i++) {
    if (i > 0) await sleep(4000);
    const { model, prompt } = tasks[i];
    console.log(`[ai-benchmark] (${i + 1}/${tasks.length}) ${model} — ${prompt.label}`);
    const result = await runOneCall(deps, { model, prompt, canvas, doc, timeoutMs: DIRECTOR_TIMEOUT_MS });
    results.push(result);
    await appendFile(sidecarPath, JSON.stringify(result) + "\n");
    console.log(`[ai-benchmark]   -> HTTP ${result.httpStatus ?? "?"}${result.errorCode ? ` (${result.errorCode})` : ""}, ${result.wallMs}ms, accepted=${result.accepted}${result.accepted ? "" : `, reason="${result.rejectReason}"`}`);
    if (result.httpStatus === 429 || result.errorCode === "rate_limit") {
      stoppedThisRun = true;
      console.log(`[ai-benchmark] Stopping immediately: HTTP 429 from ${model}.`);
    }
  }
  const stoppedOn429 = results.some((r) => r.httpStatus === 429 || r.errorCode === "rate_limit");
  const finishedAt = new Date().toISOString();
  console.log(`[ai-benchmark] Done. ${results.length} total call(s) recorded (${results.length - priorResults.length} made this run).`);

  const summary = summarizeResults(results);
  const report = formatMarkdownReport({ results, summary, callsUsed: results.length, callsPlanned: MAX_CALLS, stoppedOn429, models, startedAt, finishedAt });
  // A one-time data gap (see the first entry in git history for this script): calls
  // recovered from a killed run's console log before incremental persistence existed
  // have real model/prompt/status/timing/outcome, but their served-model string and
  // token counts were never captured. Flag that honestly instead of inventing them.
  const recovered = results.filter((r) => r.recoveredFromLog);
  const finalReport = recovered.length
    ? report + `\n## Data-recovery note\n\n${recovered.length} of the calls above (${[...new Set(recovered.map((r) => r.model))].join(", ")}) were completed in an earlier invocation of this script that was interrupted by a host process restart before incremental per-call persistence existed. Their model, prompt, HTTP status, wall time, accepted/rejected outcome and reject reason were recovered from that run's console log and are real, observed values — only their served-model string and input/output token counts were not captured before the process was killed, and are shown as "—" above for that reason, not because the model omitted them. Incremental persistence (this script's sidecar at \`docs/ai-audit/artifacts/phase8-benchmark/results.ndjson\`) was added immediately after this was discovered, specifically so a future interruption cannot lose this detail again.\n`
    : report;
  const outPath = resolve(root, "docs/ai-audit/phase8-free-model-benchmark.md");
  await writeFile(outPath, finalReport);
  console.log(`[ai-benchmark] Wrote ${outPath}`);
  console.log(`[ai-benchmark] Requests used (cumulative): ${results.length}`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err) => {
    console.error("[ai-benchmark] Failed:", err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}

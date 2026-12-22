import test from "node:test";
import assert from "node:assert/strict";
import { summarizeGraphicsResults, formatGraphicsReport, PROMPTS, OPTIONS } from "../scripts/ai-graphics-benchmark.mjs";

// Fabricated rows only — no network, no provider calls, no DOM. This exercises just the
// script's pure result-summary/report logic.
const row = (over) => ({ option: "A", promptId: "p", promptLabel: "P", model: "nvidia/nemotron-3.5-super-vl:free", servedModel: null, httpStatus: 200, errorCode: null, wallMs: 1000, inputTokens: 10, outputTokens: 5, truncated: false, accepted: true, nodes: 3, animations: 0, operations: null, rejectReason: null, rawReply: "<svg/>", ...over });

test("summarizeGraphicsResults computes totals, rate and median per option", () => {
  const results = [
    row({ option: "A", wallMs: 1000, accepted: true }),
    row({ option: "A", wallMs: 3000, accepted: false, rejectReason: "Unsupported SVG element: script." }),
    row({ option: "B", wallMs: 2000, accepted: true }),
    row({ option: "B", wallMs: 4000, accepted: true }),
  ];
  const summary = summarizeGraphicsResults(results);
  assert.equal(summary.totalCalls, 4);
  assert.equal(summary.successCount, 3);
  assert.equal(summary.successRate, 0.75);
  assert.equal(summary.byOption.A.calls, 2);
  assert.equal(summary.byOption.A.accepted, 1);
  assert.equal(summary.byOption.A.successRate, 0.5);
  assert.equal(summary.byOption.A.medianWallMs, 2000); // median of [1000,3000]
  assert.equal(summary.byOption.B.calls, 2);
  assert.equal(summary.byOption.B.successRate, 1);
  assert.equal(summary.byOption.B.medianWallMs, 3000); // median of [2000,4000]
  assert.equal(summary.failures.length, 1);
  assert.equal(summary.failures[0].option, "A");
  assert.match(summary.failures[0].rejectReason, /script/);
  assert.equal(summary.stoppedOn429, false);
});

test("summarizeGraphicsResults handles an empty result set without dividing by zero", () => {
  const empty = summarizeGraphicsResults([]);
  assert.equal(empty.totalCalls, 0);
  assert.equal(empty.successRate, 0);
  assert.deepEqual(empty.byOption, {});
  assert.deepEqual(empty.failures, []);
  assert.equal(empty.stoppedOn429, false);
});

test("summarizeGraphicsResults detects a 429 by HTTP status or by provider error code", () => {
  assert.equal(summarizeGraphicsResults([row({ accepted: true }), row({ accepted: false, httpStatus: 429, errorCode: null })]).stoppedOn429, true);
  assert.equal(summarizeGraphicsResults([row({ accepted: false, httpStatus: null, errorCode: "rate_limit" })]).stoppedOn429, true);
  assert.equal(summarizeGraphicsResults([row({ accepted: false, httpStatus: 500, errorCode: "provider_request" })]).stoppedOn429, false);
});

test("formatGraphicsReport states the exact live-call count, the single-model limitation and never claims success beyond the data", () => {
  const results = [
    row({ option: "A", accepted: true }),
    row({ option: "B", accepted: false, httpStatus: 429, errorCode: "rate_limit", rejectReason: "openrouter request failed (HTTP 429). Rate or quota limit reached." }),
  ];
  const summary = summarizeGraphicsResults(results);
  const report = formatGraphicsReport({ results, summary, callsUsed: 2, callsPlanned: 16, stoppedOn429: true, model: "nvidia/nemotron-3.5-super-vl:free", startedAt: "2026-12-22T00:00:00.000Z", finishedAt: "2026-12-22T00:01:00.000Z" });
  assert.match(report, /\*\*2 live, real HTTP calls to OpenRouter's free tier\*\*/);
  assert.match(report, /out of a planned 16/);
  assert.match(report, /stopped early after receiving an HTTP 429/);
  assert.match(report, /Cost: \$0/);
  assert.match(report, /Single model\.\*\* Every result above is `nvidia\/nemotron-3\.5-super-vl:free` only/);
  assert.match(report, /No screenshots\/visual check was performed/);
  assert.doesNotMatch(report, /100% accepted/);
});

test("formatGraphicsReport omits the 429 note and reports full completion when nothing was cut short", () => {
  const results = [row({ option: "A", accepted: true }), row({ option: "B", accepted: true })];
  const summary = summarizeGraphicsResults(results);
  const report = formatGraphicsReport({ results, summary, callsUsed: 2, callsPlanned: 2, stoppedOn429: false, model: "nvidia/nemotron-3.5-super-vl:free", startedAt: "t0", finishedAt: "t1" });
  assert.match(report, /\*\*2 live, real HTTP calls to OpenRouter's free tier\*\* — no paid models, no mocks — out of a planned 2\./);
  assert.doesNotMatch(report, /stopped early/);
  assert.match(report, /Stopped early on a 429: no/);
});

test("exports exactly 8 prompts and the 2 in-scope options (no Canvas-code option C)", () => {
  assert.equal(PROMPTS.length, 8);
  assert.deepEqual(OPTIONS, ["A", "B"]);
  assert.equal(new Set(PROMPTS.map((p) => p.id)).size, 8); // unique ids
});

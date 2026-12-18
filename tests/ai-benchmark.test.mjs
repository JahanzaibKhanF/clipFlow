import test from "node:test";
import assert from "node:assert/strict";
import { summarizeResults, formatMarkdownReport } from "../scripts/ai-benchmark.mjs";

// Fabricated rows only — no network, no provider calls. This exercises just the
// script's pure result-summary/report logic.
const row = (over) => ({ model: "a/b:free", promptId: "p", promptLabel: "P", servedModel: "a/b:free", httpStatus: 200, errorCode: null, wallMs: 1000, inputTokens: 10, outputTokens: 5, truncated: false, accepted: true, rejectReason: null, ...over });

test("summarizeResults computes totals, rate and median across mixed outcomes", () => {
  const results = [
    row({ model: "a/b:free", wallMs: 1000, accepted: true }),
    row({ model: "a/b:free", wallMs: 3000, accepted: false, rejectReason: "Incomplete edit: the requested mute was not included." }),
    row({ model: "c/d:free", wallMs: 2000, accepted: true }),
    row({ model: "c/d:free", wallMs: 4000, accepted: true }),
  ];
  const summary = summarizeResults(results);
  assert.equal(summary.totalCalls, 4);
  assert.equal(summary.successCount, 3);
  assert.equal(summary.failureCount, 1);
  assert.equal(summary.successRate, 0.75);
  assert.equal(summary.medianWallMs, 2500); // sorted [1000,2000,3000,4000] -> (2000+3000)/2
  assert.equal(summary.byModel["a/b:free"].calls, 2);
  assert.equal(summary.byModel["a/b:free"].accepted, 1);
  assert.equal(summary.byModel["a/b:free"].successRate, 0.5);
  assert.equal(summary.byModel["a/b:free"].medianWallMs, 2000); // median of [1000,3000]
  assert.equal(summary.byModel["c/d:free"].calls, 2);
  assert.equal(summary.byModel["c/d:free"].successRate, 1);
  assert.equal(summary.byModel["c/d:free"].medianWallMs, 3000); // median of [2000,4000]
  assert.equal(summary.failures.length, 1);
  assert.equal(summary.failures[0].model, "a/b:free");
  assert.match(summary.failures[0].rejectReason, /mute/);
  assert.equal(summary.stoppedOn429, false);
});

test("summarizeResults handles an odd count median and an empty result set without dividing by zero", () => {
  const odd = summarizeResults([row({ wallMs: 10 }), row({ wallMs: 30 }), row({ wallMs: 20 })]);
  assert.equal(odd.medianWallMs, 20);
  const empty = summarizeResults([]);
  assert.equal(empty.totalCalls, 0);
  assert.equal(empty.successRate, 0);
  assert.equal(empty.medianWallMs, null);
  assert.deepEqual(empty.byModel, {});
  assert.deepEqual(empty.failures, []);
  assert.equal(empty.stoppedOn429, false);
});

test("summarizeResults detects a 429 by HTTP status or by provider error code", () => {
  assert.equal(summarizeResults([row({ accepted: true }), row({ accepted: false, httpStatus: 429, errorCode: null })]).stoppedOn429, true);
  assert.equal(summarizeResults([row({ accepted: false, httpStatus: null, errorCode: "rate_limit" })]).stoppedOn429, true);
  assert.equal(summarizeResults([row({ accepted: false, httpStatus: 500, errorCode: "provider_request" })]).stoppedOn429, false);
});

test("formatMarkdownReport states the exact live-call count and never claims success beyond the data", () => {
  const results = [
    row({ model: "a/b:free", accepted: true }),
    row({ model: "a/b:free", accepted: false, httpStatus: 429, errorCode: "rate_limit", rejectReason: "openrouter request failed (HTTP 429). Rate or quota limit reached." }),
  ];
  const summary = summarizeResults(results);
  const report = formatMarkdownReport({ results, summary, callsUsed: 2, callsPlanned: 24, stoppedOn429: true, models: ["a/b:free"], startedAt: "2026-12-18T00:00:00.000Z", finishedAt: "2026-12-18T00:01:00.000Z" });
  assert.match(report, /\*\*2 live, real HTTP calls to OpenRouter's free-tier models\*\*/);
  assert.match(report, /out of a planned 24/);
  assert.match(report, /stopped early after receiving an HTTP 429/);
  assert.match(report, /Cost: \$0/);
  assert.match(report, /a\/b:free/);
  assert.doesNotMatch(report, /100% accepted/);
});

test("formatMarkdownReport omits the 429 note and reports full completion when nothing was cut short", () => {
  const results = [row({ accepted: true }), row({ accepted: true })];
  const summary = summarizeResults(results);
  const report = formatMarkdownReport({ results, summary, callsUsed: 2, callsPlanned: 2, stoppedOn429: false, models: ["a/b:free"], startedAt: "t0", finishedAt: "t1" });
  assert.match(report, /\*\*2 live, real HTTP calls to OpenRouter's free-tier models\*\* — no paid models, no mocks — out of a planned 2\./);
  assert.doesNotMatch(report, /stopped early/);
  assert.match(report, /Stopped early on a 429: no/);
});

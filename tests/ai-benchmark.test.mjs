import test from "node:test";
import assert from "node:assert/strict";
import { summarizeResults, formatMarkdownReport } from "../scripts/ai-benchmark.mjs";

// Fabricated rows only — no network, no provider calls. This exercises just the
// script's pure result-summary/report logic.
const row = (over) => ({ model: "a/b:free", promptId: "p", promptLabel: "P", servedModel: "a/b:free", httpStatus: 200, errorCode: null, wallMs: 1000, inputTokens: 10, outputTokens: 5, truncated: false, accepted: true, correctClarification: null, rejectReason: null, rawReply: "{\"ok\":true}", ...over });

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

test("summarizeResults counts correct clarifications separately from accepted/rejected, globally and per model", () => {
  const results = [
    row({ model: "a/b:free", promptId: "add-heading", accepted: true, correctClarification: null }),
    row({ model: "a/b:free", promptId: "vague", accepted: false, correctClarification: true, rejectReason: "No edits applied. Ambiguous." }),
    row({ model: "c/d:free", promptId: "vague", accepted: false, correctClarification: false, rejectReason: "Incomplete edit." }),
  ];
  const summary = summarizeResults(results);
  // The old numbers are untouched by the new column.
  assert.equal(summary.successCount, 1);
  assert.equal(summary.failureCount, 2);
  assert.equal(summary.clarificationExpected, 2);
  assert.equal(summary.clarificationCorrect, 1);
  assert.equal(summary.byModel["a/b:free"].clarificationExpected, 1);
  assert.equal(summary.byModel["a/b:free"].clarificationCorrect, 1);
  assert.equal(summary.byModel["c/d:free"].clarificationExpected, 1);
  assert.equal(summary.byModel["c/d:free"].clarificationCorrect, 0);
});

test("summarizeResults treats a missing correctClarification field (pre-existing persisted rows) as not applicable", () => {
  const legacyRow = { model: "a/b:free", promptId: "p", promptLabel: "P", servedModel: null, httpStatus: 200, errorCode: null, wallMs: 500, inputTokens: null, outputTokens: null, truncated: false, accepted: true, rejectReason: null }; // no correctClarification, no rawReply — matches rows written before this feature existed
  const summary = summarizeResults([legacyRow]);
  assert.equal(summary.clarificationExpected, 0);
  assert.equal(summary.clarificationCorrect, 0);
  assert.equal(summary.byModel["a/b:free"].clarificationExpected, 0);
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

test('formatMarkdownReport shows "N/M applied" plus a correct-clarification tally, matching nemotron\'s real 6/8 + 1/1 shape', () => {
  const results = [
    ...Array.from({ length: 5 }, (_, i) => row({ model: "nvidia/nemotron-3.5-super-vl:free", promptId: `p${i}`, accepted: true })),
    row({ model: "nvidia/nemotron-3.5-super-vl:free", promptId: "add-heading", accepted: true }), // 6th applied
    row({ model: "nvidia/nemotron-3.5-super-vl:free", promptId: "mute-audio", accepted: false, correctClarification: null, rejectReason: "Incomplete edit: the requested mute was not included." }), // genuine failure, not a clarification case
    row({ model: "nvidia/nemotron-3.5-super-vl:free", promptId: "vague", accepted: false, correctClarification: true, rejectReason: "No edits applied. Ambiguous request." }), // 1/1 correct clarification
  ];
  const summary = summarizeResults(results);
  const report = formatMarkdownReport({ results, summary, callsUsed: 8, callsPlanned: 8, stoppedOn429: false, models: ["nvidia/nemotron-3.5-super-vl:free"], startedAt: "t0", finishedAt: "t1" });
  assert.match(report, /\*\*nvidia\/nemotron-3\.5-super-vl:free\*\*: 6\/8 applied \(75%\), 1\/1 correct clarification, median/);
  assert.match(report, /Correct clarifications: 1\/1/);
  // The results table carries its own "Correct clarification" column, independent of "Accepted".
  assert.match(report, /\| Accepted \| Correct clarification \| Reject reason \|/);
  assert.match(report, /\| no \| yes \| No edits applied\. Ambiguous request\. \|/);
  assert.match(report, /\| no \| — \| Incomplete edit: the requested mute was not included\. \|/);
});

test("formatMarkdownReport reports clarifications as not applicable when no such prompt ran", () => {
  const results = [row({ accepted: true, correctClarification: null })];
  const summary = summarizeResults(results);
  const report = formatMarkdownReport({ results, summary, callsUsed: 1, callsPlanned: 1, stoppedOn429: false, models: ["a/b:free"], startedAt: "t0", finishedAt: "t1" });
  assert.match(report, /Correct clarifications: n\/a/);
});

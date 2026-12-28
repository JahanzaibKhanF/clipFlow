import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// loop.ts is plain TS (no JSX), so it transpiles directly without the JSX-aware loader
// page.tsx itself would need. These two functions are the live preview loop's actual
// decision logic (M1.1): the bug was a stale `playingRef` read, not this logic, which was
// already correct — the fix (in page.tsx) sets the ref synchronously at loop start instead
// of relying on a useEffect mirror. A full DOM/React render test isn't set up in this repo
// (no @testing-library/react), so this covers what's actually unit-testable here.
const code = ts.transpileModule(await readFile('app/experiments/graphics-agent/loop.ts', 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { apiErrorText, loopPhase, shouldKeepPlaying } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

test('loopPhase wraps elapsed time into the animation period, including the exact boundary', () => {
  assert.equal(loopPhase(0, 0, 3), 0);
  assert.equal(loopPhase(1500, 0, 3), 1.5);
  assert.equal(loopPhase(3000, 0, 3), 0); // exactly one full period wraps back to 0
  assert.equal(loopPhase(4500, 0, 3), 1.5); // one period plus 1.5s
  assert.equal(loopPhase(10000, 2000, 3), loopPhase(8000, 0, 3)); // only elapsed-since-start matters
});

test('loopPhase never returns a negative value even for clock values before start', () => {
  assert.ok(loopPhase(500, 1000, 3) >= 0); // defensive: a negative elapsed should still wrap positive
});

test('shouldKeepPlaying requires both the playing flag and a matching loop token', () => {
  assert.equal(shouldKeepPlaying(true, 1, 1), true);
  assert.equal(shouldKeepPlaying(false, 1, 1), false); // stopped/paused
  assert.equal(shouldKeepPlaying(true, 1, 2), false); // a newer run superseded this one
  assert.equal(shouldKeepPlaying(false, 1, 2), false);
});

test('apiErrorText appends the provider reason when there is one', () => {
  assert.equal(apiErrorText({ error: 'Failed (HTTP 503).', debugUpstream: { reason: 'No capacity', providerName: 'X' } }, 'f'), 'Failed (HTTP 503). Reason from X: No capacity');
  assert.equal(apiErrorText({ error: 'Failed.' }, 'f'), 'Failed.');
  assert.equal(apiErrorText({}, 'Refine failed.'), 'Refine failed.');
});

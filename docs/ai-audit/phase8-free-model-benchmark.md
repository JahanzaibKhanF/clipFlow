# Phase 8 — Free-model benchmark for the AI Director

This report used **18 live, real HTTP calls to OpenRouter's free-tier models** — no paid models, no mocks — out of a planned 24, stopped early after receiving an HTTP 429 rate-limit response. Window: 2026-12-18T11:37:57.132Z → 2026-12-18T11:57:03.529Z.

Models tested (read from `OPENROUTER_MODELS`, filtered to `:free` IDs that do not start with `openrouter/`): nvidia/nemotron-3.5-super-vl:free, z-ai/glm-5.3:free, recursive/flint-v1.1:free.

Fixture: one video clip with linked audio and one title text layer (`src/types/types.ts` shapes), unchanged across every call — each of the 8 prompts was sent independently, with no conversation history. Every call went through the app's own `src/server/ai/providers.ts` → `prepareDirectorRequest` → provider → `parseEditorResponse` / `applyPlan` / `executeEditorPlan` / `assertRequestedOutcomes` chain, unmodified. "Accepted" means that whole chain accepted the plan exactly as the real app would; a rejection's reason is the app's own real validation message, not an invented one.

## Results

| Model | Prompt | Served model | HTTP/status | Wall ms | In tok | Out tok | Accepted | Correct clarification | Reject reason |
|---|---|---|---|---:|---:|---:|---|---|---|
| nvidia/nemotron-3.5-super-vl:free | Add heading | — | 200 | 14745 | — | — | yes | — |  |
| nvidia/nemotron-3.5-super-vl:free | Mute audio | — | 200 | 2895 | — | — | no | — | Incomplete edit: the requested mute was not included. Nothing was applied. Please try again. |
| nvidia/nemotron-3.5-super-vl:free | Fade in/out | — | 200 | 10634 | — | — | yes | — |  |
| nvidia/nemotron-3.5-super-vl:free | Slide-in motion | — | 200 | 5290 | — | — | yes | — |  |
| nvidia/nemotron-3.5-super-vl:free | Color/size change | — | 200 | 6061 | — | — | yes | — |  |
| nvidia/nemotron-3.5-super-vl:free | Trim | — | 200 | 14001 | — | — | yes | — |  |
| nvidia/nemotron-3.5-super-vl:free | Relative timing | — | 200 | 9678 | — | — | yes | — |  |
| nvidia/nemotron-3.5-super-vl:free | Vague request | — | 200 | 12465 | — | — | no | yes | No edits applied. Ambiguous request: “make this look better” — please specify what to improve (text style/color, layout, timing, effects, etc.). |
| z-ai/glm-5.3:free | Add heading | — | 429 (rate_limit) | 2448 | — | — | no | — | openrouter request failed (HTTP 429). Rate or quota limit reached. |
| recursive/flint-v1.1:free | Add heading | — | 408 (stopped) | 180004 | — | — | no | — | AI request cancelled or timed out. |
| recursive/flint-v1.1:free | Mute audio | — | 408 (stopped) | 180001 | — | — | no | — | AI request cancelled or timed out. |
| recursive/flint-v1.1:free | Fade in/out | — | 408 (stopped) | 180002 | — | — | no | — | AI request cancelled or timed out. |
| recursive/flint-v1.1:free | Slide-in motion | — | 408 (stopped) | 180000 | — | — | no | — | AI request cancelled or timed out. |
| recursive/flint-v1.1:free | Color/size change | recursive/flint-v1.1:free | 200 | 148551 | 7234 | 2902 | yes | — |  |
| recursive/flint-v1.1:free | Trim | recursive/flint-v1.1:free | 200 | 19052 | 7243 | 466 | yes | — |  |
| recursive/flint-v1.1:free | Relative timing | — | 408 (stopped) | 180001 | — | — | no | — | AI request cancelled or timed out. |
| recursive/flint-v1.1:free | Vague request | recursive/flint-v1.1:free | 200 | 45932 | 7230 | 473 | no | yes | No edits applied. Request is ambiguous: 'Make this look better' does not specify what to change (e.g., title style, video, animation, or effects). |
| z-ai/glm-5.3:free | Mute audio | — | 429 (rate_limit) | 784 | — | — | no | — | openrouter request failed (HTTP 429). Rate or quota limit reached. |

## Summary

- Total calls made: 18 (budget was 24; hard cap is 24)
- Overall success rate: 8/18 (44%)
- Correct clarifications: 2/2
- Overall median wall time: 14373ms
- Stopped early on a 429: yes
- Cost: $0 (every call used a `:free`-suffixed OpenRouter model; no paid model was configured or requested)

By model:
- **nvidia/nemotron-3.5-super-vl:free**: 6/8 applied (75%), 1/1 correct clarification, median 10156ms
- **z-ai/glm-5.3:free**: 0/2 applied (0%), median 1616ms
- **recursive/flint-v1.1:free**: 2/8 applied (25%), 1/1 correct clarification, median 180001ms

Failures:
- nvidia/nemotron-3.5-super-vl:free / mute-audio: HTTP 200 — Incomplete edit: the requested mute was not included. Nothing was applied. Please try again.
- nvidia/nemotron-3.5-super-vl:free / vague: HTTP 200 — No edits applied. Ambiguous request: “make this look better” — please specify what to improve (text style/color, layout, timing, effects, etc.).
- z-ai/glm-5.3:free / add-heading: HTTP 429 (rate_limit) — openrouter request failed (HTTP 429). Rate or quota limit reached.
- recursive/flint-v1.1:free / add-heading: HTTP 408 (stopped) — AI request cancelled or timed out.
- recursive/flint-v1.1:free / mute-audio: HTTP 408 (stopped) — AI request cancelled or timed out.
- recursive/flint-v1.1:free / fade-in-out: HTTP 408 (stopped) — AI request cancelled or timed out.
- recursive/flint-v1.1:free / slide-in: HTTP 408 (stopped) — AI request cancelled or timed out.
- recursive/flint-v1.1:free / relative-timing: HTTP 408 (stopped) — AI request cancelled or timed out.
- recursive/flint-v1.1:free / vague: HTTP 200 — No edits applied. Request is ambiguous: 'Make this look better' does not specify what to change (e.g., title style, video, animation, or effects).
- z-ai/glm-5.3:free / mute-audio: HTTP 429 (rate_limit) — openrouter request failed (HTTP 429). Rate or quota limit reached.

## Limitations — not claimed beyond what this run actually showed

- Single run, 8 prompts, one fixed fixture. This is not a statistically significant
  benchmark of model quality — it is a one-time snapshot of whether each free model's
  raw output passes the app's real validation chain for these specific prompts, at
  this specific time. Free-tier availability and rate limits fluctuate; re-running
  this script later can produce different results for the same models.
- No retries and no multi-turn correction were attempted (this is a single-call
  budget: 24 planned calls for 3 model(s) × 8 prompts). The app's
  real Director does attempt one correction call on an invalid first response;
  this benchmark intentionally does not, to stay inside the call budget.
- "Accepted" reflects the app's existing validation/outcome-check code exactly as
  shipped; it does not judge visual/creative quality beyond what that code checks.

## Data-recovery note

8 of the calls above (nvidia/nemotron-3.5-super-vl:free) were completed in an earlier invocation of this script that was interrupted by a host process restart before incremental per-call persistence existed. Their model, prompt, HTTP status, wall time, accepted/rejected outcome and reject reason were recovered from that run's console log and are real, observed values — only their served-model string and input/output token counts were not captured before the process was killed, and are shown as “—” above for that reason, not because the model omitted them. Incremental persistence (this script's sidecar at `docs/ai-audit/artifacts/phase8-benchmark/results.ndjson`) was added immediately after this was discovered, specifically so a future interruption cannot lose this detail again.

The "correctClarification" field did not exist yet when these rows were first recorded. For the two "vague" rows whose rejectReason already began with "No edits applied." (proof of a zero-operations plan with a real clarification summary), that field was backfilled to true from that already-recorded, already-true text — not from a new live call.

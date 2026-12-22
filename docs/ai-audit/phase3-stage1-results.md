# Phase 3 Stage 1 — graphics generation benchmark (SVG vs. procedural JSON)

This report used **16 live, real HTTP calls to OpenRouter's free tier** — no paid models, no mocks — out of a planned 16. Window: 2026-12-22T12:35:51.542Z → 2026-12-22T12:46:38.432Z.

Model tested: `nvidia/nemotron-3.5-super-vl:free` only (see Limitations). Options: **A** = direct SVG, validated by the existing, unmodified `validateSvg()`. **B** = procedural JSON, validated by the existing, unmodified `parseEditorResponse()` → `compileDrawing()` (the real Director's "draw" path) → native layers. Same 8 prompts sent to both options, independently, no conversation history. No screenshots were produced — the existing visual-check tooling (Playwright, or the native `canvas` package for `compositeFrame`) is not installed in this environment, and installing a renderer was out of scope for this benchmark; this is a disclosed gap, not a silent omission.

## Results

| Option | Prompt | HTTP/status | Wall ms | In tok | Out tok | Accepted | Reject reason |
|---|---|---|---:|---:|---:|---|---|
| A | Logo reveal | 502 (empty) | 42606 | — | — | no | Provider returned no usable text. |
| B | Logo reveal | 200 | 43944 | 1171 | 2048 | no | Truncated: the assistant reached its output limit before finishing. |
| A | Growing circle | 200 | 6093 | 248 | 340 | yes |  |
| B | Growing circle | 200 | 15759 | 1161 | 954 | yes |  |
| A | Drawn checkmark | 502 (empty) | 40330 | — | — | no | Provider returned no usable text. |
| B | Drawn checkmark | 502 (empty) | 40062 | — | — | no | Provider returned no usable text. |
| A | Bouncing ball | 200 | 45167 | 250 | 1899 | no | Invalid repeat count. |
| B | Bouncing ball | 502 (empty) | 50738 | — | — | no | Provider returned no usable text. |
| A | Progress bar | 200 | 14780 | 251 | 1022 | yes |  |
| B | Progress bar | 502 (empty) | 47396 | — | — | no | Provider returned no usable text. |
| A | Spinning star | 502 (empty) | 53845 | — | — | no | Provider returned no usable text. |
| B | Spinning star | 200 | 31149 | 1162 | 2048 | no | Truncated: the assistant reached its output limit before finishing. |
| A | Line draw-in | 200 | 23854 | 256 | 1167 | no | Unsupported attribute: line.stroke-dasharray. |
| B | Line draw-in | 502 (empty) | 53168 | — | — | no | Provider returned no usable text. |
| A | Pulsing heart | 502 (empty) | 39163 | — | — | no | Provider returned no usable text. |
| B | Pulsing heart | 502 (empty) | 38791 | — | — | no | Provider returned no usable text. |

## Summary

- Total calls made: 16 (budget was 16; hard cap is 16)
- Overall accepted rate: 3/16 (19%)
- Stopped early on a 429: no
- Cost: $0 (`:free`-suffixed OpenRouter model only; no paid model was configured or requested)

By option:
- **Option A**: 2/8 accepted (25%), median 39747ms
- **Option B**: 1/8 accepted (13%), median 42003ms

Failures:
- Option A / logo-reveal: HTTP 502 (empty) — Provider returned no usable text.
- Option B / logo-reveal: HTTP 200 — Truncated: the assistant reached its output limit before finishing.
- Option A / checkmark: HTTP 502 (empty) — Provider returned no usable text.
- Option B / checkmark: HTTP 502 (empty) — Provider returned no usable text.
- Option A / bouncing-ball: HTTP 200 — Invalid repeat count.
- Option B / bouncing-ball: HTTP 502 (empty) — Provider returned no usable text.
- Option B / progress-bar: HTTP 502 (empty) — Provider returned no usable text.
- Option A / spinning-star: HTTP 502 (empty) — Provider returned no usable text.
- Option B / spinning-star: HTTP 200 — Truncated: the assistant reached its output limit before finishing.
- Option A / line-draw: HTTP 200 — Unsupported attribute: line.stroke-dasharray.
- Option B / line-draw: HTTP 502 (empty) — Provider returned no usable text.
- Option A / pulsing-heart: HTTP 502 (empty) — Provider returned no usable text.
- Option B / pulsing-heart: HTTP 502 (empty) — Provider returned no usable text.

## Limitations — not claimed beyond what this run actually showed

- **Single model.** Every result above is `nvidia/nemotron-3.5-super-vl:free` only. It says nothing about the other
  free models configured in `OPENROUTER_MODELS`, any paid model, or how this model performs
  on different prompts. Do not read "A passed, B failed" (or vice versa) as a verdict on the
  representation in general — only on this model, on these 8 prompts, at this time.
- No retries were attempted; a single malformed/truncated/rejected response counts as a
  failure, matching this benchmark's one-call-per-cell policy.
- No screenshots/visual check was performed (see above) — "accepted" reflects schema/safety
  validation only, not recognizability or drawing quality.
- Free-tier availability and rate limits fluctuate; re-running this script later can produce
  different results for the same model and prompts.

## Recommendation: is Stage 2 (sandboxed Canvas code) justified?

**No — not by this run.** Breaking down the 13 failures by actual cause:

- **10 of 13 (77%)** were "Provider returned no usable text" — the model returned an empty
  completion, on both options roughly equally (4/8 for A, 5/8 for B). This happened *before*
  either validator ever saw a character to judge. A different output representation (Canvas
  code) does not fix a model that produces no text at all; this is a model-reliability issue
  upstream of the A/B/C choice entirely.
- **2 of 13 (15%)** were truncation (both option B, at the 2048-token output cap) — an output-
  budget issue, not a representation-expressiveness one; raising the token budget is the more
  direct fix to try, not a new sandbox.
- **1 of 13 (8%)**, option A's "line draw-in" prompt, is the only result that looks like a real
  representational gap: the model reached for `stroke-dasharray`/`stroke-dashoffset` — the
  standard SVG idiom for a line-drawing reveal — which this app's SVG allowlist doesn't
  currently permit. That's the one case this plan's Stage 2 gate was written to watch for. But
  it's addressable by a small, targeted addition to the *existing* SVG allowlist (two more safe,
  numeric-pattern attributes), not evidence that an entire new Canvas-code sandbox is needed —
  and per this plan's own non-goals, that allowlist change would be a product-code change
  requiring sign-off first, not something to bundle into a benchmark script.
- Option A's "Invalid repeat count" (bouncing ball) reads as a minor SVG syntax mistake by the
  model (an out-of-range `repeatCount` value), not a schema-expressiveness limit either.

Zero of the 16 calls failed because option B's native-layer schema *structurally* could not
express what was asked — every B failure was either empty or truncated, never a validation
rejection tied to a missing capability. That was the other concrete signal this plan said to
watch for, and it didn't show up here.

**Conclusion:** this run's dominant, repeated problem — empty completions on this one model for
drawing-style prompts — is not something Stage 2 would address, and the single real
expressiveness gap found has a much cheaper, more targeted fix than a new sandbox. Recommend
not starting Stage 2 yet. Before drawing any firm conclusion about drawing-task reliability,
re-run Stage 1 against the other two configured free models — this result may be specific to
`nemotron` on this task type, not evidence that free models in general can't do this.

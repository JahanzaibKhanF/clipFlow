# Graphics generation comparison plan (SVG vs. procedural JSON vs. sandboxed Canvas code)

Planning only. No code was changed, no live model calls were made, nothing was pushed.

A note on naming: this file is `phase3-graphics-comparison-plan.md` as requested, but "Phase 3"
already exists in this project's AI-audit history — it's the original SVG/SMIL experiment
(`docs/ai-audit/svg-experiment.md`, literally titled "Phase 3: independent SVG/SMIL experiment").
This doc is **not** a replacement or continuation of that phase number; it's a new comparison
plan that happens to be requested at this file path. To avoid confusion, it isn't called
"Phase 9" or similar here — that numbering decision is left to whoever schedules the work.

## 1. What already exists today

There are three relevant systems already in the repo, not two — both "A" (SVG) and "B"
(procedural JSON) already have two sub-variants worth distinguishing:

| | Where | Produces | Wired into Director/editor? | Exportable? | Rendered via |
|---|---|---|---|---|---|
| **A — direct SVG** | `src/utils/ai/svgExperiment/validate.ts`, `app/api/ai/svg-experiment/route.ts`, `app/experiments/svg/page.tsx` | Model writes raw SVG+SMIL text directly | No | No | Sandboxed `<iframe sandbox="allow-same-origin">` with a strict CSP, SMIL play/pause/restart |
| **B — procedural JSON → native layers** | `src/utils/ai/drawingCompiler.ts` (`DRAWING_SCHEMA`/`compileDrawing`), wired into `src/utils/ai/editorProtocol.ts`'s `mode:"draw"` branch | Compact JSON scene → real native shape/brush layers + keyframes | **Yes** — this is the one actual Director can return today | **Yes** — same native document as every other edit | The real `compositeFrame` compositor (same as video/text/export) |
| **B′ — procedural JSON → SVG** | `src/utils/ai/procedural/compiler.ts` (`PROCEDURAL_SCHEMA`/`compileProcedural`), `app/api/ai/procedural/route.ts`, `app/experiments/procedural/page.tsx` | A *different*, richer JSON scene schema (parent-relative boxes, alignment, mirroring) → SVG text, then re-validated by the same `validateSvg` as option A | No | No | Same sandboxed iframe as A |
| **C — sandboxed Canvas code** | Nothing | — | No | No | Nothing exists |

Supporting facts, so this isn't restated as new work:
- A and B′ are both dev-only, `development`-env + localhost-origin-gated API routes
  (`app/api/ai/svg-experiment/route.ts`, `app/api/ai/procedural/route.ts`), same pattern as
  the Director route. Neither validates on the server; validation happens client-side before
  anything renders.
- B (`compileDrawing`) is the only one of the three that produces something a user can select,
  recolor, move or keep editing after generation — because it ends up as ordinary native
  layers, not opaque markup/pixels.
- Phase 4 (`docs/ai-audit/phase4-procedural.md`) already ran a controlled, non-animated
  fixture through all of A, B and B′: at RGB tolerance 12, B′ vs. native differs at 0 of
  307,200 pixels, direct SVG (A) vs. native differs at 2 edge pixels. That's a controlled-fixture
  result, not a live-model quality result.
- Phase 4's actual **live** Qwen2.5-Coder:3b runs (not this repo's current OpenRouter free
  models) all failed: invalid group properties, missing parent relationships, self-referencing
  and circular mirrors. That was never revisited after Phase 4 concluded — live graphics
  quality on *any* model remains unproven for B/B′, and was never attempted for A.
- The existing Playwright browser tests (`tests/ai-svg.browser.mjs`, `tests/ai-procedural.browser.mjs`)
  already take real screenshots of rendered output (Phase 4: "Rendered screenshots at 0, 0.75
  and 1.5 seconds were inspected") — this is reusable machinery, not something to invent.
- A Worker + `OffscreenCanvas` pattern already exists in this codebase for unrelated reasons
  (`src/workers/encodeWorker.ts`, `src/workers/enhanceWorker.ts`, `src/utils/webCodecsRender.ts`,
  `src/utils/compositeFrame.ts`) — proven to work here, not a new technique for this app.

**What's missing:** a server-validated path for either SVG option (both rely entirely on
client-side validation); live-model evidence for any option beyond Phase 4's three failed
Coder-3B attempts; and all of option C — no sandbox, no execution harness, no schema, no
validator, no route, no page, no tests.

## 2. Safety plan for option C (sandboxed Canvas code)

Nothing here is built. This is a proposal to evaluate before writing any of it.

**Core design principle:** the model never gets a scheduling or recursion primitive. The
harness owns the render loop and calls the model's exported `draw(ctx, t)` function itself,
a fixed number of times, for a fixed set of sample times — the model's code never gets
`requestAnimationFrame`, `setInterval`/`setTimeout`, `async`/await-based loops, or recursion
into the harness. This removes most "infinite loop" and "runaway timer" risk by construction,
rather than by trying to detect it after the fact.

**Proposed sandbox: a dedicated Worker running `OffscreenCanvas`**, reusing the Worker
pattern already used by `encodeWorker.ts`/`enhanceWorker.ts`:

- Workers have no `document`, no `window`, no `localStorage` at all — that part of "no DOM,
  no storage access" is true by construction, not something to add.
- `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `indexedDB`, `caches`,
  `navigator.sendBeacon`, `RTCPeerConnection` and `BroadcastChannel` **are** reachable inside a
  Worker and must be explicitly deleted/overridden to throw before any model code runs. This
  needs to be an exhaustive, maintained allowlist (deny-by-default: only expose what's named
  below), not a denylist that can miss a newly shipped Web API.
- The model's code never sees a raw `CanvasRenderingContext2D`/`OffscreenCanvasRenderingContext2D`.
  It gets a constrained wrapper exposing only drawing primitives (`fillRect`, `strokeRect`,
  `beginPath`/`moveTo`/`lineTo`/`bezierCurveTo`/`closePath`/`fill`/`stroke`, `arc`,
  `save`/`restore`, `translate`/`rotate`/`scale`, `fillStyle`/`strokeStyle`/`lineWidth` setters)
  — no `drawImage` (no way to pull in external bitmaps), no raw `ArrayBuffer`/`TypedArray`
  constructors exposed through the wrapper.
- The code string itself is never `eval`'d on the main thread. It's loaded only inside the
  Worker, from a `Blob` URL built from the model's text — same pattern as any other dynamic
  Worker script, just never touching `window`.
- **Hard time limit:** enforced from the *main* thread via `worker.terminate()` after a fixed
  budget (same mechanism this app already uses for model calls — `AbortController` + `setTimeout`,
  see `DIRECTOR_TIMEOUT_MS`). A synchronous infinite loop inside the Worker cannot be preempted
  any other way; `terminate()` is the real backstop, not a cooperative timeout inside the sandbox.
- **Frame budget:** the harness decides how many times it calls `draw(ctx, t)` (e.g. a fixed
  N samples across a fixed duration, same idea Phase 4's drawing/procedural compilers already
  use for motion sampling) and simply stops calling it after N — the model's code never
  controls how many frames exist.
- **Memory budget:** honestly, a plain same-process Worker cannot give a *hard* memory ceiling
  for arbitrary JS — there is no standard way to cap a Worker's heap from outside. The practical
  mitigation is indirect: cap canvas dimensions (e.g. 1280×720 max), never expose raw buffer
  allocation through the wrapper API, and terminate on timeout before sustained growth matters.
  If real memory pressure shows up in testing, the escalation path is running the Worker's
  *page* in a separate, unprivileged browsing context (a dedicated `/sandbox` route loaded into
  `<iframe sandbox="allow-scripts">` with **no** `allow-same-origin`, so it gets an opaque,
  unique origin) — modern multi-process browsers isolate that into a separate OS process, which
  is a real crash/memory boundary a Worker alone doesn't give. That's more moving parts
  (postMessage bridging, a dedicated CSP, another route) and is proposed as an escalation, not v1.
- **No API key access:** this is already true today by construction, not something to add —
  the key lives only in `src/server/ai/providers.ts` (`import 'server-only'`) and is never
  serialized to the client; prior phases already grepped production bundles for it and found
  nothing. The sandbox only ever receives the already-generated code *text*, same as the SVG/
  procedural text flows today.

**Risks of this proposal:**
- Exhaustively blocking every network-capable global is a maintenance burden, not a one-time
  fix — a future browser API could reopen a side channel.
- `postMessage` back to the main thread is itself an unbounded channel unless the harness caps
  message size/count too (e.g. the returned frame bitmaps).
- Same-process Worker memory isolation is soft, as noted above — a deliberately memory-hungry
  script can still degrade or crash the tab before `terminate()` takes effect.
- Distinguishing "legitimately complex drawing" from "resource abuse" needs a concrete numeric
  policy (frame count, primitive-call count, wall time) decided before any code ships, not
  tuned reactively per model output — that would be exactly the kind of ad-hoc, output-specific
  rule this plan explicitly avoids (see §4).
- The escalation path (opaque-origin iframe) must never combine `allow-scripts` with
  `allow-same-origin` — that combination is a known sandbox-escape pattern and is explicitly
  out of scope (see §5).

## 3. Benchmark design

Goal: compare A, B and C on the *same* 8 prompts, reusing the free-model infrastructure
already built and tested in Phase 8 (`scripts/ai-benchmark.mjs`) rather than a new harness:
same one-call-at-a-time pacing, same ≥4s gap, same immediate stop on HTTP 429, same `:free`-
only guard, same incremental-persistence/resume sidecar (built specifically after Phase 8's
process-restart data loss, so this benchmark inherits that resilience from day one).

**Call budget, split into two stages so option C never spends calls on a sandbox that may
not be worth building.** The hard cap is 24 live calls, matching Phase 8's stated policy.

- **Stage 1 — A and B only.** 8 prompts × 2 options (A, B) × 1 model
  (`nvidia/nemotron-3.5-super-vl:free` — the model Phase 8 already found to be the current
  best of the three free models on the Director's native-edit prompts: 6/8 applied, 1/1
  correct clarification) = **16 calls**, leaving **8 calls in reserve** for retries (a 429,
  a timeout, or a malformed response worth re-running once, still inside the 24-call cap —
  not an excuse to loop until something passes). Both A and B already exist and are
  already tested; this stage needs no new code beyond the benchmark script itself.
- **Stage 2 — option C, conditional.** Only run if Stage 1's results show a concrete gap C
  could plausibly close (see §4) — e.g. prompts where A and B's schemas structurally can't
  express what was asked, or where both fail validation for reasons specific to their fixed
  primitive sets rather than model quality. Stage 2 is also gated on §2's sandbox actually
  being built first; it cannot run before that exists. If Stage 1 leaves no reserve calls
  (all 8 spent on retries) and Stage 2 is warranted, that's a new 8-prompt/1-option call
  budget to request separately, not something to squeeze out of Stage 1's leftovers.
- Comparing the other two free models across whichever options ran is an explicit follow-up
  after either stage is reviewed, never bundled into the same 24-call budget as that stage.

**Limitation: this benchmark, as scoped, tests one model.** Every result from Stage 1 (and
Stage 2, if it runs) reflects only `nvidia/nemotron-3.5-super-vl:free`'s behavior on these 8
prompts at the time it ran — it says nothing about `z-ai/glm-5.3:free`, `recursive/flint-v1.1:free`,
any paid model, or how nemotron itself performs on different prompts. Treat "A passed, B
failed" (or vice versa) as evidence about this one model, not a general verdict on the
representation, until the model-comparison follow-up above actually runs.

**The 8 prompts** (same text sent to all three options and, within budget, all tested models):
1. "Draw a simple five-pointed star."
2. "Draw a small rocket with a triangular nose and two fins."
3. "Draw a simple smiling face: a circle head with two eyes and a curved mouth."
4. "Draw a pinwheel with four blades that spins continuously."
5. "Draw a ball that bounces up and down."
6. "Draw a traffic light that cycles red, yellow and green."
7. "Draw a mechanical arm with two segments; rotate only the second segment around its joint."
   (continuity with Phase 4's own live "mechanical assembly" test)
8. "Make something fun." (deliberately vague — Phase 8 found this a useful signal for whether
   a model asks for clarification instead of guessing; same check applies here)

**Metrics per call, per option:**
- Valid output rate — did it pass that option's own existing validator unmodified
  (`validateSvg` for A, `compileDrawing`/native `PLAN_SCHEMA` for B, a to-be-built static check
  for C) with no retries, same as Phase 8's single-call policy.
- Render success — did validated output actually produce a non-empty, non-degenerate frame
  (not just schema-valid; e.g. reject an invisible/zero-area result), at one or more sampled
  times.
- Time (wall ms) and tokens (input/output) — same fields Phase 8 already records per call.
- Visual check: **one screenshot per successful result**, reusing existing, already-tested
  machinery rather than building new tooling:
  - A: Playwright screenshots the existing sandboxed iframe (`tests/ai-svg.browser.mjs`
    already does this).
  - B: render via the real `compositeFrame` compositor onto an offscreen canvas and capture
    it (Phase 4's browser test already did exactly this, at 0, 0.75 and 1.5s).
  - C: the sandbox's own `OffscreenCanvas.convertToBlob()` output, posted back to the main
    thread and saved — same screenshot idea, captured at the sandbox boundary instead of a
    DOM iframe.
  - This is still a **manual/qualitative** check (recognizability, correct motion) — no
    automated image-quality scoring exists or is proposed here. A simple shared rubric
    (recognizable subject: yes/no; requested motion present: yes/no) should be agreed before
    running it, so three different judgment calls aren't made ad hoc per screenshot.

## 4. Recommendation

**Build/invest in B first; do not start C yet.**

B (procedural JSON → native layers) is the only option that is already integrated into the
real Director, already produces genuinely editable/exportable layers (not opaque markup or
pixels), already renders through the same compositor as every other layer, and already has
unit + browser test coverage. Its only demonstrated problem is *live model reliability* —
Phase 4's three live failures (invalid group properties, missing parents, mirror cycles) were
never revisited. The highest-value, lowest-risk next step is re-running B's existing,
unmodified validator against the free model already configured (§3's Stage 1) and,
if the same failure classes recur, tightening the *system prompt's explanation* of those
specific constraints — not loosening `compileDrawing`'s checks to let bad output through.

C requires building an entire new subsystem (§2) before a single prompt can be tested, for a
representation that — even if it works perfectly — produces opaque pixels or markup the user
cannot keep editing, strictly less useful to the product than B's native layers. C's real
selling point (arbitrary imperative logic: loops, math, procedural variation) is plausible but
unproven. The right sequence is exactly §3's two-stage split: run Stage 1 (A and B, both
already built, zero new infrastructure) first, and only fund C's sandbox plus Stage 2 if that
stage shows a concrete gap — recognizable subjects B's schema structurally can't express, say —
that C could plausibly close. Building C speculatively, before that evidence exists, is the main thing this
recommendation argues against.

**Validation stays strict, with no prompt-specific rules**, matching how every existing
validator in this repo already works (`compileDrawing`, `compileProcedural`, `validateSvg` all
reject rather than guess or special-case wording): any future work on A/B/C must keep rejecting
malformed, unsafe or out-of-bounds output outright, and must never add a rule keyed to a
specific prompt's phrasing (e.g. no "if the prompt contains 'rocket' then allow X"). The
`expectClarification` handling added to the Phase 8 benchmark is the right model for this:
it's a property of the *prompt's intent* (ambiguous vs. not), checked generically, never a
match against the prompt's exact words.

## 5. Risk list and what we will NOT do

**Risks:**
- Free-tier rate limits and model timeouts already disrupted Phase 8 (`glm-5.3:free` 429'd
  twice; `flint-v1.1:free` hit the 180s deadline on 5 of 8 calls) — the same thing can happen
  here and cut this benchmark short too; the resume/persistence design accounts for that, not
  prevents it.
- 24 calls at up to 180s each is a worst case of up to ~72 minutes of real wall-clock time.
- A same-process Worker sandbox (§2) cannot give a hard memory ceiling — see that section's
  honest limitation, not a solved problem.
- The visual check is manual judgment, not an automated score — inconsistent grading across
  three people/sessions is a real risk without a written-down rubric.
- Underestimating C's actual build cost (a real hermetic sandbox is closer to a dedicated
  security project than a feature) is a risk for whoever schedules this next.

**What we will NOT do:**
- No prompt-specific rules or phrase-matching in any product validation code.
- No weakening of any existing validator (`compileDrawing`, `compileProcedural`, `validateSvg`,
  `PLAN_SCHEMA`) to make a benchmark pass.
- No network, DOM, storage or API-key access for option C's sandbox, ever — not even
  temporarily "for testing."
- No combining `allow-scripts` with `allow-same-origin` on any sandboxed iframe used for this
  work, now or in the escalation path.
- No paid models, no live calls beyond the stated cap, no retries on a 429.
- No code, infrastructure, dependency or production change in this planning phase — this
  document proposes; it implements nothing.

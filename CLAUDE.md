# ClipFlow: read this first

Read PROGRESS.md first (newest entries, at the top), then HANDOVER.md.
Both stop at 2026-12-18. For the graphics agent (Milestones 1-3) and everything later, use
this file, `git log`, and the docs named in the branch map (`git show <branch>:<path>`).

## Vision
ClipFlow is a browser video editor (Next.js 14, TypeScript, Canvas compositor, WebCodecs export).
We are building an AI agent inside it that works like Claude Code, but for graphics and video.
The user types "a cat running across the video". The agent:
1. PLANS the drawing and motion
2. WRITES ITS OWN canvas/SVG code (Three.js later)
3. RENDERS it
4. LOOKS at the result
5. FIXES it
6. gives an EDITABLE timeline layer that exports to video

It creates by code, not by pixels like a diffusion model.
Not wanted: emoji-style art, ready-made clipart as the main idea, hardcoded subjects, or
prompt-specific rules.

## Rules
- Free models only. OpenRouter model IDs must end in `:free`. No paid fallback.
- Never print keys or passwords. Keys live only in `.env.development.local`: do not open or print it.
- Changes are additive and minimal. Do not replace the editor.
- Do not weaken validation or the sandbox. Keep the 180 s Director deadline.
- AI routes stay development-only and localhost-only.
- Never claim tests or live calls passed unless you ran them. Always report files changed, tests
  run, limits, cost, and whether live inference ran.
- Push or merge ONLY when the owner asks. New work stays on separate branches, not main.
- Do not stop the owner's dev server (port 3000). Never run `npm run build` while it runs.

## Branch map (checked 2026-12-29)
| Branch | Commit | State | Reusable |
| --- | --- | --- | --- |
| `main` | 1a55d67 | Same as the live site. A push to main deploys it | Editor, AI Director, providers |
| `feat/graphics-agent-m3` | e9e718e | Local; GitHub has bf60860. Works | Sandbox, canvas-code layer on the timeline, preview, export |
| `feat/graphics-agent-loop` | from e9e718e | Current work starts here | |
| `feat/graphics-agent-quality` | 4c56a3c | Local. Only the fish improved. DO NOT MERGE | See below |
| `feat/scene-builder` | 0de738f | Local. Rejected: emoji-style pictures | See below |

Reusable on `feat/graphics-agent-quality`:
- `app/api/ai/graphics-agent/plan.ts`: plan schema, validation and geometry repair
- `app/api/ai/graphics-agent/ask.ts`: JSON request helper that counts and caps provider calls
- `app/experiments/graphics-agent/measure.ts`: frame measurements as text feedback, no vision needed
- `src/utils/ai/generatedCanvasSandbox.ts`: extra drawing helpers (limbs, gradients, shadows, gait)
- `docs/ai-audit/graphics-quality/README.md`: before/after images and honest verdicts

Reusable on `feat/scene-builder` (leave the Noto picture library behind):
- `src/utils/ai/scene/plan.ts`: scene planner schema that repairs bad values
- `src/utils/ai/scene/motion.ts`, `compile.ts`: motions to editable keyframes, ground line, framing, text placement
- `svg` field on `ImageDetails` plus `restoreProjectMedia.ts`: SVG image layers survive save/load
- Image loader effect in `ClipFlowApp.tsx`: fixes image layers being invisible after a project is reopened

Older branches (`feat/graphics-agent-m1`, `-m2`, `feat/phase3-*`, `feat/phase8-benchmark`) are history.

## Key files
Graphics agent (page: `/experiments/graphics-agent`)
- `app/api/ai/graphics-agent/route.ts`: prompt to one `draw(ctx, t, w, h)` function, never run on the server
- `app/api/ai/graphics-agent/refine/route.ts`: sends a contact sheet to a vision model, gets a critique and new code
- `app/api/ai/graphics-agent/shared.ts`: limits, default model, helper description, `localOnly` guard
- `app/experiments/graphics-agent/page.tsx`: generate, preview, up to 3 rounds, "Add to timeline"

Sandbox
- `src/utils/ai/generatedCanvasSandbox.ts`: Worker in an opaque-origin iframe, no network or DOM, 1.5 s per frame, code written for 640x360
- `src/utils/ai/generatedCanvasBitmapCache.ts`: the one place that closes frame bitmaps

Timeline layer
- `src/types/types.ts`: all layer types, including `GeneratedCanvasDetails`
- `src/utils/ai/generatedCanvasHandoff.ts`: passes the graphic from the experiment page to `/editor`
- `src/components/app/ClipFlowApp.tsx`: restores a project, then applies the handoff
- `src/components/layers/GeneratedCanvasRangeSlider.tsx`: its timeline row
- `src/context/useAppContext.tsx`: document state, undo/redo, `applyAiDocument` (one undo step)
- `src/utils/zStack.ts`: stacking order; a LOWER zIndex is in FRONT

Compositor and export
- `src/utils/compositeFrame.ts`: draws every frame, for both preview and export
- `src/components/preview/CompositorCanvas.tsx`: live preview
- `src/utils/renderVideo.ts`: export entry point
- `src/utils/webCodecsRender.ts`: main export
- `src/utils/clientRender.ts`: FFmpeg fallback; no keyframes, no feature parity

Providers
- `src/server/ai/providers.ts`: all providers, `:free` guard, safe errors (server only)

## Known facts
- Image review works with `particle-ai/particle-1:free` as a separate reviewer (2026-12-29), but it is
  often rate-limited (429). NVIDIA still returns 503 for images. The loop ran once for real: the critique
  was accurate, the drawings stayed poor. See `docs/ai-audit/graphics-loop/README.md`.
- A reviewer model must be listed in `OPENROUTER_MODELS` to appear on the page.
- Best free model so far: `nvidia/nemotron-3.5-super-vl:free`. Its drawings vary a lot between runs.
- Writers need room: reasoning on but bounded, code in a plain block, up to 5 min (`writerSettings` in
  `graphics-agent/shared.ts`). Off gives blobs; unbounded gives timeouts. Other free writers are untested
  (429s). See `docs/ai-audit/graphics-writers/README.md`.
- The free tier stops with HTTP 429 `free-models-per-day`. Plan live calls and count them.
- Valid code or JSON is not a good picture. Look at the rendered frames before judging.

## Tests
```sh
npx tsc --noEmit
node --test tests/*.test.mjs        # no network, no model calls
```
After switching branches, `tsc` errors only under `.next-dev/types` are stale dev-server files, not real errors.

Browser tests need a running dev server, Chrome, ffmpeg, and Playwright installed outside the repo:
```sh
npm install --prefix /tmp/clipflow-test-tools playwright
PLAYWRIGHT_MODULE=/tmp/clipflow-test-tools/node_modules/playwright/index.mjs \
BASE_URL=http://localhost:3000 node tests/ai-generated-canvas.browser.mjs
```
- `ONLY=core,portrait,errors,stacking,authoring` picks sections. `authoring` already fails on
  e9e718e (ambiguous "16:9" click in the test).
- `ai-live.mjs`, `ai-real-video.browser.mjs`, `ai-inference-bench.mjs` and `scripts/ai-*benchmark.mjs`
  make real model calls. Run them only on purpose.

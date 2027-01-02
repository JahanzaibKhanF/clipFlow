# ClipFlow: read this first

Read PROGRESS.md first (newest entries, at the top), then HANDOVER.md.
HANDOVER.md starts with "Current state": results, models, settings, open problems, next steps and setup.
For details of other branches use `git log` and the docs named in the branch map (`git show <branch>:<path>`).

## Vision
ClipFlow is a browser video editor (Next.js 14, TypeScript, Canvas compositor, WebCodecs export).
We are building an AI agent inside it that works like Claude Code, but for graphics and video.
The user types "a cat running across the video". The agent:
1. PLANS the drawing and motion
2. WRITES ITS OWN canvas/SVG code (Three.js for 3D)
3. RENDERS it
4. LOOKS at the result
5. FIXES it
6. gives an EDITABLE timeline layer that exports to video

It creates by code, not by pixels like a diffusion model.
Not wanted: emoji-style art, ready-made clipart as the main idea, hardcoded subjects, or
prompt-specific rules.

## Product rules
- ClipFlow must feel like a simple AI video generator: type, wait a little, watch. One box. Never show textures, models, bones or code in Simple view.
- The AI chooses everything itself. Every new feature must make results faster or better, otherwise leave it out.
- No paid tools. The library helps the AI. It is not clipart: the AI still makes the scene, light, movement and camera, and it may always build things itself.

## Rules
- Free models only. OpenRouter model IDs must end in `:free`. No paid fallback.
- Gemini is approved for its free tier only: models that Google's pricing page marks free of charge, through the
  allowlist in `src/utils/ai/geminiFree.ts`. Do not add an NVIDIA direct adapter (not available to the owner).
- Never print keys or passwords. Keys live only in `.env.development.local`: do not open or print it.
- Changes are additive and minimal. Do not replace the editor.
- Do not weaken validation or the sandbox. Keep the 180 s Director deadline.
- AI routes stay development-only and localhost-only.
- Never claim tests or live calls passed unless you ran them. Always report files changed, tests
  run, limits, cost, and whether live inference ran.
- Push or merge ONLY when the owner asks. New work stays on separate branches, not main.
- Do not stop the owner's dev server (port 3000). Never run `npm run build` while it runs.

## Branch map (checked 2027-01-01)
| Branch | Commit | State | Reusable |
| --- | --- | --- | --- |
| `main` | 1a55d67 | Same as the live site. A push to main deploys it | Editor, AI Director, providers |
| `feat/graphics-agent-loop` | newest | Current base: Gemini, best of 3, accept or reject fixes | The whole loop |
| `feat/3d-realism` | newest | THE NEWEST: start here. From `feat/3d-library`: light, air, camera, leaves, better export | Everything |
| `feat/3d-library` | 4377236 | Contained in `feat/3d-realism`. From `feat/3d`: the hidden library for 3D drawings, first picture at once | Everything |
| `feat/3d` | 7418bc6 | Contained in `feat/3d-library`. From `feat/simple-view`: AI-written Three.js as a timeline layer, project limit dialog | Everything |
| `feat/simple-view` | a1bc2db | Contained in `feat/3d`. From `fix/editor-bugs`: Simple view, one prompt box, files, project pictures, new design | Everything |
| `fix/editor-bugs` | newest | From `feat/ai-animate`: saving, media, export fixes, export storage | Everything |
| `feat/ai-animate` | d616e10 | From the loop branch: "AI Animate" panel inside the editor | Panel, job store, export fix |
| `feat/graphics-agent-m3` | e9e718e | Works. Contained in the loop branch | Sandbox, canvas-code layer, preview, export |
| `feat/graphics-agent-quality` | 4c56a3c | Only the fish improved. DO NOT MERGE | See below |
| `feat/scene-builder` | 0de738f | Rejected: emoji-style pictures | See below |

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
- `app/api/ai/graphics-agent/review/route.ts`: blind check, ranking, faults, comparison of two versions
- `src/utils/ai/graphicsLoop.ts`: the loop itself: best of 3, fixes, accept or reject, next model when one is busy
- `app/api/ai/graphics-agent/shared.ts`: limits, default model, helper description, `localOnly` guard
- `app/experiments/graphics-agent/page.tsx`: generate, preview, up to 3 rounds, "Add to timeline"

AI Animate (panel in `/editor`, development only)
- `src/utils/ai/animateJob.ts`: the job outside React: make, change, cancel, error sentences. No network or DOM code
- `src/utils/ai/animateBrowser.ts`: its fetch, live stream and sandbox rendering; `animateStore.ts`: the last 20 drawings (IndexedDB)
- `src/utils/ai/roughCode.ts`: makes unfinished code runnable for the rough preview; `animateTimes.ts`: estimates
- `src/components/panels/AiAnimatePanel.tsx`: the panel

Sandbox
- `src/utils/ai/generatedCanvasSandbox.ts`: Worker in an opaque-origin iframe, no network or DOM, 1.5 s per frame, code written for 640x360
- `src/utils/ai/threeSandbox.ts`: the 3D worker, its limits and sentences. 3D code is `build(THREE, w, h)`, known by `isThreeCode`. Three.js is the
  committed file in `public/vendor`, made by `scripts/build-three-sandbox.mjs`; the app never imports `three`
- Hidden library: `LIB`, 4th parameter of `build`. `library.ts` (page: finds the names in the code, fetches the files), `libraryWorker.ts` (the helper, runs in the sandbox),
  `libraryPrompt.ts` (what the writers are told), `libraryList.ts` (generated, do not edit), `scripts/library/build.mjs` (makes the files). Only CC0, each source in
  `docs/library/LICENSES.md`, at most 25 MB. Never rename or remove an item: saved projects use the names. Clear or natural names for an item: `OTHER_NAMES` in `libraryWorker.ts`, shown to the AI: `SHOWN` in `libraryPrompt.ts`
- Light and air of 3D with `LIB`: `filmWorker.ts` (the finished picture: corners, glow, haze, rays, film colours, export passes), `cameraWorker.ts` (the star that decides about blur, soft camera starts; asked once per load). Strengths: `FILM` in `libraryWorker.ts`.
  `render(t, w, h, quality)`: `play`, `still` or `export`. All three are text for the worker: a `//` comment inside a long line swallows the code after it, and a failure there shows only as the normal picture; run `ONLY=film` of `ai-three`.
  Never for drawings without a background. `leafOut` in `libraryWorker.ts`: real leaves for solid leaf bodies. Wind and copies must repeat with the scene: derive them from size and turn, not from the place
- `tree.hang(thing, 0)`, `tree.sit(thing, 1)`, `tree.branches`: places measured by `build.mjs` (`spots` in the list). `water` has no file; its waves close the loop
- 3D code with a mistake still gives a picture: `threeSoften.ts` guards each statement (only after the code failed as written; parser in `public/vendor`), `pose` in `threeSandbox.ts` plays code that adds to
  earlier values in steps of 1/60 s. Both follow from the code alone, so preview, export and reopening match. Never save the guarded code. `notes` of the sandbox: what was left out
- A movement that plays once has `// once: 8` as the first line of its code (`onceSeconds`, `markOnce`, `layerTime` in `generatedCanvasSandbox.ts`). Only the server
  writes that line. Every place that shows a drawing asks `layerTime`; never calculate the time with `% 3` yourself. `movementStart` of the layer: seconds cut at the beginning
- `src/utils/ai/previewFrames.ts`: frames of the live preview: drawn ahead, kept within 128 MB, 3D smaller while playing, exact when paused; it closes its own bitmaps. `onFresh`: the first picture of new code
- `src/utils/ai/generatedCanvasBitmapCache.ts`: closes the frame bitmaps of the export

Simple view and the one prompt box
- `src/components/editor/EditorShell.tsx`: picks Simple, desktop or phone; `src/utils/editorView.ts` remembers the choice
- `src/context/useAssistant.tsx`, `src/utils/ai/assistantJob.ts`, `assistantPlan.ts`: plan a request, run its steps
- `src/utils/ai/making.ts`, `src/components/preview/MakingPicture.tsx`: the glowing pixels while the AI works; a new drawing plays when its first picture is there (`making.ready`, `making.shown`)
- `src/utils/ai/resting.ts`: which AI was busy, kept in this browser; shared by drawing, planner and AI Director
- `src/utils/ai/busyRetry.ts`: a busy planner or AI Director step: wait, once more, then free OpenRouter backups, never the big Gemini models
- `src/utils/ai/localDirector.ts`: a refused edit gets one correction, then (prompt box only) one clean start; nothing is applied before all checks pass. `tidyText` in
  `editorProtocol.ts` tidies only slips without doubt
- After the first picture the job ends; check and repair go on quietly (`behind` in `animateJob.ts`, `checkQuietly` in `useAssistant.tsx`) and replace it only if the user has not changed or exported it. `keepTried`/`takeTried`: the preview takes over the tried 3D scene
- `src/utils/ai/calmPlace.ts`, `calmLook.ts`: a calm place for a title without a wished one. `library3d(chosen, words)` in `libraryPrompt.ts`: only the library items that can matter are described
- `src/utils/ai/titleStyle.ts`: the look of titles made by the prompt box; it fills only what the user and the AI left open
- `src/utils/ai/placeBeside.ts`, `layerBox.ts`: something new behind or in front of a layer; `src/utils/startDraft.ts`: words of the start page
- `app/api/ai/assistant/route.ts`: the planner call (small free model); `src/context/useDirector.tsx`: AI Director job
- `src/hooks/useMediaImport.ts`: the one import of photos, videos and music (Media panel and prompt box); `useFileDrop.ts`: dropped files.
  Music is a clip with `audioOnly`: width and height 0, never drawn. Filter it out wherever clips mean pictures

Design
- `app/globals.css` (top): every colour as a token, both themes. Use `bg-signal text-signal-ink` for the accent; never write
  colours or text below 13px into components. `tests/design.browser.mjs` checks this and makes the screenshots

Timeline layer
- `src/types/types.ts`: all layer types, including `GeneratedCanvasDetails`
- `src/utils/ai/generatedCanvasHandoff.ts`: passes the graphic from the experiment page to `/editor`
- `src/components/app/ClipFlowApp.tsx`: restores a project, then applies the handoff
- `src/components/layers/GeneratedCanvasRangeSlider.tsx`: its timeline row
- `src/context/useAppContext.tsx`: document state, undo/redo, `applyAiDocument` (one undo step)
- `src/utils/zStack.ts`: stacking order; a LOWER zIndex is in FRONT

Saving and storage
- `src/utils/projectSaver.ts`: when and how a project is saved (no React); `useProjectAutosave.ts` connects it
- `src/utils/projectRoom.ts` (`useProjectRoom.ts`, `ProjectLimitDialog.tsx`): all projects of the account are used (`PROJECT_LIMIT`, default 3): asked before AI work and when
  saving is refused. Every new way to start AI work must call `useRoomForWork` first. Never delete a project the user did not pick and confirm
- `src/utils/recentVideosStore.ts`: exported videos in the browser, at most 5; never remove one the user was not told about
- `src/utils/projectLocalStore.ts`: requests and small pictures per account and project, only in this browser, latest 20;
  `src/hooks/useProjectPictures.ts` takes and shows the pictures

Compositor and export
- `src/utils/compositeFrame.ts`: draws every frame, for both preview and export
- `src/components/preview/CompositorCanvas.tsx`: live preview
- `src/utils/renderVideo.ts`: export entry point
- `src/utils/webCodecsRender.ts`: main export
- `src/utils/clientRender.ts`: FFmpeg fallback; no keyframes, no feature parity

Providers
- `src/server/ai/providers.ts`: all providers, `:free` guard, safe errors (server only)

## Known facts
- Best writers, in this order: `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-helium` (the
  last two are untested live). Reviewer: `gemini-3.5-flash-lite`. Free limits per day and minute: 20 and 5 for
  each writer, 500 and 15 for the reviewer. Quota ledger: `src/server/ai/geminiQuota.ts`.
- The blind check also asks whether every main thing looks like what it is (`unlike`, comes back in `loose` with `look: true`). It shares the one repair with loose parts: never add a call for it.
- Sign-in check: 12 quiet seconds for a sleeping database (`WAKE_MS` in `useAuthContext.tsx`).
- Style: the planner always gives `dimension`; `styleOf` in `assistantPlan.ts` fills it in on the server. The page reads a missing one as flat (fake planners in tests rely on it).
- A backup is asked after 15 s of silence. One drawing: at most two repairs, one fresh start, 7 minutes (`START_WITHIN_MS`, `TOTAL_MS` in `animateJob.ts`, `TRY_MS` in `graphicsLoop.ts`).
- AI Animate: quality before speed. The main AI always thinks `medium`; only backups use `low`, in Fast and "Change"
  (`effortFor` in `animateJob.ts`). Change this only after a live comparison.
- Gemini settings: thinking `medium` for writers and `high` for the reviewer, 60,000 output tokens, streaming (without
  it Node gives up after 300 s), 10 minutes. HTTP 503 "high demand" is common: wait, then use the next model.
- Results of 2026-12-29: cat 5 to 8, fish 7 to 8 of 10. Both finals are first drawings; no live fix was accepted yet.
  See `docs/ai-audit/graphics-gemini/README.md`.
- The reviewer names subjects well but misjudges small movements ("static" for things that move).
- OpenRouter: best free writer `nvidia/nemotron-3.5-super-vl:free`, reviewer `particle-ai/particle-1:free`, often
  429. Writers need bounded reasoning, code in a plain block and 5 minutes (`writerSettings` in
  `graphics-agent/shared.ts`). See `docs/ai-audit/graphics-writers/README.md`.
- A model must be listed in `GEMINI_MODELS` or `OPENROUTER_MODELS` to appear on the page.
- Plan live calls and count them, failed ones too. The free tiers stop with HTTP 429.
- Export: drawings use two temporal layers and frequent keyframes (`drawn` in `videoCodecSelect.ts`), because the
  software H.264 encoder leaves specks. Footage-only exports are unchanged. See `docs/ai-audit/ai-animate/README.md`.
- With real AI the owner confirmed: flat drawings, titles, changes, a box behind a title, a 3D planet, a change of it, a 3D trip with a moving camera, the hidden library (also with a backup AI), 3D chosen by the AI, the glowing pixels. Not tested: see the top of PROGRESS.md.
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
- `ONLY=core,portrait,errors,stacking,authoring` picks sections. All five pass. Run at most two suites side by side: under more load they time out.
- `tests/ai-animate.browser.mjs`: `ONLY=flow,change,errors,mobile,transparent,live,video,specks`. Fake replies.
- `simple-view.browser.mjs` (`ONLY=switch,box,ask,once,making,end,again,screens,trouble,busy,lost,room,titles,beside,kept,loose,files,pictures,live,phone`) and `design.browser.mjs` (`ONLY=desktop,phone,light,phone-light`,
  `OUT_DIR=docs/design/simple-view` renews the pictures): fake replies only.
- `ai-three.browser.mjs` (`ONLY=sandbox,nowebgl,prompt,camera,light,clear,steps,forgive,models,film,library,animal,proof`): 3D; `film` light and air; `forgive` shows typical mistakes of an AI, `models` every model of the library; the last three use `library-scenes.mjs` and need a graphics card; run `camera` and `light` one after the other. The scenes in `three-scenes.mjs` exist only for tests.
- `ai-preview-speed.browser.mjs` (`ONLY=sandbox,play,library`, `MIN_FPS=24`): pictures per second on the real graphics card; run it alone.
- `editor-bugs.browser.mjs`: accounts, saving, media, export, storage on a fake database. Its header says how to start it.
  Never point it, or any sign-up, at the owner's server: that one uses the real database.
- `ai-live.mjs`, `ai-real-video.browser.mjs`, `ai-inference-bench.mjs` and `scripts/ai-*benchmark.mjs`
  make real model calls. Run them only on purpose.

# ClipFlow: project handover

Last updated: **2027-01-02**. Start here, then read [CLAUDE.md](CLAUDE.md) (rules and key files) and the
newest entry of [PROGRESS.md](PROGRESS.md). **A new session starts on the branch `feat/3d-realism`, the newest one**; it contains `feat/3d-library`, `feat/3d`, `feat/simple-view`,
`fix/editor-bugs`, `feat/ai-animate`, `feat/graphics-agent-loop` and all work so far. "Current state" below is up to date. The numbered sections after
it were written on 2026-12-04 and still describe the editor and the AI Director correctly; where they differ
from "Current state", this part wins.

# Current state

## What this is
ClipFlow is a browser video editor (Next.js 14, TypeScript, Canvas compositor, WebCodecs export). The current
work adds an AI agent that creates animated graphics by writing code: it plans, writes a Canvas 2D function,
renders it in a sandbox, looks at the frames, fixes what is wrong, and hands over an editable timeline layer.
It creates by code, not by generating pixels. A small hidden library gives it realistic light, surfaces and a few models. No clipart, no fixed subjects, no prompt-specific rules.

## What works
- **With real AI, confirmed by the owner:** flat drawings, titles, changes of a drawing, a box behind a title, a 3D planet with a moving camera, its rings changed to gold, a
  car driving through a 3D jungle with a camera that follows and then moves to the front, the hidden library, also with a backup AI, 3D chosen by the AI itself, and the glowing pixels while it works.
- **Light, air and camera for 3D** (`filmWorker.ts`, `cameraWorker.ts`): every 3D drawing with the library gets dark corners, glow, haze, film colours, a soft background behind a star and soft camera starts, by our own code. Three qualities: while playing,
  resting, export. A failure or a weak computer gives the normal picture. Solid leaf bodies get real leaves (`leafOut` in `libraryWorker.ts`). Checked with hand-written scenes only. Before and after: [docs/library](docs/library/README.md#light-and-air).
- **The first picture can be used at once** (`behind` in `animateJob.ts`): check and repair go on quietly and never replace what the user changed or exported. Titles without a wished place find a calm one (`calmPlace.ts`).
  The instructions for 3D are about a fifth shorter. Fake replies only.
- **The AI chooses 3D or flat** (`PLANNER_RULES`, `styleOf`); "make it a cartoon" and "make it look real" switch later. Choosing 3D is confirmed by the owner with real AI, switching is tested with fake replies only.
- **3D that does not fail**: forgiving helpers (`libraryWorker.ts`), wrong statements left out (`threeSoften.ts`), playing in equal steps (`pose` in `threeSandbox.ts`), two repairs and a fresh start inside 7 minutes
  (`make` in `graphicsLoop.ts`, `TOTAL_MS`). Tested with 29 scenes with typical mistakes, fake replies only.
- **The check sees wrong surfaces**: the blind check asks whether every main thing looks like what it is, and the one existing repair fixes it. Fake replies only.
- **A sleeping database** gets 12 quiet seconds (`WAKE_MS` in `useAuthContext.tsx`) before the page says that you are a guest.
- **While the AI works**: glowing pixels in the colours of the request (`making.ts`, `MakingPicture.tsx`), Simple view only.
- **Smooth preview** (`previewFrames.ts`): 25 to 30 pictures per second on the home laptop, before about 8. An export of a 3D scene takes about twice as long as before the light and air: 6 seconds of film, 95 seconds. Measure with `tests/ai-preview-speed.browser.mjs`.
- **Hidden library** (`library.ts`, `libraryWorker.ts`, `libraryPrompt.ts`, `public/library`): `LIB` gives 3D code light, materials and models; the same pictures in preview and export,
  27 to 32 per second on the home laptop. 48 files, 8.4 MB, CC0: also animals that walk, a woman, buildings, vehicles, furniture, water, green foliage, and places on branches. See [docs/library](docs/library/README.md).
  The first 28 files are confirmed by the owner with real AI, the newer ones only with hand-written scenes.
- **Movements that play once** (`// once: 8` as first line of the code, 3 to 12 seconds): chosen by the planner; everything else repeats every 3 seconds. Confirmed by the owner with real AI.
- **Small screens**: the request list stands beside the preview on wide screens (`beside:` in `tailwind.config.cjs`).
- **Refused edits** (`localDirector.ts`): one correction, then one clean start for the prompt box, all before anything is applied and inside 180 s.
- **Not tested:** `npm run build` on `feat/3d`; with real AI: the third and fourth round of 2027-01-02 (first picture at once, calm titles, sizes, light and air); the second round (new models, water, foliage, the new question of the check), switching the style, the clean start, "make it 3D", backups of a busy AI, repair of loose parts; real phones, Firefox, Safari.
- **Titles** (`titleStyle.ts`): titles of the prompt box get a good default look and know style words such as "neon" and "typewriter". Tested with fake replies only.
- **Project limit** (`projectRoom.ts`, `ProjectLimitDialog.tsx`): with all projects used (`PROJECT_LIMIT`, default 3), the user is asked before AI work starts, and again if saving is refused: delete a chosen project or go on without saving.
- **Graphics loop** (`src/utils/ai/graphicsLoop.ts`): three different first drawings, a blind check of each
  (the reviewer is not told the request), a ranking in random order, then at most three small fixes. A fix is
  kept only if a comparison finds it clearly better twice, with the order swapped.
- **Free Gemini models** as writer and reviewer, through an allowlist and a quota ledger
  (`src/utils/ai/geminiFree.ts`, `src/server/ai/geminiQuota.ts`). OpenRouter `:free` models still work.
- **Sandbox**: generated code runs in a Worker inside an opaque-origin iframe, without network or DOM.
- **Timeline layer**: generated graphics can be moved, trimmed, resized, rotated, reordered, saved and exported.
- **AI Animate** (`feat/ai-animate`): the same loop as a panel inside the editor, with "change it" and transparent
  backgrounds. See [docs/ai-audit/ai-animate](docs/ai-audit/ai-animate/README.md).
- **Simple view** (`feat/simple-view`): one prompt box that plans drawings and edits and runs them step by step. "Advanced" is
  the full editor. Only where the AI works: development, on localhost. The owner tried it with real AI, with
  success; backups for a busy AI were tested with fake replies only.
- **Busy AI** (`busyRetry.ts`, `resting.ts`): one that was busy is asked last for 10 minutes. The planner and edit steps wait, ask once more, then use free OpenRouter models. Needs `OPENROUTER_API_KEY`
  and `:free` names in `OPENROUTER_MODELS`. **New shapes behind or in front of a layer**: `placeBeside.ts`, `layerBox.ts`.
- **3D** (`feat/3d`, `threeSandbox.ts`): the AI writes Three.js code; preview, trim, undo, save, reopen and export work as for flat drawings.
  The owner made a 3D planet with real AI on a real graphics card, with success. Exact next steps: the top entry of [PROGRESS.md](PROGRESS.md).
- **Files in the prompt box** (`useMediaImport.ts`): photos, videos and music, by "+" or drag and drop. Music is a clip with `audioOnly`.
- **Kept in this browser** (`projectLocalStore.ts`, `startDraft.ts`): words not sent yet, the list of requests and a small picture per project, for the latest 20.
- **Design**: charcoal and one accent (marigold), as tokens in `app/globals.css`. Pictures: `docs/design/simple-view/`.
- **Saving** (`fix/editor-bugs`): `src/utils/projectSaver.ts` holds the rules. Bugs found, fixed and still open:
  [docs/ai-audit/editor-bugs](docs/ai-audit/editor-bugs/README.md).
- **Tests**: unit tests without network, and browser tests of the real editor with fake replies.

## What did not work, and why
| Attempt | Result | Reason |
| --- | --- | --- |
| Reasoning off, forced JSON, "compact" code | Blobs | The writer had no room to plan |
| Unlimited reasoning on free OpenRouter models | Timeouts, no drawing | They thought for 5 minutes and wrote nothing |
| Rewriting a drawing from a critique | New faults replaced old ones | Nothing protected the good parts; now fixes are small and compared |
| Gemini without streaming | Failed after 300 s | Node ends a request whose reply has not started; streaming fixed it |
| `feat/graphics-agent-quality` | Only one subject improved | Not merged |
| `feat/scene-builder` | Rejected | Ready-made pictures looked like emoji, not like created art |
| NVIDIA directly | Not used | Not available in the owner's country |

## Models and settings
| Role | Model, in this order |
| --- | --- |
| Writer | `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-helium` |
| Reviewer | `gemini-3.5-flash-lite`, then `particle-ai/particle-1:free` on OpenRouter |
| OpenRouter writer | `nvidia/nemotron-3.5-super-vl:free` |

- Gemini writer: thinking level `medium` (in AI Animate, backups use `low` in Fast and "Change"; the main AI never does), 60,000 output tokens, streaming, 10 minutes, code in a plain block.
- OpenRouter writer: reasoning limited to 4,000 tokens, 32,000 output tokens, streaming, 5 minutes.
- Reviewer: thinking level `high`, 9 pictures (8 frames over one repeat of the movement and one at 1280x720).
- Free limits per day and per minute: the four writers 20 and 5 each, the reviewer 500 and 15. They reset at
  midnight Pacific time. The ledger is `clipflow-gemini-quota.json` in the system's temporary folder. It counts per
  machine: calls made on another computer the same day are not in it, but a daily-limit answer from Google is.
- Google is sometimes busy (HTTP 503). The loop waits, then uses the next model.
- Only models that Google's pricing page marks free of charge are on the allowlist. There is no paid fallback.

## Results of 2026-12-29
| Request | Before (nemotron) | Now, final drawing | Timeline and export |
| --- | --- | --- | --- |
| a cat running across the video | 5 of 10 | 8 of 10, `gemini-4-hydrogen` | Passed |
| a cartoon of a fish | 7 of 10 | 8 of 10, `gemini-4-hydrogen` | Passed |

Scores are the coding assistant's opinion from looking at the frames. Pictures, code, the exported video and all
call logs: [docs/ai-audit/graphics-gemini](docs/ai-audit/graphics-gemini/README.md).

## Unfinished parts
- **The cat's fix was never written** (paws touch the ground, shadow follows the jump): Google was busy and the run
  reached its limit of 10 writer calls.
- **No live fix was accepted yet.** Three fish fixes were written and rejected. Accepting is covered by fake replies only.
- Bird and car were not drawn with Gemini. `gemini-3.6-flash` and `gemini-helium` are untested live.

## Open problems
1. The reviewer sometimes ranks the weaker drawing first (see the Best run in `docs/ai-audit/ai-animate`), and it
   misjudges small movements: it called moving bubbles and fins static. Fixes are therefore often pointless.
2. Tails and limbs made of joined pieces show kinks. This branch adds general advice against it. The first
   cat drawn with it has a smooth tail; more examples are needed.
3. Exported videos keep small dark specks behind moving drawings. The cause is the software H.264 encoder, not the
   drawing. This branch reduces them by about 70%.
4. Google is often busy. AI Animate asks a backup after 15 seconds (`START_WITHIN_MS`) and then uses backups first for 10 minutes.
   3D code that is played in steps and repeats may jump where it starts again.
5. Not tested live yet: Best with parallel drawings, "Change" after the last update, and whether the main AI is just as
   good with less thinking. Until that is proven it keeps `medium`.
6. Each request was run once. The scores say nothing yet about how steady the results are.

## Next steps, in this order
1. On a new computer: set it up (below), stay on `feat/3d-library`, run the unit tests, `tsc` and the browser tests.
2. The "Exact next steps" at the top of [PROGRESS.md](PROGRESS.md): real requests in Simple view, and `npm run build` with the dev server stopped. Then run the "Next test"
   of AI Animate in [PROGRESS.md](PROGRESS.md): normal against reduced thinking, then Best and "Change".
   At most 12 writer calls, after the daily limit has reset (about 13:00 Pakistan time).
3. Check by hand what the bug check could not test (real Google sign-in, uploads, phone), then merge
   when the owner says so (`feat/3d` contains everything).
4. Forgotten password and confirming addresses: planned in [docs/plans/account-emails.md](docs/plans/account-emails.md).
5. Cloud upload of the user's files (now they stay on the device; another computer has to pick them again).
6. 3D: more real requests, then better scenes (`CRAFT_3D`).
7. Live site with login and limits.

Smaller ideas for the drawing loop: give the reviewer measured movement next to the pictures
(`app/experiments/graphics-agent/measure.ts` on `feat/graphics-agent-quality` is a start), and repeat the cat until a fix is
accepted or rejected live. Nothing is merged; a push to `main` deploys the live site.

## Branches
| Branch | Commit | State |
| --- | --- | --- |
| `main` | 1a55d67 | Live site |
| `feat/graphics-agent-loop` | newest | Base of the current work |
| `feat/3d-library` | newest | **Start here.** The hidden library, 3D that does not fail, built on `feat/3d` |
| `feat/3d` | 7418bc6 | AI-written 3D and the project limit dialog, built on `feat/simple-view` |
| `feat/simple-view` | a1bc2db | One prompt box, Simple view, new design, built on `fix/editor-bugs` |
| `fix/editor-bugs` | newest | Bug fixes and export storage, built on `feat/ai-animate` |
| `feat/ai-animate` | d616e10 | AI Animate panel, built on the loop branch |
| `feat/graphics-agent-m3` | e9e718e | Timeline layer. Contained in the loop branch |
| `feat/graphics-agent-quality` | 4c56a3c | Experiment, do not merge. Useful parts are listed in CLAUDE.md |
| `feat/scene-builder` | 0de738f | Rejected. Useful parts are listed in CLAUDE.md |
| `feat/graphics-agent-m1`, `-m2` | a24633f, 71d65cd | History |
| `feat/phase3-plan`, `feat/phase3-stage1`, `feat/phase8-benchmark` | 150d3f7, 865cb74, c55c46f | History |


## Set up on a new computer (Ubuntu)
1. Install Git, Node 24 (24.16.0 is what was used; 20.16 or later is needed), Google Chrome and ffmpeg.
2. Get the code. A plain clone brings every pushed branch:
   ```sh
   git clone https://github.com/JahanzaibKhanF/clipFlow.git && cd clipFlow
   git switch feat/3d                      # contains feat/simple-view, fix/editor-bugs, feat/ai-animate and feat/graphics-agent-loop
   npm ci
   ```
3. Create `.env.development.local` in the project folder. It is ignored by Git and must stay that way. Names:
   - For the graphics agent: `GEMINI_API_KEY`, `GEMINI_MODELS`. Optional: `OPENROUTER_API_KEY`, `OPENROUTER_MODELS`.
   - For accounts and saved projects: `DATABASE_URL`, `JWT_SECRET`, `ADMIN_PASSWORD`, `NEXT_PUBLIC_APP_URL`.
     A database that already exists needs `db/2026-12-29-additions.sql` once (only adds two tables).
   - For processed media: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.
   - `GEMINI_MODELS` is a comma-separated list, for example
     `gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-helium,gemini-3.5-flash-lite`.
     `OPENROUTER_MODELS` may contain only names ending in `:free`.
   - Bring the values over privately (password manager or a USB stick), never through Git, chat or email.
4. Start it with `npm run dev` and open http://localhost:3000/editor. Guests can edit without a database.
5. Not in Git: imported media, projects saved in the browser, `docs/ai-audit/artifacts/` (old raw test output,
   8 MB, not needed), and Claude Code's own memory and settings.

## Run and test
```sh
npx tsc --noEmit
node --test tests/*.test.mjs                # no network, no model calls

# Browser tests: a running dev server, Chrome, ffmpeg, and Playwright outside the repository
npm install --prefix /tmp/clipflow-test-tools playwright
export PLAYWRIGHT_MODULE=/tmp/clipflow-test-tools/node_modules/playwright/index.mjs BASE_URL=http://localhost:3000
for s in core errors portrait stacking authoring; do ONLY=$s node tests/ai-generated-canvas.browser.mjs; done
node tests/support/media.mjs                # test videos in /tmp for the older tests/ai-*.browser.mjs
```
- `tests/simple-view.browser.mjs` and `tests/design.browser.mjs` need only a dev server; every answer is fake.
- `tests/editor-bugs.browser.mjs` needs its own server with a fake database; its header says how. Never use the real one.
- `docs/ai-audit/graphics-gemini/tools/` holds the scripts behind the evidence: `loop.mjs` (whole loop through
  the page), `race.mjs` (one drawing per writer), `timeline.mjs` (Add to timeline, play, trim, undo, export,
  compare) and `sheet.mjs`. `loop.mjs` and `race.mjs` make real model calls and count them.
- Do not run `npm run build` while the dev server runs.
- After switching branches, `tsc` errors only under `.next-dev/types` are leftovers of the dev server.

---

# Editor and AI Director (written 2026-12-04)

Last reviewed: **2026-12-04**. Original workspace: `/home/jahanzaib/Documents/videoEditor`.
This document is intended for a new computer and a new coding assistant, including
Claude Code. It contains no credentials. Paths below are repository-relative unless
explicitly identified as machine-local.

## 1. Read this first

ClipFlow is a browser video editor with a Next.js backend and an experimental AI
Director. The native editor is substantially implemented. AI execution, geometry,
layout, history and export have controlled regression coverage; **general model
understanding and artistic drawing quality remain unreliable**. Passing JSON/schema
validation is not evidence that the requested edit or drawing is correct.

Current development state: **Phase 6 provider-led architecture revision completed and
verified in controlled tests; ready for manual model interpretation testing.** No next
phase is in progress. Do not restart the audit or rebuild the editor.

The owner's architectural requirement is:

> AI interprets natural language, context, targets, properties, quantities and
> relationships into structured editor actions. TypeScript deterministically executes,
> calculates, validates and renders those actions. Example prompts are tests, not a
> vocabulary or sentence list to hardcode.

In particular:

- Provider interpretation is the default. Instant shortcuts are optional and disabled
  by default. Do not restore phrase matching as the primary intelligence system.
- Arbitrary combinations of supported editor actions must remain available to the model.
  Do not add special cases for individual prompts, animals, faces, houses or drawings.
- Preserve responsive layout, native drawing compiler, provider adapters, conversation,
  intent routing, native transactions, Canvas preview, timeline and WebCodecs export.
- Keep the 180-second total Director deadline. Do not hide failures by increasing it,
  silently dropping requested operations or weakening validation.
- Do not repeatedly run expensive local inference. Use deterministic tests and saved
  responses first; a live request must answer a specific unverified question.
- Do not modify the owner's unrelated admin or other projects. Earlier form/toast and
  trading-bot messages were unrelated and explicitly excluded from this project.
- Current code, this handover and the newest report supersede older plans. Old progress
  entries saying “continue” or “next” are historical, not unfinished instructions.

Start by reading [PROGRESS.md](PROGRESS.md), especially its first entries, and
[the current architecture report](docs/ai-audit/phase6-provider-led.md). The full report
index is in section 13.

## 2. Repository and transfer state

### Git snapshot

The initial handover inspection found uncommitted Phase 5/6 implementation and reports.
During the read-only review, commits appeared from outside this assistant session:

- Branch: `main`.
- `495cd71` — `feat: update PROGRESS.md with Phase 6 architecture revision and verification details`.
- Latest implementation commit: **`ec25a4c` — `updated code`**.
- Subsequent status was clean before creating this handover. The prior modified/untracked
  provider, experiment, dispatch and test files are now committed. This assistant did
  not make those commits. Remote push/synchronization was not verified.
- This documentation task creates `HANDOVER.md`; it does not commit or push it. Include
  it in the transfer even if it is still untracked. Recheck `git status` at transfer time.

Useful read-only checks on both machines:

```sh
git status --short
git log -3 --oneline
git diff --stat
git ls-files --others --exclude-standard
```

Ensure the transferred checkout actually contains `ec25a4c` and this file; do not assume
an older remote clone includes the latest work. A Git diff alone does not include
untracked files. No source was deleted or reset while preparing this document.

### Files/data a normal clone does not restore

| Item | Restore/transfer guidance |
| --- | --- |
| `.env.development.local` | Exists locally and is ignored. Recreate privately from the environment-variable inventory below. Never paste it into this document or commit it. |
| `docs/ai-audit/artifacts/**` | About 8 MB at review; mostly ignored. Contains raw responses, metrics, screenshots, decoded frames, MP4s and verification logs. Copy separately if historical evidence is needed; review for user prompts/media before sharing. |
| Required benchmark fixture | `docs/ai-audit/artifacts/2026-11-20-inference/qwen2.5-3b-mute.json` is explicitly unignored **and tracked**. Preserve it; offline benchmarks/tests reference it. |
| `/tmp/phase6r-*.log` and older `/tmp` logs | Ephemeral verification logs. Not in Git and not guaranteed to survive reboot. Latest results are summarized in reports; copy logs if detailed evidence is wanted. |
| `/tmp/ai-layout-portrait.mp4`, `/tmp/ai-green-screen.mp4`, `/tmp/ai-motion-source.mp4` | Local browser-test fixtures. Transfer or recreate before those tests. See section 11. |
| Original imported media | Files remain on the user's disk, not in Git or ordinary project metadata. Transfer originals and relink them on the new machine. |
| Browser storage | IndexedDB holds file handles, background-removed assets and recent rendered videos. Handles, permissions and object/blob URLs do not transfer as ordinary source files. Export any important outputs/assets and relink originals. |
| Database / Cloudinary data | Remote state is separate from source. Preserve the intended account/database and project metadata; source checkout alone is not a backup of these services. |
| Ollama models | Installed outside the repository in the Ollama service's model store. Install/pull on the new machine or use the service's supported storage migration. Never assume a copied `node_modules` contains weights. |
| `.claude/settings.local.json` | Ignored per-machine assistant settings, if present. Not required application source; review separately rather than blindly importing permissions. |
| `node_modules`, `.next`, `.next-dev`, `*.tsbuildinfo`, `next-env.d.ts` | Disposable/install-generated state. Recreate; do not treat it as authoritative source or required transfer data. |

`.gitignore` ignores `.env`, `.env*.local`, PEM files and generated build/artifact paths.
A plain `.env.development` is **not** covered by the local-env glob; use the ignored
`.env.development.local` convention for private local values.

## 3. Technology stack and application boundaries

| Area | Implementation |
| --- | --- |
| Framework | Next.js App Router `^14.2.35`, React/React DOM `^18.3.1`, TypeScript `^5.5.3` with strict checking |
| Styling/UI | Tailwind CSS 3, global CSS/design tokens, lucide-react, react-toastify; responsive desktop/mobile shells |
| Editor state | React context/hooks, typed native layer objects, session snapshots, atomic AI transactions |
| Preview | Canvas 2D compositor, animation/keyframe utilities, playback engine and interaction overlay |
| Primary export | WebCodecs, OffscreenCanvas/worker encoding, Mediabunny, MP4/WebM muxers; shared frame compositor |
| Fallback export | FFmpeg.wasm/client renderer when no supported WebCodecs encoding configuration is available; no silent fallback after a WebCodecs job fails |
| Local media | File System Access API where available, file input fallback, IndexedDB handles/assets and relink workflow |
| AI | Server-only Ollama JS client (`ollama ^0.6.4`); optional fetch-based OpenAI, Anthropic and Gemini adapters |
| Manual ML tools | IMG.LY background removal; Transformers.js, ONNX/WASM and workers for other tools such as captions. These dependencies remain necessary despite removal of browser LLM Director experiments. |
| Backend data | Neon PostgreSQL through `@neondatabase/serverless`; JSONB project/template/preset metadata |
| Authentication | JWT sessions, bcrypt password hashes, optional Google OAuth; separate admin authentication |
| Asset hosting | Cloudinary for relevant uploaded assets/processed resources; ordinary project media remains local |
| Delivery | GitHub Actions + Netlify CLI/plugin, `next.config.mjs` and `netlify.toml` |
| Tests | Node's built-in test runner with TypeScript loading/transpilation; external Playwright/Chrome and system ffmpeg/ffprobe for browser/export tests |

Use `package-lock.json` and `npm ci` for actual resolved versions. This is one Next.js
application, not a monorepo. No new dependencies were added for the provider-led revision.

### Pages and server endpoints

- `/`: landing page.
- `/editor`: lazy-loaded startup/auth/guest flow and full native editor.
- `/settings`: existing admin/settings interface for templates, presets and users.
- `/experiments/svg`: isolated direct SVG/SMIL generation and validated iframe preview.
- `/experiments/procedural`: isolated structured-scene → deterministic SVG/SMIL experiment.
- `/api/ai/director`: catalog discovery via GET; bounded streamed editing requests via POST.
- `/api/ai/svg-experiment`, `/api/ai/procedural`: experimental generation routes.
- `/api/auth/*`, `/api/projects/*`, `/api/templates`, `/api/motion-presets`,
  `/api/bg-removed`, `/api/admin/*`: authentication, metadata and asset services.

**All three AI APIs are currently development-only and localhost/same-origin guarded.**
They return 404 outside development and reject unsupported origins/hosts. Cloud adapters
also sit behind these guards. A passing production build does not enable hosted AI.
A Netlify function's loopback is its server, not the visitor's computer. Do not claim
that a deployed site can reach the user's Ollama through this server-side configuration.

## 4. Architecture and important files

### Native editor, persistence and rendering

| File/directory | Responsibility |
| --- | --- |
| `src/types/types.ts` | Native layer, animation, effect, project and render-job types. Start here before changing properties. |
| `src/context/useAppContext.tsx` | Document state, selection, history, `applyAiDocument`, engine contexts and session AI conversation. AI commits are immediate single history steps; manual edits use snapshot/debounce handling. |
| `src/context/useAuthContext.tsx` | Auth status and account session handling. |
| `src/components/app/ClipFlowApp.tsx` | Startup, guest/auth, template setup, saved project hydration and lazy editor loading. |
| `src/components/editor/*` | Desktop/mobile layout and shared shell. |
| `src/components/panels/*`, `src/components/editors/*` | Manual editing tools and property panels; UI presence alone does not establish AI support. |
| `src/components/layers/*`, `src/components/timeline/*` | Track UI, duration/range controls, keyframe lanes and graph editing. |
| `src/components/preview/CompositorCanvas.tsx`, `InteractionOverlay.tsx` | Canvas preview wiring and on-screen selection/drag/text overlay. |
| `src/utils/CanvasEngine.ts`, `AnimationEngine.ts`, `keyframes.ts` | Playback/animation calculation and interpolation. |
| `src/utils/compositeFrame.ts` | Shared actual drawing logic for native layers, effects, transitions, chroma and text. Preview/export consistency depends on this. |
| `src/utils/renderVideo.ts` | Export entry point, codec selection and job/error lifecycle. |
| `src/utils/webCodecsRender.ts`, `src/workers/encodeWorker.ts` | Source decoding/composition, audio and encoding/muxing for primary exports. |
| `src/utils/clientRender.ts`, `ffmpegEngine.ts`, `renderJobRegistry.ts` | Fallback rendering and export job/cancellation infrastructure. |
| `src/utils/measureText.ts`, `brushPath.ts` | Shared text measurement/wrapping and native smooth/closed brush geometry. Reuse, do not duplicate. |
| `src/utils/splitLayer.ts`, `addClipToTimeline.ts`, `deleteVideo.ts` | Existing media/timeline operations and linkage helpers. |
| `src/utils/chromaKey.ts`, `colorAdjustments.ts`, `speedRamp.ts` | Existing frame processing and time mapping. |
| `src/utils/backgroundRemoval.ts`, `BackgroundRemovalPanel.tsx` | Manual video-frame segmentation; important outstanding audio/resource caveats below. |
| `src/utils/generateCaptions.ts`, `enhanceClipVideo.ts`, `src/workers/*` | Manual caption/enhancement processing paths, not automatically AI-executable. |
| `src/hooks/useProjectAutosave.ts`, `useProjectMedia.ts`, `useBgRemovedRestore.ts` | Debounced account project metadata persistence and media/processed-asset restoration. |
| `src/utils/mediaHandleStore.ts`, `restoreProjectMedia.ts`, `bgRemovedStore.ts`, `recentVideosStore.ts` | IndexedDB, source relinking, processed assets and recent rendered outputs. |
| `src/utils/templateSchema.ts`, `templateInterpreter.ts`, `templates.ts`, `motionPresets.ts` | Existing templates and motion presets, including code fallbacks. |
| `src/lib/*`, `db/schema.sql` | Neon access, auth, OAuth, Cloudinary, admin APIs and database structure. |

Projects save metadata, layer/timeline state and source names, not durable blob URLs or
raw File objects. Signed-in autosave is debounced; guest editing is available but is not
account project persistence. Database tables include users, sessions, projects,
project_history, local_file_handles, templates and motion_presets. `src/lib/db.ts` lazily
opens Neon and initializes the schema if `users` is absent, with additive Google-auth
migration checks. This is not a comprehensive versioned migration system; an existing
partially provisioned database still needs deliberate schema review.

### AI request lifecycle

```text
AiDirectorPanel captures current document/composition/selection
  -> dispatchCommand
     -> default: original prompt + bounded current conversation references
     -> optional accepted shortcut: native plan without inference
  -> LocalDirector / server API / selected provider
  -> structured response decoding
  -> native operations, or drawingCompiler -> native operations
  -> textLayout geometry where requested
  -> native dry execution + outcome checks + document conflict protection
  -> applyAiDocument single transaction
  -> existing timeline, compositor, undo/redo and WebCodecs export
```

| File | Responsibility |
| --- | --- |
| `src/components/panels/AiDirectorPanel.tsx` | Prompt/model UI, progress/cancel, opt-in shortcuts, document snapshots, apply/proposal/history and feedback. |
| `src/utils/ai/commandDispatch.ts` | Provider-first boundary. No preliminary mandatory model call; full unknown/compound request goes intact to provider. |
| `src/utils/ai/simpleCommands.ts` | Optional closed shortcut grammar, native plan compilation and narrow observable-property postconditions. Not the editor's intelligence architecture. |
| `src/utils/ai/conversation.ts` | Stable committed references, six-turn in-memory history, bounded provider context, legacy shortcut resolution and limited completeness checks. |
| `src/utils/ai/intentRouting.ts` | Phase 1 capability/field routing and context projection. Advisory by default; explicit selective API mode remains. |
| `src/utils/ai/editorProtocol.ts` | Model instructions, schemas derived from registered capabilities/current IDs, response parsing and request metrics. |
| `src/utils/ai/editorPlan.ts` | `EditorDocument`, field schemas, `EDIT_ACTIONS` registry, native validation/application, scene projection and conflict comparison. |
| `src/utils/ai/textLayout.ts` | Semantic placement/motion → deterministic sizes, wrapping, safe margins and native keyframes using shared text metrics. |
| `src/utils/ai/drawingCompiler.ts` | Compact normalized parts/brushes/hierarchy/shared pivots → existing native layers and sampled keyframes. |
| `src/utils/ai/localDirector.ts` | Browser transport, NDJSON lifecycle, bounded correction/inspection, parsing/validation and development diagnostics. Name retained for compatibility; also supports cloud selections. |
| `src/utils/ai/directorLimits.ts` | 180-second aggregate request deadline, at most two inference calls including inspection/correction, 60-second repair-window policy, abort helper. |
| `app/api/ai/director/route.ts` | Local/development guard, model validation, prompt construction, streamed events and provider cancellation. |
| `src/server/ai/providers.ts` | Server-only catalog, provider selection, generate/abort interface, structured-output strategy, usage and safe error mapping. |

Default provider input retains the original wording and real selection. It sends at most
three recent conversation turns, 300 characters per historical prompt and twelve stable
references per turn. Availability is recomputed from the current scene; stale property
values are not sent. Models are instructed to clarify ambiguity and not replace a missing
referent with an unrelated layer. This instruction is not proof that a model obeys it.

`contextPolicy: "complete"` exposes all applicable registered tools/fields; lexical
routing is telemetry rather than a gate. Explicit `"selective"` preserves the Phase 1 API
optimization. All models use the same validated native executor. General combinations
are ordered native operations; this is not arbitrary code execution or provider-native
tool calling. New layer IDs are assigned by the editor, so put a new layer's initial
properties/motion in its add payload rather than inventing IDs for later operations.

Conflict snapshots exclude playback/playhead/selection but protect actual document/media
and composition changes. Absent optional fields equal `undefined`; meaningful field
changes still block commit. Valid proposals are explicitly distinct from committed success.
Cancellation or timeout must leave the document unchanged and loading cleared.

### Coordinate contracts: do not reinterpret them silently

- Unrotated, fixed-scale video: static `x/y` are absolute Canvas top-left pixels;
  native X/Y keyframe values are **offsets from the base position**, not absolute pixels.
  Key times use timeline seconds. `moveOnTimeline` changes timing, not screen motion.
- Text layout accepts semantic `vertical`/`horizontal` choices, legacy anchors,
  `relativeTo: "canvas"` or an existing media ID, and supported motion. TypeScript
  resolves geometry and preserves explicit native size/position instructions.
- Native drawing compiler: normalized square is 80% of the smaller Canvas dimension,
  centered in the composition. Child offsets/sizes use that square, not parent fractions.
  Parent transforms are baked into native layer tracks; there is no persistent native
  editable group object after compilation. See [drawing protocol](docs/AI_DRAWING_PROTOCOL.md).
- Procedural experiment has a **different** representation: parent-fraction boxes on
  a 640×480 root, nested SVG transforms and normalized motion times. Do not interchange
  its payload with the native drawing compiler.

### Independent graphics experiments

`app/experiments/svg/page.tsx` + `/api/ai/svg-experiment` +
`src/utils/ai/svgExperiment/validate.ts`: direct model SVG/SMIL, strict inert XML parsing,
allowlist reconstruction and sandboxed preview. Raw and normalized outputs are separate.
Safe comments are normalized; xlink normalization is narrowly restricted to redundant
animation references to their immediate parent. Scripts, external resources, event
handlers, DTDs/entities, unsafe processing instructions and foreignObject remain forbidden.
XML validity, safety, animation structure and visual quality are separate concerns.

`app/experiments/procedural/page.tsx` + `/api/ai/procedural` +
`src/utils/ai/procedural/compiler.ts`: compact JSON groups/shapes/curves, relative layout,
mirroring, hierarchy, independent local pivots, bounds and animation validation → sanitized
SVG/SMIL. Reuses brush-path and SVG validator utilities. No subject templates.

Both use the shared provider interface and allow model selection, preview/playback,
cancel and diagnostics. **Neither imports SVG into the native timeline or export pipeline.**

## 5. Installation and startup on another computer

1. Obtain the correct checkout and any separate data from section 2.
2. Install Node/npm. GitHub CI uses Node 20; the last local verified environment was
   Node **24.16.0**, npm **11.13.0**. Provider code uses modern `AbortSignal.any`/timeout
   APIs: use a sufficiently recent runtime. Do not assume an arbitrary old Node 20 patch
   works. `package.json` does not pin an engine version.
3. Install project dependencies and create private local configuration where needed:

```sh
cd /path/to/videoEditor
npm ci
npm run dev
```

Open **http://localhost:3000/editor**, create a composition, continue as guest and import
local media. Account/database configuration is required for sign-in and account project
storage, not for the basic guest editing workflow. Missing backend credentials can produce
errors on account-only calls; do not invent credentials to hide these.

Other routes: `/experiments/svg`, `/experiments/procedural`, `/settings`.

```sh
# Type/build checks
npx tsc --noEmit
npm run build
# Production editor server (AI APIs intentionally disabled here)
npm run start
# Alternate development port, when needed
npm run dev -- -p 3003
```

Development output is `.next-dev`; production output is `.next`. This separation prevents
build/dev chunk conflicts encountered earlier. If a server is already running, inspect it
before starting another. Do not delete build directories as a first response to a fault.

Prefer a recent Chrome/Chromium for the tested File System Access, WebCodecs and worker
paths. Non-Chromium behavior is not covered by the latest regressions. Preserve COOP/COEP
headers in `next.config.mjs` **and** `netlify.toml`; static worker scripts need them too.
Webpack aliases/workarounds for IMG.LY/Transformers ONNX and EBML modules are intentional.
They must not be removed merely to clean up warnings.

## 6. Environment configuration

Use `.env.development.local` for private development settings. It is ignored and loaded
in development, not by a production build. `.env.local` is an alternative, but can apply
in production too. Restart Next after changing environment values. Environment names
below come from the source; no existing values were read into this handover.

| Variable | Purpose / requirement |
| --- | --- |
| `DATABASE_URL` | Neon PostgreSQL connection for account/project/template services. |
| `JWT_SECRET` | Server session signing; provide a strong private value for auth. |
| `ADMIN_PASSWORD` | Existing admin/settings login. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional Google OAuth. Register the active origin's `/api/auth/google/callback`; redirect URI is derived from the request origin in `googleAuth.ts`. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Relevant uploaded asset/processed-media services. |
| `NEXT_PUBLIC_APP_URL` | Existing public deployment configuration; never put a secret in a `NEXT_PUBLIC_*` variable. Google callback no longer relies on this value. |
| `OPENAI_API_KEY`, `OPENAI_MODELS` | Optional server OpenAI credential + comma-separated exact model allowlist. |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODELS` | Optional server Anthropic credential + model allowlist. |
| `GEMINI_API_KEY`, `GEMINI_MODELS` | Optional server Gemini credential + model allowlist. |
| `NETLIFY_AUTH_TOKEN`, `NETLIFY_SITE_ID` | CI/deployment credentials/configuration, not required for local editing. |

Both a cloud credential and a nonempty model allowlist are required for discovery. For
example the configuration names are `OPENAI_API_KEY` and `OPENAI_MODELS`; insert real
values privately, not in source/docs or client code. No cloud credential is required for
Ollama. There is currently no configurable Ollama host env var: the adapter uses fixed
`http://127.0.0.1:11434` on the Next.js server machine.

For a new intended database, provision `db/schema.sql` using the database's SQL editor
or an appropriately configured psql session. Review the target before running schema DDL.
This handover does not run migrations or modify hosted data.

### Deployment notes

`.github/workflows/deploy.yml` builds/deploys main pushes and PRs with Netlify CLI. It
syncs the existing database/auth/Cloudinary/OAuth/application variables listed there from
GitHub Secrets. **It does not currently sync the optional AI provider keys/model lists.**
Configure server credentials deliberately if hosted AI is later authorized, alongside
proper authentication, quotas and deployment policy; removing the development guard alone
is not a production design. No deployment was performed for this handover.

## 7. Local models and cloud adapters

Install/run the standalone Ollama service separately. The npm `ollama` package is a
client; `npm ci` does not install the daemon or model weights.

```sh
ollama serve     # only if the service is not already running
ollama list
# Optional downloads on a new machine; do not repeatedly download existing models:
ollama pull qwen2.5:3b
ollama pull qwen2.5:7b
ollama pull qwen2.5-coder:3b
```

Read-only `ollama list` at handover showed:

| Model | Approximate installed size | Role |
| --- | ---: | --- |
| `qwen2.5:3b` | 1.9 GB | Faster baseline for supervised simple edits on the original CPU. |
| `qwen2.5:7b` | 4.7 GB | Comparison model; slower, not demonstrated generally reliable. |
| `qwen2.5-coder:3b` | 1.9 GB | Default preference for the procedural experiment; better SVG syntax in the small manual sample, poor composition. |
| `gemma3:1b` | 806 MB | Installed alternative; no general reliability claim. |
| `nomic-embed-text:latest` | 274 MB | Embedding model, not a Director generation model; catalog filters completion capability. |

Historical machine: Intel Core i5-7500, four CPU cores, about 23 GiB RAM, CPU-only Ollama
(no GPU offload in measured runs). Historical Ollama version was 0.30.7; that is a report
snapshot, not a minimum-version guarantee. Allow additional RAM for context/runtime.
Coder 3B's earlier 4–6 GB free-RAM recommendation was an estimate, not a benchmarked minimum.
Model speed changes materially with hardware, cold load, prompt caching and output length.

The Director UI currently prefers `qwen2.5:7b` if present, despite earlier 3B speed findings;
choose 3B manually for that comparison. SVG historically prefers general 3B; procedural
prefers Coder 3B. Refresh discovers installed completion models. No silent provider switch.

Cloud choices appear as `openai::model`, `anthropic::model` or `gemini::model`. Adapters
are **mock-verified only**, not live-account certified. Ollama streams tokens; cloud
adapters currently buffer responses and emit content after completion. OpenAI uses JSON
mode plus schema instructions; Anthropic/Gemini use native schemas only for the small
portable subset, otherwise explicit schema instructions (and Gemini JSON mode). Local
validation is always required. No paid requests were made during verification. Cloud
selection sends the prompt/context to that provider and may incur charges.

## 8. Completed phases and current status

These are AI-development phase names, distinct from older unrelated editor/admin phase
numbers in source comments.

| Phase / increment | Implemented | Evidence / unresolved boundary |
| --- | --- | --- |
| Native AI foundations, November 17–20 | Native schema/executor, compact hierarchical drawings/shared pivots, timeline-aware video actions, lifecycle limits and CPU measurement | Controlled rendering/export works; models often produce poor geometry or incorrect coordinates. |
| Responsive layout, November 26–30 | Visible reference bounds, auto text sizing/wrapping/margins, semantic placement/motion, explicit-value preservation; separate vertical/horizontal choices with legacy compatibility | Portrait/landscape/square/cropped matrices, 80 sampled frames and UI/export tests passed; live model chose wrong anchor. |
| Phase 1, December 2 | Registry-derived intent routing/selective context and telemetry | Reduced prompts; some real actions passed, context conflict and incomplete multi-step reports followed. Routing remains advisory by default after Phase 6 revision. |
| Phase 1 focused repair | Optional-field document comparison and changed-field diagnostics | Playback/selection excluded, real edits still protected; exact original user's conflict cause could not be proven. |
| Phase 2 | Bounded conversation, stable references/current-state validation, multi-step outcome checks | Real basic text follow-ups passed; animation and text+mute still failed. Legacy rewriting now limited to optional shortcuts. |
| Phase 3 / 3B | Isolated direct SVG/SMIL, strict safety, numeric/comment/xlink fixes, diagnostics | Controlled safety/playback verified. Live syntax/visual results mixed; no native timeline integration. |
| Phase 4 | Isolated procedural geometry/layout compiler and local-pivot animation | Controlled frames match native geometry; all three owner live examples rejected. Concluded without demonstrated live drawing improvement. |
| Phase 5 | Shared server-only provider interface and three optional cloud adapters | 12 mocked provider tests and builds passed; cloud quality/latency/API-model compatibility unverified. |
| Phase 6 initial | Optional native simple-command compiler, observed-property checks, already-satisfied notices | Controlled tests verify actual enlargement/mute/trim/history/export. Initial automatic-shortcut policy is superseded. |
| Phase 6 revision — CURRENT | Provider-first original wording, complete applicable schema, bounded references, opt-in shortcuts, relaxed shortcut-only assumptions for provider outcomes | 97 AI + 12 provider + 6 procedural tests, TSC, production build and three controlled browser regressions passed. No live model generalization/latency retest. |

## 9. Actual live/manual results — preserve the failures

These are historical measurements or owner observations, **not measurements of the latest
provider-first revision**. Do not mix them with supplied-response browser tests.

| Stage | Actual outcome |
| --- | --- |
| Early native drawing | Failed cat: 795 output tokens, 278 seconds; disconnected/unrecognizable geometry. Native compiler validity did not solve model drawing. |
| Same-schema CPU mute comparison | 3B: 10.39s, 960 input/39 output tokens, correct. 7B: 15.28s, 960/38, correct. Warm cached cases, not a general speed guarantee. |
| Same-schema CPU motion comparison | 3B: 55.71s, 974/141 tokens, valid JSON but wrong edits. 7B: 101.64s, 974/82, wrong X coordinates. |
| Real browser position/motion | 3B static position: 32.12s, correct Canvas + undo/redo. 7B motion: 93.22s, committed but partially off-screen. |
| Responsive title+mute first live 3B | 142.91s, 1,476/193 tokens; layout motion conflicted with raw X keyframe, rejected. |
| Responsive title+mute second live 3B | 164.43s, 1,544/169; committed yellow bold animated text and mute, but center-left instead of top-center. Not a full interpretation pass. |
| Phase 1 owner | Mute passed >60s; text+mute >80s conflict error; motion passed; trim passed quickly. Later text+mute 101s added text but omitted mute. Raw final payload not available to attribute omission exactly. |
| Recovered slow mute telemetry | 7B CPU about 66s: load 9.3s, prompt 37s/611 tokens, generation 19.35s/71 tokens; one call, not a retry loop. |
| Phase 2 owner | Add yellow Welcome, bigger, pink, bottom passed. Animation follow-up rejected; correction skipped. Text+mute rejected for missing mute and applied nothing. |
| Direct SVG general 3B | Flower timeout180s; face34.05s/270 tokens passed validation but visually wrong; kite39.63s/278 malformed undeclared xlink, repeated output. |
| Direct SVG general 7B | Face108.57s/272 rejected numeric complexity; kite60.03s/196 and cat172.10s/558 rejected comments. Cat composition and animation target also wrong. |
| Phase 3B general 3B | Static36.25s poor quality; animated cat rejected93.12s. |
| Phase 3B general 7B | Static rejected124.43s; animated cat timed out180s. |
| Phase 3B Coder3B | Static27.16s passed; animated cat54.15s passed with independent path rotation, but poor composition. Token counts not supplied. |
| Phase 4 Coder3B | Rocket46.77s, animated cat43.55s, assembly41.95s all rejected: invalid group properties, missing parents, self/circular mirror dependencies. |
| Phase 5 owner | Text creation passed; bigger reported success without changing visible font size; mute passed about74s. Exact false-success payload unavailable. Width-only update reproduced the application gap deterministically. |
| Phase 6 latest | No new live inference. Real-provider unfamiliar-language correctness and performance remain unverified. |

CPU prompt evaluation/generation dominated measured latency; TypeScript preparation,
validation and execution took milliseconds. Approximately 2.9 output tokens/s was observed
for 7B in earlier runs, with substantial variation. Larger context may increase delay.
Do not label an accepted structured response as an artistic or semantic success.

## 10. Verified capabilities, known bugs and limitations

### Supported through native AI plans, within existing limits

- Add/edit/delete native text, shapes, brushes and blur layers; update supported existing
  video/image/audio properties with current stable IDs.
- Text content/color/bold/italic/underline and registered styling, layout/wrapping and
  supported animation; actual enlargement is driven by `fontSize`, not just box width.
- Video mute/unmute with linked audio, normal-speed/no-effect source trim and splitting,
  explicit timeline movement, native Canvas transforms/keyframes and supported transitions.
- Registered video/image chroma key and color adjustment properties. “Filters” means
  registered parameters, not an arbitrary filter-name API.
- Multi-step validated atomic plans, proposals, conflicts, cancellation, undo/redo and
  Canvas/export compatibility. Coverage is not exhaustive for every property/preset.

Controlled imported-video tests verified preview pixels, chroma/trim/mute/motion,
unchanged relevant timeline state, undo/redo and decoded WebCodecs frames/audio absence.
Image chroma shares rendering code but was not separately imported-image end-to-end
verified in that increment. Splitting has unit coverage; not every recent browser run
retests it. Default pipeline and optional-shortcut paths both have controlled coverage.

### Partially supported / unavailable / still risky

- **Model intelligence:** real models still omit steps, confuse geometry/timing or choose
  wrong anchors. Latest unrestricted context is not a guarantee of correct interpretation.
- **Completeness checks:** limited lexical/property checks detect certain text/mute/size
  failures, not arbitrary semantic omissions. They can miss unfamiliar requests and are
  not a general intent judge. Avoid extending them with test-specific sentence patches.
- **Conversation:** session-only, bounded, based on stable IDs/current scene; no persistent
  cross-device chat. Ambiguous/missing references depend on proper clarification by model.
- **Automatic subject background removal:** manual pipeline processes real video frames
  with IMG.LY into transparent WebM on the same clip ID, but is **not an AI action**.
  Known unresolved source-level audio risk: output has only video, source replacement can
  cause linked export audio to read the processed silent source. Actual transparent-video
  processing/audio preservation/cancel/resource-lifetime verification is still required.
- **Chroma key is not subject segmentation.** Do not claim green-screen removal means AI
  automatic person/object background removal is implemented.
- **Manual-only AI gaps:** stacked clip effects, speed/ramp retiming, captions, enhancement,
  media generation and some higher-level operations. Confirm registry support before claims.
- **Cuts:** only normal-speed clips without clip effects; trimming does not automatically
  shorten composition duration; IDs for a newly split half cannot be invented by the model.
- **Layout:** safe placement computed at edit time for supported static media references;
  later manual reference edits do not relayout titles. Arbitrary rotation/scale animation
  is not covered by the safe text-motion box solver. Explicit model values can still be wrong.
- **Drawing:** compilation handles geometry, not recognizability. Shared pivots bake into
  independent layers; no persistent native group selection/pivot editing. Controlled geometry
  success does not establish Qwen drawing quality.
- **SVG/procedural:** intentionally restricted subsets, conservative sampled bounds, no
  native timeline/export/project integration. No claim of continuous-time mathematical
  bounds proof. Raw model output never bypasses sanitization.
- **Cloud:** adapters mock-tested, buffered rather than token-streamed, no real account/model
  certification; model-specific API compatibility must be verified when used.
- **Deployment:** AI local-development-only. Authentication/quota/hosted policy not implemented.
- **Export/browser portability:** primary WebCodecs path verified in Chrome. FFmpeg fallback
  and all browser/codec combinations are not equivalently covered; source shows fewer native
  layer arguments passed to fallback, so do not assume complete feature parity there.
- **Build warnings:** pre-existing ONNX dynamic dependency and stale Browserslist warnings;
  latest build passed. Do not replace functioning dependency workarounds without investigation.

## 11. Verification and reproducibility

Latest completed revision: **97 AI unit tests + 12 provider tests + 6 procedural tests =
115 Node tests**, TypeScript, production build and Git whitespace checks passed.

```sh
npm run test:ai
node --test tests/ai-providers.test.mjs tests/ai-procedural.test.mjs
npx tsc --noEmit
npm run build
git diff --check
```

Node tests include mocked providers, exact current field effects, context/reference
handling, ambiguity/deletion/undo/redo, full capability availability, unknown wording,
atomic mixed operations, validation, conflict/cancellation and compiler geometry. Tests
load TS modules themselves; no Jest/Vitest dependency is required.

### Browser tests

Latest controlled browser checks:

- `tests/ai-provider-led.browser.mjs`: original unfamiliar wording + bounded references
  reach transport; visible text enlargement, multi-step styling/mute and undo/redo.
- `tests/ai-simple.browser.mjs`: explicitly enabled shortcuts; pixel checks, already-set
  notices, trim/mute, proposal conflicts, cancellation and decoded export. Twelve shortcut
  requests made zero provider POSTs. That is not the default provider-path performance.
- `tests/ai-layout-ui.browser.mjs`: responsive moving title in portrait media inside landscape
  composition, mute, actual timeline/current state, undo/redo and decoded WebCodecs export.
- Existing `tests/ai-svg.browser.mjs`: 37 unsafe/malformed rejection cases and actual SMIL
  playback. `tests/ai-procedural.browser.mjs`: controlled native/SVG comparisons and pivots.

**These tests supply model responses; they do not verify live natural-language interpretation.**
Do not set `REAL_AI=1` unless intentionally running an expensive live test. Scripts named
`ai-live.mjs`, `ai-real-video.browser.mjs` and `ai-inference-bench.mjs` can perform real
inference; they are not the routine regression suite.

Playwright is not a package dependency. On a new machine it can be installed separately
in a temporary tooling prefix without altering the application manifest/lockfile:

```sh
npm install --prefix /tmp/clipflow-test-tools playwright
export PLAYWRIGHT_MODULE=/tmp/clipflow-test-tools/node_modules/playwright/index.mjs
export BASE_URL=http://localhost:3000
node tests/ai-provider-led.browser.mjs
node tests/ai-simple.browser.mjs
node tests/ai-layout-ui.browser.mjs
node tests/ai-svg.browser.mjs
node tests/ai-procedural.browser.mjs
```

Most harnesses currently hardcode Linux `/bin/google-chrome` and pass `--no-sandbox`;
use them only in a trusted test environment. They need Google Chrome installed there,
plus system `ffmpeg` and `ffprobe` for export assertions. On another OS adapt the harness
browser path; setting `CHROME_PATH` only helps scripts that actually read that variable.
`ARTIFACT_DIR` is supported by many scripts. Other older harnesses default to port3003;
set `BASE_URL` explicitly. This test portability work is separate from production code.

The latest three UI scripts expect `/tmp/ai-layout-portrait.mp4`. The original fixture is
H.264/AAC, **640×1138, 30fps, 4seconds**, a plain green video with tone. Prefer copying it.
An equivalent controlled fixture can be generated (do not overwrite an unrelated file):

```sh
ffmpeg -n -v error -f lavfi -i 'color=c=0x009944:s=640x1138:r=30:d=4' \
  -f lavfi -i 'sine=frequency=440:duration=4' \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest /tmp/ai-layout-portrait.mp4
```

The equivalent-generation command was documented, not rerun in this handover. Other media
fixtures have their own dimensions/assertions; see the video-editor verification report
for its exact green-screen fixture command. Browser-derived golden pixel differences
should be investigated, not fixed by weakening assertions automatically.

### Evidence / diagnostics

- Latest local artifacts: `docs/ai-audit/artifacts/phase6-provider-led/`, including
  `results.json`, `context-sizes.json`, rendered PNGs, `layout/`, `shortcuts/` and exports.
- Latest logs: `/tmp/phase6r-unit.log`, `phase6r-types.log`, `phase6r-extra.log`,
  `phase6r-browser.log`, `phase6r-layout.log`, `phase6r-shortcuts.log`, `phase6r-build.log`.
- Development console logs retain raw responses and stage errors for troubleshooting.
  Review before sharing prompts or document content.
- `sessionStorage['clipflow.ai.metrics']` stores up to100 bounded development metadata
  events, including routing/dispatch, provider/model, prompt/schema sizes, timings and
  outcomes; it is not a durable cross-machine log. It intentionally excludes prompt/media
  values in those metadata events. Save relevant diagnostics when a manual failure occurs.
- Cloud missing phase timing is not zero; buffered first-content time is not true token
  latency. Character counts are not token counts.

The handover preparation itself did not rerun the completed suites, benchmarks or inference.
It inspected source/reports/Git and performed read-only model discovery only.

## 12. Remaining work and recommended next priorities

No half-finished Phase 6 implementation/build remains. The next work should be selected
with the owner; these are priorities, not authorization to launch expensive experiments.

1. Transfer the current source/docs and needed ignored evidence/media; privately configure
   environment and Ollama; establish a clean baseline on the new machine.
2. Manually evaluate provider-first interpretation with held-out natural wording and
   multi-step requests, shortcuts unchecked. Capture original input, current IDs/schema,
   raw output, metrics and visible result. Stop after informative failures, not repeated
   multi-minute retries of the same deterministic drawing.
3. Address general application defects when evidenced. Keep the AI/native execution
   boundary; do not grow a phrase catalog to mask model errors. A general semantic plan
   completeness design remains open; the current narrow guards are not that solution.
4. If the owner chooses cloud evaluation, configure one allowed model privately and test
   a bounded simple request before assuming SDK/API/schema compatibility. No paid account
   or calls are required for the local editor. Do not silently switch provider.
5. If background removal becomes the next feature, first preserve original audio and verify
   actual transparent frames, history-safe resource lifetime, cancellation, preview and
   export; only then connect a validated AI action.
6. If deployment is requested, separately design authenticated/quota-controlled AI access
   and a realistic local-vs-hosted model topology. Do not simply remove local-only guards.
7. Improve test portability/fixture provisioning when moving platforms. Preserve all current
   deterministic renderer tests and separate interpretation accuracy from execution accuracy.

Do not reopen small-model artistic tuning or integrate SVG into the timeline by default.
Phase 4 concluded with failed live results, not an outstanding promise to fix those drawings.

Suggested manual checks after setup, with a video imported/selected and shortcuts off:

- “Put an amber heading reading Arrival near the upper edge of this recording and silence
  its recorded audio.” Verify both actions and reference bounds.
- “Give that lettering more presence, keeping its wording and location.” Verify glyph
  size, not just box width or a success summary.
- “Let the heading drift across the picture while fading in; keep the clip at the same
  place on the timeline.” Verify offset keyframes, visible playback, timing and undo/redo.

These are evaluation examples, not instructions to implement special handlers.

## 13. Documentation and verification report index

Read the latest conclusions/appended sections: several reports retain historical
“unverified” or “next” text before their final results. The current provider-first report
supersedes the initial Phase 6 default and Phase 1/2 routing/rewrite defaults.

| Document | What it records |
| --- | --- |
| [PROGRESS.md](PROGRESS.md) | Long chronological/reverse-appended development history; newest entries first. Not a substitute for inspecting current code. |
| [AI_DIRECTOR.md](docs/AI_DIRECTOR.md) | Earlier editor protocol/capability documentation; reconcile with current registry and newest reports. |
| [AI_DRAWING_PROTOCOL.md](docs/AI_DRAWING_PROTOCOL.md) | Native compact drawing coordinate contract, compilation, pivots and limits. |
| [2026-11-17 audit](docs/ai-audit/2026-11-17.md) | Original native drawing/capability audit and CPU/model evidence. |
| [2026-11-18 compiler verification](docs/ai-audit/2026-11-18.md) | Compact native parts, transforms, decoder, controlled renders and live drawing failures. |
| [2026-11-19 video editor](docs/ai-audit/2026-11-19-video-editor.md) | Manual-vs-AI capability gap, real-video controlled preview/history/export, background-removal audio issue. |
| [2026-11-19 motion/lifecycle](docs/ai-audit/2026-11-19-motion-lifecycle.md) | Canvas-vs-timeline distinction, cancellation/timeouts/progress and motion checks. |
| [2026-11-20 inference](docs/ai-audit/2026-11-20-inference.md) | CPU timings, same-schema3B/7B comparison, coordinate failures and successful real3B static position. |
| [2026-11-26 layout](docs/ai-audit/2026-11-26-layout.md) | Responsive bounds/layout, real Qwen failure/partial success, November30 axis-schema increment and controlled export. |
| [2026-12-02 routing](docs/ai-audit/2026-12-02-routing.md) | Phase1 selective routing/context and prompt-size comparison; now opt-in legacy behavior. |
| [2026-12-02 conflicts](docs/ai-audit/2026-12-02-conflicts.md) | Document equality/telemetry, slow mute evidence and unproven original conflict attribution. |
| [2026-12-02 conversation](docs/ai-audit/2026-12-02-conversation.md) | Phase2 references/history/partial-plan checks, controlled tests and owner live outcomes. |
| [SVG experiment](docs/ai-audit/svg-experiment.md) | Phase3/3B direct SVG, safety/normalization, all manual benchmarks and limitations. |
| [Phase4 procedural](docs/ai-audit/phase4-procedural.md) | Independent compiler, controlled render comparison and appended failed live results. |
| [Phase5 providers](docs/ai-audit/phase5-providers.md) | Server-only adapters/configuration, mocked tests, production-build results, owner false-success observation. |
| [Phase6 initial hybrid](docs/ai-audit/phase6-hybrid.md) | Initial shortcuts, reproduced width-only enlargement, actual pixel/history/export verification; default dispatch superseded. |
| [Phase6 provider-led — current](docs/ai-audit/phase6-provider-led.md) | Architectural correction, unchanged wording/full applicable capabilities, opt-in shortcuts, controlled held-out tests and remaining limits. |

## 14. Suggested first instruction to the next coding assistant

> Work only in this VideoEditor checkout. Read HANDOVER.md, the newest PROGRESS.md
> entries and docs/ai-audit/phase6-provider-led.md; inspect Git status before editing.
> Preserve the current provider-first architecture and all native editor functionality.
> Confirm the requested next increment with the current owner context. Do not restart
> completed audits, add prompt-specific rules, weaken validation, expose credentials or
> run repeated expensive inference. Distinguish mocked execution tests from live model
> interpretation. Save concise progress and evidence after each completed increment.

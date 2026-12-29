# AI Animate: animations made inside the editor (2026-12-29)

Branch `feat/ai-animate`, built on `feat/graphics-agent-loop`. The panel "AI Animate" is in the left tool bar of
`/editor`, in development only. It uses the graphics loop, routes, sandbox and timeline layer that already existed.

## What it does

| Part | Behaviour |
| --- | --- |
| Prompt | Free text, duration 3, 6, 9 or 12 s, background "Scene" or "None", mode Fast or Best |
| Fast | One drawing and one check. No fixes |
| Best | Three different drawings, ranking, at most three fixes. A fix is kept only if it is clearly better twice |
| While it works | Plain steps, the current picture, the time, Cancel. The user can edit and open other panels meanwhile |
| Result | The best drawing is selected. "Add to timeline" puts it at the playhead, as one undo step |
| Change it | Edits the code of the graphic on the timeline. The old version stays until the new one is accepted |
| Background: None | Only the subject on a transparent canvas, to lie over a video. If the AI paints a backdrop anyway, it is sent back once; if it does so again, the drawing is kept and the panel says so |
| Errors | Busy, daily limit, no key and broken code each get a clear sentence. The next free model is used automatically and named. Finished drawings are kept, also after a reload of the tab |

Writers, in this order: `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-helium`. Reviewers:
`gemini-3.5-flash-lite`, then `particle-ai/particle-1:free`. All free, through the allowlist.

## Live runs

Made through the panel with `tools/live.mjs`. Scores are Claude Code's opinion from looking at the frames.

| Run | Writer | Result | Score |
| --- | --- | --- | --- |
| Fast, no background: "a butterfly flapping its wings" | gemini-4-hydrogen, 336 s | A monarch butterfly, really transparent. Blind answer: butterfly (100%) | 9 |
| Change it: "make the wings blue" | gemini-4-hydrogen, first try failed after 301 s, second 254 s | Only the wing colours changed. Shape and movement are the same. Accepted on the timeline | 9 |
| Best: "a cat running across the video", drawing 1 | gemini-4-hydrogen, 215 s | Orange tabby with one smooth tail. Blind answer: orange tabby cat running (100%) | 8 |
| Best, drawing 2, **chosen by the reviewer** | gemini-3.8-flash, 155 s | Dark cat on a fence, mostly outlines, paws and tail go through the fence | 5 |

![Butterfly, then the same drawing after "make the wings blue"](live/fast-1-frames.jpg)
![Changed](live/change-2-frames.jpg)
![Best run, drawing 1](live/best-3-frames.jpg)
![Best run, drawing 2, the one the reviewer chose](live/best-4-frames.jpg)

- **The reviewer chose the weaker cat.** The user can pick the other one with one click. Its ranking cannot be trusted
  blindly.
- **The Best run is incomplete:** the test's limit of 6 writer calls stopped it before a third drawing and before any
  fix. Accepting a fix has still not been seen live.
- The advice for tapered shapes seems to help: this cat's tail is one shape, the earlier one had kinks. That is one
  example, not a proof.
- The change to the next writer worked live when `gemini-4-hydrogen` reached its 20 calls of the day.
- Calls: 6 of 6 writer (one failed, one refused by our own quota ledger before it reached Google) and 6 of 15
  reviewer. Cost $0. All calls: [live/log.json](live/log.json).

## Specks in exported videos

**Cause:** the drawn frame is clean; the frame decoded from the MP4 has the specks. Chrome's software H.264 encoder keeps
copying blocks that it takes for unchanged, so leftovers of a moving edge stay until the next keyframe, which came
every 2 s.

![Source, old and new settings; the right half shows the error, made brighter](specks-cause.jpg)

90 frames of the cat at 1280x720. "Specks" are pixels per frame that are clearly wrong where the picture is flat:

| Setting | Specks | kbit/s |
| --- | --- | --- |
| Before (baseline, 5.5 Mbit/s allowed, keyframe every 2 s) | 51 | 2604 |
| Twice the bitrate | 52 | 2607 |
| 30 Mbit/s | 53 | 2610 |
| Realtime mode / constant bitrate | 56 / 52 | 2605 / 2603 |
| Main / High profile | 60 / 56 | 2611 / 2605 |
| Keyframe every 10 frames | 35 | 2583 |
| Two temporal layers (`L1T2`) | 31 | 2746 |
| Every frame a keyframe (the lowest H.264 reached) | 28 | 3666 |
| VP9 | 26 | 2782 |

More bitrate does not help, because the encoder does not know that anything is wrong. Hardware encoding and HEVC are
not available on the test computer, so they are untested.

**Fix:** projects with drawings, shapes or brush strokes, or without footage, use two temporal layers where the
encoder has them, and a keyframe every 1/3 s (every 1/2 s when footage lies under the drawing). Projects with footage
only are exported exactly as before, because fast footage at the bitrate limit gets slightly worse this way (mean error
8.48 to 9.26).

Result in the real editor, six frames of a swinging shape, two runs each:

| | Specks in 6 frames | File | Export time |
| --- | --- | --- | --- |
| Before | 87 and 103 | 986 to 991 KB | 2.9 to 3.3 s |
| Now | 30 and 31 | 1009 to 1011 KB | 3.1 s |

![Above: before. Below: now](specks-before-after.jpg)

**The specks are fewer and smaller (about 70% less), not gone.** Single dark pixels remain. The test section `specks`
fails above 50. `OLD_ENCODER=1` runs it with the old settings.

## Tests

```sh
node --test tests/*.test.mjs                 # no network
PLAYWRIGHT_MODULE=... BASE_URL=http://localhost:3000 ONLY=flow node tests/ai-animate.browser.mjs
```
The browser test uses the real editor and sandbox with fake replies and a fake account. Sections: `flow` (work,
keep editing, add, undo, move, trim, resize, reorder, delete, save, export, reopen), `change`, `errors` (with cancel
and reload), `mobile` (390x844), `transparent`, `video` (over an imported video, in preview and export) and `specks`.

## Limits

- Development only: the routes answer on localhost and the panel is hidden in production.
- Google often answers "high demand". The panel then waits 15 s once and takes the next model.
- Duration sets how long the layer is. The drawing itself repeats every 3 s.
- The FFmpeg fallback export was not changed or tested for specks.
- An older bug, also on `main`: after importing a video the paused preview stays black until the playhead moves.

## Files

`screens/`: the panel with fake replies. `live/`: the live runs. `tools/live.mjs` makes real model calls;
`tools/encoders.mjs` is the encoder comparison.

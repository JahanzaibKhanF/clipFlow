# AI Animate: animations made inside the editor (2026-12-29)

Branch `feat/ai-animate`, built on `feat/graphics-agent-loop`. The panel "AI Animate" is in the left tool bar of
`/editor`, in development only. It uses the graphics loop, routes, sandbox and timeline layer that already existed.

## What it does

| Part | Behaviour |
| --- | --- |
| Prompt | Free text, duration 3, 6, 9 or 12 s, background "Scene" or "None", mode Fast or Best |
| Fast | One drawing and one check. No fixes |
| Best | Three different drawings at the same time, all playing side by side. The AI only marks a suggestion; the user chooses. It then tries at most three fixes of its suggestion |
| While it works | What the AI is doing (waiting, thinking, writing, lines written), an estimate, a rough live preview of the unfinished code, Cancel. The user can edit and open other panels meanwhile |
| Result | "Add to timeline" puts it at the playhead, as one undo step |
| Change it | Edits the code of the graphic on the timeline. The old version stays until the new one is accepted |
| Background: None | Only the subject on a transparent canvas, to lie over a video. If the AI paints a backdrop anyway, it is sent back once; if it does so again, the drawing is kept and the panel says so |
| Errors | Busy, daily limit, no key and broken code each get a clear sentence. A free backup is used automatically, without model names; those are under "Details", with the times |
| Your drawings | The last 20 stay in this browser (IndexedDB), for guests too, with preview, prompt, "Add to timeline", delete and undo |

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

## Waiting time (second round, 2026-12-29)

**Where the time goes.** Until now only totals were recorded: 100 to 387 s for similar amounts of code. Each writer call
now reports queue, time until it began, thinking and writing (`diagnostics`, and "Details" in the panel).

| Call | Queue | Until it began | Thinking | Writing | Result |
| --- | --- | --- | --- | --- | --- |
| 3.8-flash, medium | 0 s | 3 s | | | "High demand" |
| 3.8-flash, low | 0 s | 7 s | | | "High demand" |
| 3.8-flash, low, in the panel | 0 s | 4 s | | | "High demand" |
| 3.6-flash, low, in the panel | 0 s | over 30 s | | | Given up (first version of this change) |
| 3.8-flash, low, in the panel | 0 s | over 31 s | | | Silent, a backup was asked as well |
| 3.6-flash, low, in the panel | 0 s | 25 s | not reported separately | 19 s | 338 lines, drawing ready |

Writing is short; waiting for a busy model is long. The check takes about 5 to 12 s, but the drawing is already
shown and can be used before it.

**What changed.** When a model has not begun after 30 s (60 s with normal thinking), the next free
model is asked as well and the first finished drawing wins; the silent one is not dropped, because it may still
deliver. A model that was busy is asked last for 5 minutes. Best makes its three drawings at the same time; the server
still keeps the free per-minute limits.

**Quality before speed.** After the run below the rule became: the main AI always keeps normal thinking (`medium`). Only
backups think less (`low`), and only in Fast and "Change". So Fast is not faster than before when the main AI
answers; what is gained there is the live progress, and a backup when it stays silent. Tested with fake replies only.

**Before and after, "a cat running across the video":**

| | Time until the drawing | Score |
| --- | --- | --- |
| Before: gemini-4-hydrogen, medium | 215 s | 8 |
| Before: gemini-3.8-flash, medium | 155 s | 5 |
| Before: owner's own test, another subject, gemini-3.8-flash | 6 to 7 min | "excellent" |
| Now: main model used up, 3.8-flash silent, drawn by gemini-3.6-flash, low | 79 s | about 5 |

![While waiting](screens/waiting-live.jpg)
![Best: all drawings side by side (test drawings)](screens/waiting-compare.jpg)
![Now: 79 s](speed/fast-cat-2-frames.jpg)
![The rough preview while the code is still being written](speed/fast-cat-2-rough-2.jpg)

- **Faster: yes, in this one run. Same quality: not proven.** The new cat is small, dark and simple. It came from the
  second backup and with less thinking, so one run cannot tell which of the two is the reason. The main model had no
  calls left today and must be compared with `low` thinking before it may use it (next test in `PROGRESS.md`).
- Best in parallel was tested with fake replies only.
- 6 of 6 writer calls (4 gave nothing) and 1 of 10 reviewer calls. Cost $0. Recordings: `speed/`.
- Asking a backup next to a silent model can use one more free call per drawing.
- The rough preview needs code that paints early. 5 of 8 older drawings did, from the first 5 to 10% on. The writer is now
  asked for that order; in the live run the preview appeared about 6 s after writing began.

**The black preview after an import is fixed.** `CanvasEngine` redrew a video that had just become ready only in the state
"paused", but a new engine is "idle" until the first play. It now redraws whenever it is not playing.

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
The browser test uses the real editor and sandbox with fake replies and a fake account. Sections: `live` (a saved drawing replayed as a stream), `flow` (work,
keep editing, add, undo, move, trim, resize, reorder, delete, save, export, reopen), `change`, `errors` (with cancel
and reload), `mobile` (390x844), `transparent`, `video` (over an imported video, in preview and export) and `specks`.

## Limits

- Development only: the routes answer on localhost and the panel is hidden in production.
- Google often answers "high demand". The next free model is then asked at once.
- Duration sets how long the layer is. The drawing itself repeats every 3 s.
- The FFmpeg fallback export was not changed or tested for specks.
- Drawings are kept per browser, not per account: another computer or cleared site data has none.

## Files

`screens/`: the panel with fake replies. `live/`: the live runs. `speed/`: the second round. `tools/live.mjs`, `panel.mjs` and `stream.mjs` make real model calls;
`tools/encoders.mjs` is the encoder comparison.

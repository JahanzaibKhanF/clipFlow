# Gemini free tier in the graphics loop (2026-12-29)

**Result: the drawings are clearly better than before. The fixing step has not improved a drawing yet.**
A cat and a fish were drawn live, put on the timeline and exported. Both finals are first drawings: no fix was
accepted. Cost: $0.

![Cat: old, first drawings, final](cat-first-to-final.jpg)
![Fish: old, first drawings, final, one rejected fix](fish-first-to-final.jpg)

Moving result: [timeline/cat.mp4](timeline/cat.mp4) (5 s, 1280x720, exported by the editor).

## Results

Scores (1 to 10) were given by Claude Code after looking at the frames: an opinion, not a measurement. "Blind" is what the reviewer saw without
being told the request.

| Request | Drawing | Writer | Blind answer | Score | Rank |
| --- | --- | --- | --- | --- | --- |
| a cat running across the video | before | nemotron-3.5-super-vl | | 5 | |
| | first 1, **final** | gemini-4-hydrogen | orange tabby cat running (100%) | 8 | 1 |
| | first 2 | gemini-4-hydrogen | black cat (100%) | 8 | 2 |
| | first 3 | gemini-3.8-flash | striped animal resembling a cat or thylacine (95%) | 6 | 3 |
| a cartoon of a fish | before | nemotron-3.5-super-vl | | 7 | |
| | first 1 | gemini-4-hydrogen | orange cartoon fish (100%) | 8 | 3 |
| | first 2 | gemini-4-hydrogen | cartoon anglerfish (100%) | 8.5 | 2 |
| | first 3, **final** | gemini-4-hydrogen | orange clownfish with white stripes (100%) | 8 | 1 |

Visible faults: the final cat's tail is made of joined pieces and shows kinks. The third cat's tail comes off
the body in 3 of 8 frames. In the final fish, the fine lines in the tail reach past its edge in some frames.

## Fixes

| Drawing | Asked for | Result |
| --- | --- | --- |
| Cat, fix 1 | Paws touch the ground, shadow follows the jump | Not written: the writer's reply broke off twice, then the run's limit of 10 writer calls was reached |
| Fish, fix 1 | Bubbles should rise | Rejected, correctly: the new bubbles vanish part of the time |
| Fish, fix 2 | Side fin should paddle more | Rejected: the reviewer saw no difference |
| Fish, fix 3 | Body should bob, top fin should flex | Rejected: the change is hardly visible |

- Rejecting works: three weak changes were kept out of the final drawing. **Accepting a good fix has only been
  shown with fake replies in the tests, not live.**
- The reviewer is the weak part. It said the bubbles, the body and the fins of the fish do not move at all. The
  frames show that they do. It judges what a subject is well, and small movements badly.

## The two writers

| | gemini-4-hydrogen | gemini-3.8-flash |
| --- | --- | --- |
| Calls that gave a drawing | 8 of 16 | 1 of 8 |
| Time for one drawing | 98 to 387 s | 313 s |

[cats-both-writers.jpg](cats-both-writers.jpg) shows a cat from each. This is not an exact comparison: the cat
of 3.8-flash came from the loop's "third version" instruction. Most failures were Google's own
"high demand" answers (HTTP 503), replies that broke off, and the first attempts without streaming, which
could not work because Node gives up on a reply that has not started after 300 s
([attempt-1-no-streaming](attempt-1-no-streaming)).

## Timeline and export

Both finals passed in the real editor: preview and playback move, trim, undo, redo, H.264 export at 1280x720 with
150 frames in 4.97 s. Each checked export frame matches its own preview frame better than its neighbours
(mean difference about 1 of 255). Reports: [cat](timeline/cat-report.json), [fish](timeline/fish-report.json).

Known fault in `cat.mp4`: small dark specks stay behind the moving tail, for example at 1.5 s. The drawn frames are
clean; the video encoder leaves them. Reduced on `feat/ai-animate`.

## Calls and limits

- Writer 24 of 40 allowed (16 hydrogen, 8 for 3.8-flash), reviewer 19 of 80 (`gemini-3.5-flash-lite`), OpenRouter
  0 of 5. Failed calls are included. No daily limit was reached.
- Free limits: writers 20 a day and 5 a minute each, reviewer 500 a day and 15 a minute.
- The reviewer first had to read shapes and order in a test picture
  ([result](shapes-test-gemini-3.5-flash-lite.json)).

## Not tested

Bird and car (left out on purpose), `gemini-3.6-flash` and `gemini-helium` live, the OpenRouter reviewer in this
loop, and whether the scores hold over many runs: each request was run once.

## Files

`cat/` and `fish/`: code, 8 frames and one large frame for each drawing, `log.json` (each call) and `result.json`.
`tools/`: the scripts. `loop.mjs` and `race.mjs` make real model calls.

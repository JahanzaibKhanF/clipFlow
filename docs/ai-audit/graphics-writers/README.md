# Which free writer draws best? (2026-12-29)

24 OpenRouter calls (the limit), 0 NVIDIA calls (no `NVIDIA_API_KEY`), cost 0.

**Verdict: our own settings were the main problem.** The same model, nemotron, went from an orange bean to
a recognisable running animal and a good fish. The comparison between writers was NOT answered: no other
free model returned a drawing. One request each, so luck is part of this.

## What was limiting the writer
- Reasoning off, forced JSON, a prompt asking for "compact" output and "simple shapes", 12,000 tokens, 180 s.
- Our own helpers were broken: `roundedLimb` drew its round ends inwards, `smoothPath` left a hard corner in
  closed shapes and stopped short of the last point in open ones.
- Unlimited reasoning is also bad: three of three models thought for 5 minutes and wrote nothing
  (`attempt-1-unlimited-reasoning/`). It is now on, with a budget of 4,000 tokens. Flint ignores the budget.

These were all changed together, so their separate effects are not known.

## Writers: "a cat running across the video" (`all-writers.png`, `writers/`)
| Writer | Calls | Result |
| --- | --- | --- |
| `nvidia/nemotron-3.5-super-vl:free` | 2 | 5 min timeout; then 125 s, 7,459 characters, ran first time |
| `recursive/flint-v1.1:free` | 2 | 5 min timeout twice; the second had 37,311 characters of reasoning and no answer |
| `particle-ai/particle-1:free` | 2 | 5 min timeout, then 429 |
| `z-ai/glm-5.3:free` | 3 | 429 three times |
| `prime-intellect/intellect-4:free` | 3 | 429 three times |
| `google/gemma-4-31b-it:free` | 1 | 429 |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 1 | 404 at NVIDIA |

A 429 says nothing about how well a model draws. `writers/*.json` holds each writer's last result.
Blind check of nemotron's drawing: "a simplified tan cartoon quadruped, like a small dog puppy or
meerkat/rodent", 75% sure, "running/leaping motion".

## Loop with nemotron (`loop-nemotron/all-rounds.png`)
Only two rounds, and only round 1 was reviewed: the reviewer was rate-limited on 6 of its 8 calls.
From looking: round 2 fixed the floating (paws reach the floor), but the legs became stiff sticks with gaps
at the joints and the run became a walk. Not better overall. Part of the cause is the review itself: it said
round 1 had "no stride", which is wrong. Round 1 was kept because nothing compared them.

## Fish (`fish/fish-frames.jpg`)
"a cartoon of a fish", one try, 128 s, 6,328 characters. Clearly a fish, shaded, with a swinging tail. One
fault: the pale cheek piece swings loose from the head. No blind check (no calls left).

# One real write, render, look, fix loop (2026-12-29)

Request: "a cat running across the video". 18 live calls (the limit): 5 for the vision test, 11 in the
loop, 2 afterwards for the missing round 2 blind check. All models `:free`, cost 0.

**Verdict: the loop works, the drawings do not.** The reviewer sees real faults and describes them
correctly. The writer does not turn that into a good drawing. No round is a recognisable cat.

## Vision test (`vision-test/`)
The five `:free` models on OpenRouter that accepted images that day, one call each:

| Model | Result |
| --- | --- |
| `particle-ai/particle-1:free` | PASS: count and all 6 shapes, colours and positions, 4.7 s |
| `nvidia/nemotron-3.5-super-vl:free` | FAIL: 503, NVIDIA content safety screening unavailable |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | FAIL: no answer in 100 s |
| `google/gemma-4-26b-a4b-it:free` | FAIL: 429, temporarily rate-limited upstream |
| `google/gemma-4-31b-it:free` | FAIL: 429, temporarily rate-limited upstream |

The two 429s say nothing about whether those models can see.

## The loop (`run/`)
Writer `nvidia/nemotron-3.5-super-vl:free`, reviewer `particle-ai/particle-1:free`.
`all-rounds.png` is the side-by-side image. Each round has `-frames.jpg`, `-code.js`, `-review.json`.

| Round | Blind check (not told the request) | Looking at the frames |
| --- | --- | --- |
| 1 | Tiny orange bean, "insect-like" | A bean with an antenna |
| 2 | "Boxy animal-like figure", detached tail, no legs, animal unclear | Has a head, a tail and a long body. Closest to an animal |
| 3 | Orange oval with black squares, "hard to identify" | A blob or fish. Worse than round 2 |

The reviewer compared the rounds in the order 2, 1, 3 without knowing it, and picked round 2. Its reason
("a recognisable orange cat with pointed ears") is too generous: its own blind check did not see a cat.

Round 2's blind check failed twice with 429 during the run and was repeated afterwards.
The pause before retrying a rate-limited call was added after this run and has only been tested with fake replies.

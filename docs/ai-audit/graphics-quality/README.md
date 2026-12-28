# Graphics quality: before and after

Each image shows the same request before this branch (code only) and after (plan, code, measured fix), rendered in the real sandbox at t = 0.2, 0.6, 1.1, 1.7 and 2.75 s. Model: `nvidia/nemotron-3.5-super-vl:free`, 2026-12-28. One run per subject, not a best-of.

| Image | Where the "after" rows come from | Verdict |
| --- | --- | --- |
| `cat.png` | Final live run. Round 2 not done: daily free limit | Four legs, ears and direction are there, but it does not read as a cat; the tail is detached |
| `bee.png` | Final live run. Both answers had an unquoted colour and failed to run; shown after `repairCode`, replayed without new calls | Larger, but not recognisable as a bee; the wing is a disc |
| `fish.png` | Previous live run, replayed after `repairCode`. The final run stopped at the daily free limit | Recognisable, larger and clearer than before |
| `car.png` | Final live run | Worse than before: square wheels, odd body |
| `ball.png` | Final live run | Worse than before: flattened into an oval |

`earlier-attempts/` holds runs from earlier versions of this branch, to show how much results vary between runs. The rows there are labelled the same way.

The image review never succeeded: the provider answered 503 "content safety screening is temporarily unavailable" every time, so every second round is measured, not seen by the model.

After these runs two things changed without a new live run: `repairCode` also quotes bare colours, and the prompt forbids scaling the whole subject (the cause of the oval ball).

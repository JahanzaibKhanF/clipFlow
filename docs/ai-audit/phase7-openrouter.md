# Phase 7 — OpenRouter free-model provider

Verified December 17, 2026. Implemented within VideoEditor only. No live cloud
inference, paid requests, API key setup, or new dependencies were used. OpenRouter
behavior below is verified with mocked HTTP transport, not a real OpenRouter account.

## What changed

`src/server/ai/providers.ts` gains a fourth cloud adapter, `openrouter`, alongside
the existing OpenAI, Anthropic and Gemini adapters. No other provider's request or
response handling was changed except two one-line, backward-compatible additions
to the shared HTTP status ladder (an extra `402` case — see below). No UI component
hardcodes a provider list: `AiDirectorPanel.tsx` and the Director route only ever
render/select whatever `name` strings `configuredCloudModels()` returns, so the
`openrouter::…` entries appear in the existing model dropdown with no UI changes.

- `ProviderId` adds `'openrouter'`; `selection()`'s `provider::model` parser and
  allowlist recognize it.
- `CLOUD.openrouter` reads `OPENROUTER_API_KEY` / `OPENROUTER_MODELS`, same shape
  as the other three cloud entries.
- **Free-only guard**: `cloudModels('openrouter', …)` filters the configured
  allowlist down to IDs ending in `:free` that do not start with `openrouter/`
  (OpenRouter's own auto-router aliases, e.g. `openrouter/auto`, are excluded even
  if someone appends `:free` to them in the env var). This single filter point
  governs both `list()`/`configuredCloudModels()` (non-conforming IDs never appear
  in the dropdown) and `validate()` (a non-conforming ID is rejected with the
  existing `model` error before any request is built) — there is no separate
  request-time bypass path.
- **Request**: `POST https://openrouter.ai/api/v1/chat/completions` with a single
  `model` field (never OpenRouter's `models` fallback-array field), the existing
  JSON-object mode plus inline schema instructions exactly as the OpenAI adapter
  sends them, and `provider: { require_parameters: true }` so OpenRouter only
  routes to an upstream that actually honors `response_format`. Uses the same
  bounded `fetch`, combined abort signal, `redirect:'error'`, and byte/character
  size caps already shared by every cloud adapter.
- **Response handling**: reuses the existing generic 1MB response-body cap, JSON
  parse-failure guard, truncation detection (`finish_reason === 'length'`, already
  in the shared list), empty-output guard and 100k-character output cap unchanged.
  Two things are OpenRouter-specific:
  - OpenRouter can return HTTP 200 with a body-level `{"error":{"code,"message"}}`
    instead of a non-2xx status (it proxies many upstream providers, and a
    mid-request upstream failure can surface this way). This is checked before any
    choice is trusted and mapped through the same safe, upstream-text-free status
    ladder as real HTTP failures — the upstream `message` is never included in the
    thrown error.
  - The served response's top-level `model` field (which upstream model OpenRouter
    actually routed to) is copied into `usage.servedModel`, a new optional field on
    the shared `Usage` type. Callers can compare it against the requested model to
    detect a routing mismatch; the Director's existing metrics emission already
    forwards all of `chunk.usage`, so `servedModel` reaches the NDJSON stream with
    no route.ts changes.
- **401 / 402 / 429**: the shared `!response.ok` ladder (used by all four cloud
  adapters) gained one more case, `402 → 'payment_required'`, alongside the
  pre-existing `401/403 → 'authentication'` and `429 → 'rate_limit'`. This is
  additive only — it does not change the message or code for any status the
  existing OpenAI/Anthropic/Gemini tests already assert on (401/403/429/500).

## Error handling and telemetry

- No retries anywhere (unchanged file-wide behavior): one `fetch`, one outcome.
- Refusal (`message.refusal`) and `content_filter` finish reasons are rejected
  exactly as the OpenAI adapter rejects them.
- Malformed response JSON, empty text, and truncated output cannot produce a
  "complete" result — the existing generic post-parse guards apply unchanged.
- Cancellation and the Director's deadline interrupt an in-flight OpenRouter
  request the same way they already interrupt OpenAI/Anthropic/Gemini, via the
  shared combined `AbortSignal`.
- The server-side credential (`OPENROUTER_API_KEY`) is read only from
  `process.env`, sent only as the `Authorization` header, and is never present in
  a thrown error message, a log line, the client bundle, or Git (`.env*.local` is
  already `.gitignore`d; no `.env` file was created or edited this session).

## Configuration

| Provider | Private credential variable | Allowed model IDs (comma-separated) |
|---|---|---|
| OpenRouter | `OPENROUTER_API_KEY` | `OPENROUTER_MODELS` |

Only entries in `OPENROUTER_MODELS` that end in `:free` and do not start with
`openrouter/` are ever listed or accepted — set the full upstream OpenRouter model
ID including the `:free` suffix (e.g. `meta-llama/llama-3.1-8b-instruct:free`).
Configured free models appear as `openrouter::<model>` in the existing dropdown
alongside `openai::…`, `anthropic::…` and `gemini::…`, subject to the same
development-only, localhost/same-origin Director guard as every other provider.

## Verification results

Commands actually run this session, with real exit codes (logs saved under
`docs/ai-audit/artifacts/phase7-openrouter/`, ignored by the existing artifact
policy):

```sh
npm run test:ai                                              # exit 0, 97/97 passed
node --test tests/ai-providers.test.mjs tests/ai-procedural.test.mjs   # exit 0, 26/26 passed
npx tsc --noEmit                                              # exit 0
npm run build                                                 # exit 0 (production build)
```

- `tests/ai-providers.test.mjs` grew from 12 to 20 tests. The 8 new OpenRouter
  tests (all mocked `fetch`, no network) cover: the free-only allowlist filtering
  both listing and `validate()`; missing-credential rejection before any contact;
  request shape (single explicit `model`, no `models` array, `provider:
  {require_parameters:true}`, JSON-object mode, inline schema instructions, no
  secret in the URL or body); HTTP 401/402/429/500; errors embedded in an HTTP 200
  body for each of those same codes; malformed JSON/refusal/empty-output/truncation;
  cancellation via both explicit abort and `AbortSignal.timeout`; and one full pass
  through the Director's existing NDJSON route, `parseEditorResponse` and
  `applyPlan` with a mocked OpenRouter response, confirming the native editor
  transaction committed unchanged (no new parsing/execution path was introduced).
- All 12 pre-existing provider tests (OpenAI/Anthropic/Gemini, catalog, schema
  portability, selection, cancellation) still pass unchanged after the shared `402`
  ladder addition — none of their fixed status-code assertions (401/403/429/500)
  changed outcome.
- 97 existing AI regression tests (`npm run test:ai`) and 6 procedural compiler
  tests pass unchanged.
- TypeScript (`tsc --noEmit`) and the production build both complete with no
  fatal errors. The build's ONNX/`onnxruntime-web` "Critical dependency" warnings
  and the Browserslist-staleness notice are pre-existing (recorded in
  `phase5-providers.md`) and unrelated to this change.
- Grepped the production `.next/static` output for `OPENROUTER_API_KEY`,
  `OPENROUTER_MODELS` and the literal string `openrouter.ai/api` — zero matches in
  either case, confirming the credential name, its value, and the provider's HTTPS
  endpoint never reach the browser bundle (the module stays behind `server-only`).
- `git diff --stat`: only `src/server/ai/providers.ts` (+33/−9) and
  `tests/ai-providers.test.mjs` (+98/−1) changed. No UI, editor, compositor,
  export, drawing or layout file was touched.

## Files changed in this increment

Updated:
- `src/server/ai/providers.ts`
- `tests/ai-providers.test.mjs`
- `PROGRESS.md`

New:
- `docs/ai-audit/phase7-openrouter.md`

No `src/components/**`, `app/**` route, package manifest, dependency, or other
provider's adapter code was modified beyond the additive `402` status-ladder case
described above. No UI picker file needed a change — the existing model dropdown
and Director route are already provider-name-agnostic.

## Remaining limitations and manual checks — not verified this session

- **No live OpenRouter account was used.** Real credential acceptance, actual
  free-model availability/rate limits, real latency, and whether a chosen free
  model actually honors `response_format:{type:"json_object"}` end-to-end (as
  opposed to `provider.require_parameters` simply causing OpenRouter to refuse
  routing) are all unverified. `provider.require_parameters` is OpenRouter's
  documented mechanism for this, but its real behavior across different free
  upstream models has not been observed.
- **Real editor quality on a live free model is unverified.** This phase, like
  Phase 5, is a mock-verified transport/safety foundation, not a judgment on any
  specific free model's drawing/editing output quality.
- **The embedded-HTTP-200-error path** (`{"error":{...}}` with a 200 status) is
  verified only against the shape documented/observed in OpenRouter's own API
  reference; a real account was not used to confirm this exact shape recurs in
  practice.
- **`servedModel` mismatch detection** is implemented and unit-tested (the mock
  response's `model` field differs from the requested model in the request-shape
  test), but no live request has been made to see what OpenRouter actually reports
  for a real free-tier routing decision.
- No manual browser check of the editor's model dropdown with a real
  `OPENROUTER_API_KEY` set was performed in this session — do that before relying
  on this in production, the same way Phase 5/6 called for a first real cloud
  account test.

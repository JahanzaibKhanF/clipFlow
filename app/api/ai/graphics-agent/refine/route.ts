import { createProvider, selection, publicError, ProviderError } from '../../../../../src/server/ai/providers';
import { isFreeModel, readChanges, readProblems } from '../../../../../src/utils/ai/graphicsLoop';
import { MAX_CODE, MAX_IMAGE_B64, HELPERS_DESCRIPTION, CODE_RULES, CODE_FORMAT, CRAFT, WRITER_MAX_CHARS, WRITER_TIMEOUT_MS, extractCode, localOnly, writerSettings } from '../shared';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Dev-only, localhost-guarded, same pattern as ../route.ts. Asks a vision-capable model to
// critique the CURRENT code's rendered output against the original request and return
// improved code — one round of the Milestone 2 feedback loop. The contact-sheet image is
// used only for this one request: it is never written to disk, a database, or any log here,
// and this route never executes the returned code (that still only happens client-side,
// inside the same sandbox as the first round — no new/weaker sandbox for refined code).
//
// GENERAL guidance only — no subject-specific content, and no phrase-matching on the model's
// own prose: "satisfied" is a typed boolean field the model sets, not text this route scans.
const SYSTEM = `You are critiquing and improving a Canvas 2D animation written as one JavaScript function named draw(ctx, t, w, h), looping every 3 seconds. You will see the original request, the current code, and a contact sheet of 6 sample frames from the current animation (left to right, top to bottom, in time order).

Compare the picture to the request in general terms only — composition, proportion, clarity, whether the described subject and motion are recognizable. Never invent requirements the request did not ask for.

Return ONLY compact JSON: {"critique":"<one or two sentences>","satisfied":<true or false>,"code":"<source>"}. Set "satisfied" to true only if the current picture already fulfills the request well; in that case return the SAME code unchanged. Otherwise set "satisfied" to false and return improved code that keeps the exact signature function draw(ctx, t, w, h).

${HELPERS_DESCRIPTION} ${CODE_RULES} No prose outside the JSON object.`;
// Used instead when a separate reviewer has looked at the frames (../review) or the code did not
// run: the writer gets text only, and only writes code.
const FIX_SYSTEM = `You wrote a Canvas 2D animation as one JavaScript function draw(ctx, t, w, h), looping every 3 seconds, on a 640 by 360 canvas. You will see the original request, your current code, and either numbered problems a reviewer saw in the rendered frames, or the error that stopped the code, or both.

Fix every one of them. You cannot see the picture, so work out from the coordinates in the code why each problem is visible, and redraw a part from scratch if adjusting it is not enough. A problem marked STILL NOT FIXED was sent to you before and your change had no visible effect: use a clearly different approach. Keep what was not criticised.

First write one line per numbered problem, saying concretely what you changed in the code:
CHANGED 1: <what you changed>
Then the complete improved source.

${CRAFT}

${HELPERS_DESCRIPTION} ${CODE_RULES} ${CODE_FORMAT}`;
// Diagnosed (docs/ai-audit/phase3-stage1-results.md follow-up): with the default
// provider.require_parameters:true, OpenRouter had no eligible upstream for this model once
// vision input, json_object and the reasoning toggle were all required together — and
// dropping require_parameters alone (requireParameters:false below) was NOT enough; the
// 503 persisted. So response_format/json_object mode is also dropped here: JSON is asked
// for in SYSTEM's own prose above only, and parsed/validated in code below exactly as
// before — nothing about that validation is weaker, only the request-side mode constraint.

// Dev-only diagnostic: the image's declared MIME type, its data-URL size in KB, and its
// width/height IF the caller sends them (this route cannot decode image bytes itself).
// Never the image bytes/base64 content itself, on either the success or failure response.
function debugImageInfo(image: unknown, imageWidth: unknown, imageHeight: unknown) {
  if (process.env.NODE_ENV !== 'development' || typeof image !== 'string') return undefined;
  const mimeType = /^data:([^;,]+)/.exec(image)?.[1];
  return {
    mimeType,
    sizeKB: Math.round((image.length / 1024) * 10) / 10,
    width: typeof imageWidth === 'number' && Number.isFinite(imageWidth) ? imageWidth : undefined,
    height: typeof imageHeight === 'number' && Number.isFinite(imageHeight) ? imageHeight : undefined,
  };
}

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now(); let apiCalls = 0;
  let client: ReturnType<typeof createProvider> | undefined;
  // Declared outside the try block so the catch block can still report dev-only image
  // diagnostics for a request that got far enough to parse these, even if it later failed.
  let image: unknown, imageWidth: unknown, imageHeight: unknown;
  try {
    const body = await request.text();
    if (body.length > 420000) throw new ProviderError('input', 'Request too large.', 413);
    const parsedBody = JSON.parse(body);
    const { prompt, code, model, provider, maxCalls } = parsedBody;
    const runError = typeof parsedBody.runError === 'string' ? parsedBody.runError.slice(0, 500) : '';
    const problems = readProblems(parsedBody.problems) ?? [], textOnly = !!runError || problems.length > 0;
    if (textOnly && !isFreeModel(model)) throw new ProviderError('model', 'The loop only uses free OpenRouter models (the name ends in :free).', 400);
    image = parsedBody.image; imageWidth = parsedBody.imageWidth; imageHeight = parsedBody.imageHeight;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    if (typeof code !== 'string' || !code.trim()) throw new ProviderError('input', 'Missing current code to refine.', 400);
    if (code.length > MAX_CODE) throw new ProviderError('size', `Current code exceeded the ${MAX_CODE}-character limit.`, 413);
    if (!textOnly && (typeof image !== 'string' || !image.startsWith('data:image/'))) throw new ProviderError('input', 'Missing a rendered contact-sheet image.', 400);
    if (!textOnly && (image as string).length > MAX_IMAGE_B64) throw new ProviderError('size', `Contact-sheet image exceeded the ${MAX_IMAGE_B64}-character limit.`, 413);
    const imageUrl = image as string; // narrowed const, safe to capture in the closure below

    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(textOnly ? WRITER_TIMEOUT_MS : 180000)]);
    const chosen = selection(model, provider);
    client = createProvider(chosen.provider, signal);
    await client.validate(chosen.model);

    const attempt = async () => {
      apiCalls++;
      const response = client!.generate(textOnly ? {
        model: chosen.model, ...writerSettings(chosen.provider),
        messages: [{ role: 'system', content: FIX_SYSTEM }, { role: 'user', content: `Original request: ${prompt}\n\nCurrent code:\n${code}\n\n${[runError && `The code did not run. Error: ${runError}`, problems.length && `Problems seen in the rendered frames, most important first:\n${problems.map((p, i) => `${i + 1}. ${p.again ? 'STILL NOT FIXED. ' : ''}${p.part}: ${p.wrong} Fix: ${p.fix}`).join('\n')}`].filter(Boolean).join('\n\n')}` }],
      } : {
        model: chosen.model,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: [
            { type: 'text', text: `Original request: ${prompt}\n\nCurrent code:\n${code}` },
            { type: 'image_url', image_url: { url: imageUrl } },
          ] },
        ],
        // No `schema` here — see the comment above SYSTEM. This route alone opts out of
        // require_parameters; the Director and every other caller keep the true default
        // (see providers.ts).
        maxTokens: 12000,
        contextSize: 16384,
        ...(chosen.provider === 'openrouter' ? { reasoning: { enabled: false }, requireParameters: false } : {}),
      });
      let raw = '';
      for await (const chunk of response) {
        if (chunk.type === 'delta') raw += chunk.text;
        if (raw.length > (textOnly ? WRITER_MAX_CHARS : 64000)) throw new ProviderError('size', 'Response exceeded its size limit.');
        if (chunk.type === 'finish') return { raw, truncated: chunk.truncated, usage: chunk.usage };
      }
      throw new ProviderError('incomplete', 'Model stream ended without a complete response.');
    };

    let result: Awaited<ReturnType<typeof attempt>>, retried = false;
    try { result = await attempt(); }
    catch (err) {
      if (err instanceof ProviderError && err.code === 'empty' && maxCalls !== 1) { retried = true; result = await attempt(); }
      else throw err;
    }

    if (result.truncated) throw new ProviderError('incomplete', 'The assistant reached its output limit before finishing.', 502);
    let parsed: unknown, changes: string[] | undefined;
    if (textOnly) { const { code: fixed, before } = extractCode(result.raw); changes = readChanges(before, problems.length); parsed = { critique: '', satisfied: false, code: fixed }; }
    else try { parsed = JSON.parse(result.raw); } catch { throw new ProviderError('invalid_response', 'The assistant did not return valid JSON.', 502); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ProviderError('invalid_response', 'The assistant response was not a JSON object.', 502);
    const { critique, satisfied, code: nextCode } = parsed as Record<string, unknown>;
    if (typeof critique !== 'string' || typeof satisfied !== 'boolean' || typeof nextCode !== 'string') throw new ProviderError('invalid_response', 'The assistant response did not include critique, satisfied and code.', 502);
    if (!nextCode.trim()) throw new ProviderError('empty', 'The assistant returned empty code.', 502);
    if (nextCode.length > MAX_CODE) throw new ProviderError('size', `Generated code exceeded the ${MAX_CODE}-character limit.`, 413);

    const debugImage = debugImageInfo(image, imageWidth, imageHeight);
    return Response.json({
      critique, satisfied, code: nextCode, ...(changes ? { changes } : {}), apiCalls, diagnostics: {
        provider: chosen.provider, model: chosen.model, retried,
        promptChars: SYSTEM.length + prompt.length,
        ...result.usage, totalMs: performance.now() - started,
        promptTokens: result.usage.inputTokens, generatedTokens: result.usage.outputTokens,
        ...(debugImage ? { debugImage } : {}),
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    const dev = process.env.NODE_ENV === 'development';
    const debugImage = debugImageInfo(image, imageWidth, imageHeight);
    return Response.json({
      error: safe.message, code: safe.code, apiCalls, totalMs: performance.now() - started,
      // Dev-only, never present in production or for any other route — a SAFE subset of the
      // upstream error body (see DebugUpstream in providers.ts), plus the image diagnostics
      // above. Never keys, headers, the request body, or any image bytes.
      ...(dev && safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}),
      ...(debugImage ? { debugImage } : {}),
    }, { status: safe.status });
  } finally { client?.abort(); }
}

import { createProvider, selection, publicError, ProviderError } from '../../../../../src/server/ai/providers';
import { MAX_CODE, MAX_IMAGE_B64, HELPERS_DESCRIPTION, CODE_RULES, localOnly } from '../shared';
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
// Diagnosed (docs/ai-audit/phase3-stage1-results.md follow-up): with the default
// provider.require_parameters:true, OpenRouter had no eligible upstream for this model once
// vision input, json_object and the reasoning toggle were all required together — and
// dropping require_parameters alone (requireParameters:false below) was NOT enough; the
// 503 persisted. So response_format/json_object mode is also dropped here: JSON is asked
// for in SYSTEM's own prose above only, and parsed/validated in code below exactly as
// before — nothing about that validation is weaker, only the request-side mode constraint.

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now();
  let client: ReturnType<typeof createProvider> | undefined;
  try {
    const body = await request.text();
    if (body.length > 420000) throw new ProviderError('input', 'Request too large.', 413);
    const { prompt, code, image, model, provider } = JSON.parse(body);
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    if (typeof code !== 'string' || !code.trim()) throw new ProviderError('input', 'Missing current code to refine.', 400);
    if (code.length > MAX_CODE) throw new ProviderError('size', `Current code exceeded the ${MAX_CODE}-character limit.`, 413);
    if (typeof image !== 'string' || !image.startsWith('data:image/')) throw new ProviderError('input', 'Missing a rendered contact-sheet image.', 400);
    if (image.length > MAX_IMAGE_B64) throw new ProviderError('size', `Contact-sheet image exceeded the ${MAX_IMAGE_B64}-character limit.`, 413);

    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(180000)]);
    const chosen = selection(model, provider);
    client = createProvider(chosen.provider, signal);
    await client.validate(chosen.model);

    const attempt = async () => {
      const response = client!.generate({
        model: chosen.model,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: [
            { type: 'text', text: `Original request: ${prompt}\n\nCurrent code:\n${code}` },
            { type: 'image_url', image_url: { url: image } },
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
        if (raw.length > 64000) throw new ProviderError('size', 'Response exceeded 64 KB.');
        if (chunk.type === 'finish') return { raw, truncated: chunk.truncated, usage: chunk.usage };
      }
      throw new ProviderError('incomplete', 'Model stream ended without a complete response.');
    };

    let result: Awaited<ReturnType<typeof attempt>>, retried = false;
    try { result = await attempt(); }
    catch (err) {
      if (err instanceof ProviderError && err.code === 'empty') { retried = true; result = await attempt(); }
      else throw err;
    }

    if (result.truncated) throw new ProviderError('incomplete', 'The assistant reached its output limit before finishing.', 502);
    let parsed: unknown;
    try { parsed = JSON.parse(result.raw); } catch { throw new ProviderError('invalid_response', 'The assistant did not return valid JSON.', 502); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ProviderError('invalid_response', 'The assistant response was not a JSON object.', 502);
    const { critique, satisfied, code: nextCode } = parsed as Record<string, unknown>;
    if (typeof critique !== 'string' || typeof satisfied !== 'boolean' || typeof nextCode !== 'string') throw new ProviderError('invalid_response', 'The assistant response did not include critique, satisfied and code.', 502);
    if (!nextCode.trim()) throw new ProviderError('empty', 'The assistant returned empty code.', 502);
    if (nextCode.length > MAX_CODE) throw new ProviderError('size', `Generated code exceeded the ${MAX_CODE}-character limit.`, 413);

    return Response.json({
      critique, satisfied, code: nextCode, diagnostics: {
        provider: chosen.provider, model: chosen.model, retried,
        promptChars: SYSTEM.length + prompt.length,
        ...result.usage, totalMs: performance.now() - started,
        promptTokens: result.usage.inputTokens, generatedTokens: result.usage.outputTokens,
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    return Response.json({ error: safe.message, code: safe.code, totalMs: performance.now() - started }, { status: safe.status });
  } finally { client?.abort(); }
}

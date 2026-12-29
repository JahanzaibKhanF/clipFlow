import { createProvider, selection, publicError, ProviderError } from '../../../../src/server/ai/providers';
import { MAX_CODE, DEFAULT_MODEL, HELPERS_DESCRIPTION, CODE_RULES, CODE_FORMAT, CRAFT, WRITER_MAX_CHARS, WRITER_TIMEOUT_MS, extractCode, localOnly, writerSettings } from './shared';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Dev-only, localhost-guarded experiment, same pattern as /api/ai/svg-experiment and
// /api/ai/procedural. Asks the model for ONE Canvas-2D drawing function in a code block; the
// returned code is only ever executed client-side, inside the sandbox described in
// docs/ai-audit/prototypes/graphics-agent-prototype.html — this route never runs it.
//
// GENERAL guidance only — no subject-specific content. The same prompt applies to every
// request regardless of what's being drawn.
const SYSTEM = `You draw and animate with code. Write one JavaScript function with exactly this signature: function draw(ctx, t, w, h) { ... }. ctx is a Canvas 2D rendering context; t is the current time in seconds, looping every 3 seconds (0 <= t < 3); w and h are the canvas width and height in pixels (640 by 360). draw paints one complete frame, background included.

${CRAFT}

${HELPERS_DESCRIPTION} ${CODE_RULES} ${CODE_FORMAT}`;

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now(); let apiCalls = 0;
  let client: ReturnType<typeof createProvider> | undefined;
  try {
    const body = await request.text();
    if (body.length > 4000) throw new ProviderError('input', 'Request too large.', 413);
    const { prompt, model, provider, maxCalls } = JSON.parse(body);
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    // One shared 5-minute budget covers both the first attempt and the automatic retry below —
    // this is one request, not two independent calls.
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(WRITER_TIMEOUT_MS)]);
    const chosen = selection(model, provider);
    client = createProvider(chosen.provider, signal);
    await client.validate(chosen.model);

    const attempt = async () => {
      apiCalls++;
      const response = client!.generate({
        model: chosen.model,
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }],
        ...writerSettings(chosen.provider),
      });
      let raw = '';
      for await (const chunk of response) {
        if (chunk.type === 'delta') raw += chunk.text;
        if (raw.length > WRITER_MAX_CHARS) throw new ProviderError('size', 'Response exceeded 100 KB.');
        if (chunk.type === 'finish') return { raw, truncated: chunk.truncated, usage: chunk.usage };
      }
      throw new ProviderError('incomplete', 'Model stream ended without a complete response.');
    };

    let result: Awaited<ReturnType<typeof attempt>>, retried = false;
    try { result = await attempt(); }
    catch (err) {
      // One automatic retry, only for an empty completion — not for any other failure,
      // and not a second time. Validation below is unchanged either way.
      if (err instanceof ProviderError && err.code === 'empty' && maxCalls !== 1) { retried = true; result = await attempt(); }
      else throw err;
    }

    if (result.truncated) throw new ProviderError('incomplete', 'The assistant reached its output limit before finishing.', 502);
    const { code } = extractCode(result.raw);
    if (!code.trim()) throw new ProviderError('empty', 'The assistant returned empty code.', 502);
    if (code.length > MAX_CODE) throw new ProviderError('size', `Generated code exceeded the ${MAX_CODE}-character limit.`, 413);

    return Response.json({
      code, apiCalls, diagnostics: {
        provider: chosen.provider, model: chosen.model, retried,
        promptChars: SYSTEM.length + prompt.length,
        ...result.usage, totalMs: performance.now() - started,
        promptTokens: result.usage.inputTokens, generatedTokens: result.usage.outputTokens,
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    return Response.json({
      error: safe.message, code: safe.code, apiCalls, totalMs: performance.now() - started,
      ...(process.env.NODE_ENV === 'development' && safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}),
    }, { status: safe.status });
  } finally { client?.abort(); }
}

export async function GET(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  return Response.json({ defaultModel: DEFAULT_MODEL });
}

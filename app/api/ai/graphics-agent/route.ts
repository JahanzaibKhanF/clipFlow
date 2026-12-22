import { createProvider, selection, publicError, ProviderError } from '../../../../src/server/ai/providers';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Dev-only, localhost-guarded experiment, same pattern as /api/ai/svg-experiment and
// /api/ai/procedural. Asks the model for ONE Canvas-2D drawing function as JSON; the
// returned code is only ever executed client-side, inside the sandbox described in
// docs/ai-audit/prototypes/graphics-agent-prototype.html — this route never runs it.
const SYSTEM = 'Return ONLY compact JSON: {"code":"<source>"}. "code" is the complete source of one JavaScript function named draw with exactly this signature: function draw(ctx, t, w, h) { ... }. ctx is a Canvas 2D rendering context; t is the current time in seconds, looping every 3 seconds (0 <= t < 3); w and h are the canvas width and height in pixels. Draw one complete frame of a flat, simple cartoon-style illustration using only Canvas 2D drawing calls (fillRect, arc, bezierCurveTo, fillStyle, strokeStyle, gradients, paths, etc.). Never reference the DOM, window, network, timers, workers, imports or eval — only the ctx argument and plain JavaScript math/logic. The animation must loop seamlessly: draw(ctx,0,w,h) and draw(ctx,3,w,h) must look identical. No prose, no markdown fences, no comments about what you are doing — return only the JSON object.';
const SCHEMA = { type: 'object', additionalProperties: false, required: ['code'], properties: { code: { type: 'string' } } };
const MAX_CODE = 20000;
const DEFAULT_MODEL = 'openrouter::nvidia/nemotron-3.5-super-vl:free';

function localOnly(request: Request) {
  if (process.env.NODE_ENV !== 'development') return new Response('Local AI is available in development only.', { status: 404 });
  const url = new URL(request.url), origin = request.headers.get('origin');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || (origin && origin !== url.origin)) return new Response('Open the experiment on localhost to use local AI.', { status: 403 });
}

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now();
  let client: ReturnType<typeof createProvider> | undefined;
  try {
    const body = await request.text();
    if (body.length > 4000) throw new ProviderError('input', 'Request too large.', 413);
    const { prompt, model, provider } = JSON.parse(body);
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    // One shared 180s budget covers both the first attempt and the automatic retry below —
    // this is one request, not two independent 180s calls.
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(180000)]);
    const chosen = selection(model, provider);
    client = createProvider(chosen.provider, signal);
    await client.validate(chosen.model);

    const attempt = async () => {
      const response = client!.generate({
        model: chosen.model,
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }],
        schema: SCHEMA,
        maxTokens: 12000,
        contextSize: 16384,
        // Diagnosed from Stage 1 (docs/ai-audit/phase3-stage1-results.md): this model is a
        // reasoning model with reasoning on by default, which was very likely consuming the
        // whole output budget before emitting any visible text. Opt-in only (see providers.ts) —
        // every other caller, including the Director, is unaffected.
        ...(chosen.provider === 'openrouter' ? { reasoning: { enabled: false } } : {}),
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
      // One automatic retry, only for an empty completion — not for any other failure,
      // and not a second time. Validation below is unchanged either way.
      if (err instanceof ProviderError && err.code === 'empty') { retried = true; result = await attempt(); }
      else throw err;
    }

    if (result.truncated) throw new ProviderError('incomplete', 'The assistant reached its output limit before finishing.', 502);
    let parsed: unknown;
    try { parsed = JSON.parse(result.raw); } catch { throw new ProviderError('invalid_response', 'The assistant did not return valid JSON.', 502); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof (parsed as Record<string, unknown>).code !== 'string') throw new ProviderError('invalid_response', 'The assistant response did not include code.', 502);
    const code = (parsed as { code: string }).code;
    if (!code.trim()) throw new ProviderError('empty', 'The assistant returned empty code.', 502);
    if (code.length > MAX_CODE) throw new ProviderError('size', `Generated code exceeded the ${MAX_CODE}-character limit.`, 413);

    return Response.json({
      code, diagnostics: {
        provider: chosen.provider, model: chosen.model, retried,
        promptChars: SYSTEM.length + prompt.length, schemaChars: JSON.stringify(SCHEMA).length,
        ...result.usage, totalMs: performance.now() - started,
        promptTokens: result.usage.inputTokens, generatedTokens: result.usage.outputTokens,
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    return Response.json({ error: safe.message, code: safe.code, totalMs: performance.now() - started }, { status: safe.status });
  } finally { client?.abort(); }
}

export async function GET(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  return Response.json({ defaultModel: DEFAULT_MODEL });
}

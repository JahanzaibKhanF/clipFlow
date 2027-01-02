import { createProvider, selection, publicError, ProviderError } from '../../../../src/server/ai/providers';
import { noteDailyLimit, takeFreeSlot } from '../../../../src/server/ai/geminiQuota';
import { withLibrary, markOnce, readOnce, timed, MAX_CODE, DEFAULT_MODEL, NO_BACKGROUND, NO_BACKGROUND_3D, CODE_RULES_3D, CODE_FORMAT_3D, CRAFT_3D, LIBRARY_3D, SIGNATURE_3D, mustBeThree, HELPERS_DESCRIPTION, CODE_RULES, CODE_FORMAT, CRAFT, WRITER_MAX_CHARS, extractCode, freeOnly, localOnly, readEffort, withProgress, writerClock, writerSettings, writerTimeout } from './shared';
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

// The same for real 3D, when the request asks for it.
const SYSTEM_3D = `You build and animate real 3D scenes with code. Write one JavaScript function with exactly this signature: ${SIGNATURE_3D}. THREE is the Three.js library; w and h are the picture's width and height in pixels (640 by 360), for the camera's aspect ratio. The scene is shown as a video that loops every 3 seconds.

${LIBRARY_3D}

${CRAFT_3D}

${CODE_RULES_3D}

${CODE_FORMAT_3D}`;

// For several different first drawings of one request. General directions only.
const TAKES = [
  '',
  'This is your second version. Make it clearly different from the obvious first idea: another way of simplifying the shapes, another colour mood and another setting, with an even clearer silhouette.',
  'This is your third version. Make it clearly different again: more careful, natural proportions and construction, richer light and shadow, and a more expressive pose and movement.',
];

export const POST = withProgress(async (request, live) => {
  const started = performance.now(); let apiCalls = 0;
  let client: ReturnType<typeof createProvider> | undefined, picked: ReturnType<typeof selection> | undefined, clock: ReturnType<typeof writerClock> | undefined;
  try {
    const body = await request.text();
    if (body.length > 4000) throw new ProviderError('input', 'Request too large.', 413);
    const { prompt, model, provider, maxCalls, take, background, effort, dimension, library, once: length } = JSON.parse(body), three = dimension === '3d', once = readOnce(length) || undefined;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    // One shared budget covers both the first attempt and the automatic retry below —
    // this is one request, not two independent calls.
    const chosen = selection(model, provider);
    clock = writerClock(live);
    const signal = AbortSignal.any([live.signal, AbortSignal.timeout(writerTimeout(chosen.provider))]);
    freeOnly(chosen.provider, chosen.model); picked = chosen;
    client = createProvider(chosen.provider, signal);
    await client.validate(chosen.model);

    const attempt = async () => {
      await takeFreeSlot(chosen.provider, chosen.model, live.signal);
      apiCalls++; clock!.sent();
      const response = client!.generate({
        model: chosen.model,
        messages: [{ role: 'system', content: timed(three ? withLibrary(SYSTEM_3D, library, prompt) : SYSTEM, once) }, { role: 'user', content: [prompt, TAKES[Number(take) - 1], background === 'none' && (three ? NO_BACKGROUND_3D : NO_BACKGROUND)].filter(Boolean).join('\n\n') }],
        ...writerSettings(chosen.provider, readEffort(effort)), onProgress: clock!.onProgress,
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
    if (three) mustBeThree(code);
    if (code.length > MAX_CODE) throw new ProviderError('size', `Generated code exceeded the ${MAX_CODE}-character limit.`, 413);

    return Response.json({
      code: markOnce(code, once), apiCalls, diagnostics: {
        provider: chosen.provider, model: chosen.model, retried,
        promptChars: SYSTEM.length + prompt.length,
        ...result.usage, ...clock.times(), totalMs: performance.now() - started,
        promptTokens: result.usage.inputTokens, generatedTokens: result.usage.outputTokens,
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    if (picked) noteDailyLimit(picked.provider, picked.model, safe);
    return Response.json({
      error: safe.message, code: safe.code, apiCalls, ...clock?.times(), totalMs: performance.now() - started,
      ...(process.env.NODE_ENV === 'development' && safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}),
    }, { status: safe.status });
  } finally { client?.abort(); }
});

export async function GET(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  return Response.json({ defaultModel: DEFAULT_MODEL });
}

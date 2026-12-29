import { createProvider, selection, publicError, ProviderError } from '../../../../../src/server/ai/providers';
import { isFreeModel, readBlind, readProblems } from '../../../../../src/utils/ai/graphicsLoop';
import { MAX_IMAGE_B64, localOnly, parseJsonObject } from '../shared';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Dev-only, localhost-guarded. The LOOK step: a vision model that only judges pictures and never
// writes code. One provider call per request, no retry here (the loop owns the call budget).
// GENERAL guidance only: no subject-specific content.
const SHEET = 'The image is a contact sheet of 6 frames from one short looping animation, in time order: left to right, then top to bottom.';
const ONLY_JSON = 'Return ONLY compact JSON, no other text:';
const PROMPTS = {
  // Never told what was requested, so a drawing cannot pass just because the answer is known.
  blind: `${SHEET} Say what you really see, not what it might be meant to be. If you cannot tell what the subject is, say so. ${ONLY_JSON} {"subject":"<what the main subject looks like>","motion":"<what changes between the frames>","unclear":"<parts that are hard to recognise, detached, or look wrong>"}`,
  review: `You are a strict art director. ${SHEET} You get the request the animation was made for. List the 3 to 5 most important VISIBLE problems that keep it from clearly and attractively showing the request, most important first. Judge recognisability, anatomy or construction, proportions, attachment of parts, pose, motion between frames, size and place in the frame. Only report what you can see in the frames. Each fix must be concrete enough for someone who cannot see the picture: name the part, where it should be relative to other parts, its rough size or angle, or how it should move. ${ONLY_JSON} {"problems":[{"part":"<body part or area>","wrong":"<what is wrong>","fix":"<how to fix it>"}]}. Use an empty list only if nothing important is wrong.`,
  compare: `Each image is a contact sheet of 6 frames (time order: left to right, then top to bottom) from a different attempt at the same request. The order of the attempts is random and means nothing. Choose the attempt that shows the request best: recognisable subject first, then correct construction, then motion. ${ONLY_JSON} {"best":"<letter>","why":"<one or two sentences>"}`,
};

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now(); let apiCalls = 0;
  let client: ReturnType<typeof createProvider> | undefined;
  try {
    const body = await request.text();
    if (body.length > 3 * MAX_IMAGE_B64 + 20000) throw new ProviderError('input', 'Request too large.', 413);
    const { mode, reviewer, images, prompt, blind } = JSON.parse(body);
    if (mode !== 'blind' && mode !== 'review' && mode !== 'compare') throw new ProviderError('input', 'Unknown review mode.', 400);
    if (!isFreeModel(reviewer)) throw new ProviderError('model', 'The reviewer must be a free OpenRouter model (its name ends in :free).', 400);
    const wanted = mode === 'compare' ? [2, 3] : [1, 1];
    if (!Array.isArray(images) || images.length < wanted[0] || images.length > wanted[1] || !images.every((i) => typeof i === 'string' && i.startsWith('data:image/') && i.length <= MAX_IMAGE_B64)) throw new ProviderError('input', 'Missing or oversized contact sheet.', 400);
    if (mode !== 'blind' && (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000)) throw new ProviderError('input', 'Missing the original request.', 400);

    const chosen = selection(reviewer);
    client = createProvider(chosen.provider, AbortSignal.any([request.signal, AbortSignal.timeout(180000)]));
    await client.validate(chosen.model);
    const seen = mode === 'review' ? readBlind(blind ?? {}) : null;
    const parts: ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[] = [
      // A blind check never carries the request, even if a caller sends it.
      { type: 'text', text: PROMPTS[mode as keyof typeof PROMPTS] + (mode === 'blind' ? '' : `\n\nRequest: ${prompt}`) + (seen ? `\n\nBefore knowing the request, you described the same frames as: ${JSON.stringify(seen)}` : '') },
      ...images.flatMap((url: string, i: number) => [...(mode === 'compare' ? [{ type: 'text' as const, text: `Attempt ${'ABC'[i]}:` }] : []), { type: 'image_url' as const, image_url: { url } }]),
    ];
    let raw = '', finish: { truncated: boolean; usage: { inputTokens?: number; outputTokens?: number; servedModel?: string } } | undefined;
    apiCalls++;
    for await (const chunk of client.generate({ model: chosen.model, messages: [{ role: 'user', content: parts }], maxTokens: 8000, requireParameters: false })) {
      if (chunk.type === 'delta') raw += chunk.text; else finish = chunk;
      if (raw.length > 32000) throw new ProviderError('size', 'Response exceeded 32 KB.');
    }
    if (!finish || finish.truncated) throw new ProviderError('incomplete', 'The reviewer stopped before finishing.', 502);
    const value = parseJsonObject(raw);
    const best = ['A', 'B', 'C'].slice(0, images.length).indexOf(String(value.best).trim().toUpperCase());
    const result = mode === 'blind' ? { blind: readBlind(value) } : mode === 'review' ? { problems: readProblems(value.problems) } : { best: best < 0 ? null : best, why: String(value.why ?? '').slice(0, 600) };
    if (Object.values(result)[0] === null) throw new ProviderError('invalid_response', 'The reviewer answer was missing the expected fields.', 502);
    return Response.json({ ...result, apiCalls, diagnostics: { model: chosen.model, servedModel: finish.usage.servedModel, promptTokens: finish.usage.inputTokens, generatedTokens: finish.usage.outputTokens, totalMs: performance.now() - started } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    return Response.json({ error: safe.message, code: safe.code, apiCalls, ...(safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}) }, { status: safe.status });
  } finally { client?.abort(); }
}

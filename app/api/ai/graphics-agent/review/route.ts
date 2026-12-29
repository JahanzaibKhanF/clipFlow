import { createProvider, selection, publicError, ProviderError } from '../../../../../src/server/ai/providers';
import { FIXES_PER_ROUND, isFreeModel, readBlind, readChecks, readProblems } from '../../../../../src/utils/ai/graphicsLoop';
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
  blind: `${SHEET} Say what you really see, not what it might be meant to be. If you cannot tell what the subject is, say so. ${ONLY_JSON} {"subject":"<what is this? what the main subject looks like>","sure":<0 to 100, how sure you are of that>,"motion":"<what changes between the frames>","unclear":"<parts that are hard to recognise, detached, or look wrong>"}`,
  // Several separate drawings in one call, to save calls.
  blindMany: `Each image is a contact sheet of 6 frames (time order: left to right, then top to bottom) of a short looping animation. The images are separate works by different artists and may show completely different things: judge each one alone, and never use one image to guess what another shows. For each, say what you really see, not what it might be meant to be. If you cannot tell what the subject is, say so. ${ONLY_JSON} {"answers":[{"image":<number>,"subject":"<what is this? what the main subject looks like>","sure":<0 to 100, how sure you are of that>,"motion":"<what changes between the frames>","unclear":"<parts that are hard to recognise, detached, or look wrong>"}]}, one entry per image, in order.`,
  review: `You are a strict art director. ${SHEET} You get the request the animation was made for. List the 3 to 5 most important VISIBLE problems that keep it from clearly and attractively showing the request, most important first. Judge recognisability, anatomy or construction, proportions, attachment of parts, pose, motion between frames, size and place in the frame. Only report what you can see in the frames. Each fix must be concrete enough for someone who cannot see the picture: name the part, where it should be relative to other parts, its rough size or angle, or how it should move. ${ONLY_JSON} {"problems":[{"part":"<body part or area>","wrong":"<what is wrong>","fix":"<how to fix it>"}]}. Use an empty list only if nothing important is wrong.`,
  compare: `Each image is a contact sheet of 6 frames (time order: left to right, then top to bottom) from a different attempt at the same request. The order of the attempts is random and means nothing. Choose the attempt that shows the request best: recognisable subject first, then correct construction, then motion. Judge only what is visible: a subject you can name only because you were told the request does not count as recognisable. ${ONLY_JSON} {"best":"<letter>","why":"<one or two sentences>"}`,
};

const MAX_BLIND = 8;
function readBlinds(v: unknown, count: number) {
  if (!Array.isArray(v)) return null;
  const list = Array.from({ length: count }, (_, i) => readBlind(v.find((a) => Number(a?.image) === i + 1) ?? {}));
  return list.every(Boolean) ? list : null;
}

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now(); let apiCalls = 0;
  let client: ReturnType<typeof createProvider> | undefined;
  try {
    const body = await request.text();
    if (body.length > MAX_BLIND * MAX_IMAGE_B64 + 20000) throw new ProviderError('input', 'Request too large.', 413);
    const { mode, reviewer, images, prompt, blind, previous } = JSON.parse(body);
    if (mode !== 'blind' && mode !== 'review' && mode !== 'compare') throw new ProviderError('input', 'Unknown review mode.', 400);
    if (!isFreeModel(reviewer)) throw new ProviderError('model', 'The reviewer must be a free OpenRouter model (its name ends in :free).', 400);
    const wanted = mode === 'compare' ? [2, 3] : mode === 'blind' ? [1, MAX_BLIND] : [1, 1];
    if (!Array.isArray(images) || images.length < wanted[0] || images.length > wanted[1] || !images.every((i) => typeof i === 'string' && i.startsWith('data:image/') && i.length <= MAX_IMAGE_B64)) throw new ProviderError('input', 'Missing or oversized contact sheet.', 400);
    if (mode !== 'blind' && (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000)) throw new ProviderError('input', 'Missing the original request.', 400);

    const chosen = selection(reviewer);
    client = createProvider(chosen.provider, AbortSignal.any([request.signal, AbortSignal.timeout(180000)]));
    await client.validate(chosen.model);
    const seen = mode === 'review' ? readBlind(blind ?? {}) : null;
    const many = mode === 'blind' && images.length > 1, asked = mode === 'review' ? (readProblems(previous) ?? []).slice(0, FIXES_PER_ROUND) : [];
    // The reviewer is not told what the writer claims to have changed, so it judges the picture only.
    const recheck = asked.length ? `\n\nThe artist was asked to fix these problems:\n${asked.map((p, i) => `${i + 1}. ${p.part}: ${p.wrong} Requested fix: ${p.fix}`).join('\n')}\nFirst check in the frames whether each one is really fixed now. Be strict: a partly fixed problem is not fixed. Add "checks":[{"n":<number>,"fixed":<true or false>,"seen":"<what the frames show now>"}] to the JSON. In "problems", list only OTHER problems.` : '';
    const parts: ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[] = [
      // A blind check never carries the request, even if a caller sends it.
      { type: 'text', text: PROMPTS[many ? 'blindMany' : mode as keyof typeof PROMPTS] + (mode === 'blind' ? '' : `\n\nRequest: ${prompt}`) + (seen ? `\n\nBefore knowing the request, you described the same frames as: ${JSON.stringify(seen)}` : '') + recheck },
      ...images.flatMap((url: string, i: number) => [...(mode === 'compare' || many ? [{ type: 'text' as const, text: many ? `Image ${i + 1}:` : `Attempt ${'ABC'[i]}:` }] : []), { type: 'image_url' as const, image_url: { url } }]),
    ];
    let raw = '', finish: { truncated: boolean; usage: { inputTokens?: number; outputTokens?: number; servedModel?: string } } | undefined;
    apiCalls++;
    for await (const chunk of client.generate({ model: chosen.model, messages: [{ role: 'user', content: parts }], maxTokens: many ? 16000 : 8000, requireParameters: false })) {
      if (chunk.type === 'delta') raw += chunk.text; else finish = chunk;
      if (raw.length > 32000) throw new ProviderError('size', 'Response exceeded 32 KB.');
    }
    if (!finish || finish.truncated) throw new ProviderError('incomplete', 'The reviewer stopped before finishing.', 502);
    const value = parseJsonObject(raw);
    const best = ['A', 'B', 'C'].slice(0, images.length).indexOf(String(value.best).trim().toUpperCase());
    const result = many ? { blinds: readBlinds(value.answers, images.length) } : mode === 'blind' ? { blind: readBlind(value) } : mode === 'review' ? { problems: readProblems(value.problems), checks: readChecks(value.checks, asked.length) } : { best: best < 0 ? null : best, why: String(value.why ?? '').slice(0, 600) };
    if (Object.values(result)[0] === null) throw new ProviderError('invalid_response', 'The reviewer answer was missing the expected fields.', 502);
    return Response.json({ ...result, apiCalls, diagnostics: { model: chosen.model, servedModel: finish.usage.servedModel, promptTokens: finish.usage.inputTokens, generatedTokens: finish.usage.outputTokens, totalMs: performance.now() - started } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    return Response.json({ error: safe.message, code: safe.code, apiCalls, ...(safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}) }, { status: safe.status });
  } finally { client?.abort(); }
}

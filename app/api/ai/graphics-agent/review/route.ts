import { createProvider, selection, publicError, ProviderError } from '../../../../../src/server/ai/providers';
import { noteDailyLimit, takeFreeSlot } from '../../../../../src/server/ai/geminiQuota';
import { FIXES_PER_ROUND, readBlind, readGood, readProblems, readRanking } from '../../../../../src/utils/ai/graphicsLoop';
import { MAX_CHANGE, MAX_IMAGE_B64, MAX_LOOK_IMAGES, freeOnly, localOnly, parseJsonObject, readOnce } from '../shared';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Dev-only, localhost-guarded. The LOOK step: a vision model that only judges pictures and never
// writes code. One provider call per request, no retry here (the loop owns the call budget).
// GENERAL guidance only: no subject-specific content.
const LOOK = 'A drawing is shown as 9 images: 8 frames in time order, evenly spaced over ONE repeat of its own movement, then one full-size frame. It is a short looping animation; the subject may also travel, which looks small within one repeat. Compare neighbouring frames to understand how each part moves.';
const LOOK_ONCE = (s: number) => `A drawing is shown as 9 images: 8 frames in time order, evenly spread from the beginning to the end of a movement that plays ONCE for ${s} seconds, then one full-size frame from the middle. About ${Math.round(s / 0.7) / 10} seconds lie between two frames, so things may move or look very different from one to the next, and the last frame does not have to look like the first: neither is a fault. Compare neighbouring frames to understand what happens.`;
const ONLY_JSON = 'Return ONLY compact JSON, no other text:';
const PROMPTS = {
  // Never told what was requested, so a drawing cannot pass just because the answer is known.
  blind: `${LOOK} Say what you really see, not what it might be meant to be. If you cannot tell what the subject is, say so. Then check how it is built, in the full-size frame and in every other frame: is any part detached from the thing it belongs to, floating beside it, outside its outline although it belongs inside, or attached in the wrong place? Report only what you clearly see. Things that are separate by nature, such as scenery or drifting particles, are not loose parts. Last, look at every main thing on its own: does it look like what it is, in shape, in colour and in surface? Ask what somebody would call it who saw only this one thing, without the rest of the picture. If that is something else, or its surface belongs to another material, or its size next to the other things is impossible in nature although it does not stand nearer to the camera, name it. A simple or stylised way of drawing is no fault. ${ONLY_JSON} {"subject":"<what is this? be as specific as the picture allows>","sure":<0 to 100, how sure you are of that>,"motion":"<what the movement looks like>","unclear":"<parts that are hard to recognise, detached, or look wrong>","loose":[{"part":"<the loose or misplaced part>","wrong":"<where it is now, and in which frames>","fix":"<where it must be, relative to the part it belongs to>"}],"unlike":[{"part":"<the thing that does not look like what it is>","wrong":"<what it looks like instead, and why: shape, colour or surface>","fix":"<the shape, colour and surface it needs>"}]}. Use an empty "loose" list if every part is where it belongs, and at most ${FIXES_PER_ROUND} entries otherwise; the same for "unlike".`,
  rank: `You are a strict art director. ${LOOK} You get several drawings made for the same request; their order is random and means nothing. Rank them from best to worst: a subject that is recognisable at once, then correct construction and joined parts, then believable movement, then beauty. Judge only what is visible: a subject you can name only because you were told the request does not count as recognisable. ${ONLY_JSON} {"ranking":["<letter of the best>","<next>"],"why":"<one or two sentences>"}. Use every letter exactly once.`,
  review: `You are a strict but fair art director. ${LOOK} You get the request it was made for. First list what is GOOD and must not be touched. Then check that every main thing looks like what it is, in shape, colour and surface. Then list at most ${FIXES_PER_ROUND} problems: the ones whose repair would improve the drawing most and can be made without redrawing the good parts. Look at every frame before you claim that something is missing or does not move, and name the frame numbers where you see the problem. Do not invent problems and do not list matters of taste. Each fix must be concrete: name the part, where it should be relative to other parts, its rough size or angle, or how it should move. ${ONLY_JSON} {"good":["<what must stay>"],"problems":[{"part":"<part or area>","wrong":"<what is wrong, and in which frames>","fix":"<how to fix it>"}]}. Use an empty problem list if nothing important is wrong.`,
  compare: `You are a strict art director. ${LOOK} You get two versions, A and B, of a drawing made for the same request; which one is newer is unknown and means nothing. Check in both: is the subject recognisable, are all parts joined and well built, is the movement believable, does it look good. Decide which is better overall, and whether the difference is clear or only slight. New damage counts more than a small gain. ${ONLY_JSON} {"better":"<A, B or same>","clearly":<true or false>,"why":"<one or two sentences>"}`,
  change: `A user asked for one change to an existing drawing. ${LOOK} You get the old version (A) and the new one (B). Compare them. ${ONLY_JSON} {"done":<true if the change is clearly visible in B>,"kept":<true if everything else stayed as it was and is still well built>,"why":"<one short sentence in simple words>"}`,
};
// Says only how the picture was made, never what it shows.
const THREE_NOTE = '\n\nThe drawing is a 3D scene filmed by a camera that may move. When it does, everything shifts together, sides turn into view, and parts cover each other for a moment: that is the camera, not a fault, and a part hidden behind another one is not missing. Judge as well: light and dark sides that give volume, shadows that touch the thing that casts them, things that float above the ground or sink into it, parts cut off by the edge of the picture, areas that are black or burnt out, and scenes that are empty or dark although nobody asked for it. Surfaces, light and some models can come from a ready-made set: their inner shape cannot be changed, so for them suggest only another place, size, direction, colour or movement, or more things around them. A surface or model that is used for the wrong thing is a fault: say what the thing needs instead.';
const SETS = { change: [2, 2], blind: [1, 1], review: [1, 1], rank: [2, 4], compare: [2, 2] };

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now(); let apiCalls = 0;
  let client: ReturnType<typeof createProvider> | undefined, picked: ReturnType<typeof selection> | undefined;
  try {
    const body = await request.text();
    if (body.length > 12_000_000) throw new ProviderError('input', 'Request too large.', 413);
    const { mode, reviewer, sets, prompt, blind, tried, change, background, dimension, restyled, once: length } = JSON.parse(body) as { once?: unknown; mode: keyof typeof PROMPTS; reviewer: unknown; sets: string[][]; prompt?: unknown; blind?: Record<string, unknown>; tried?: unknown; change?: unknown; background?: unknown; dimension?: unknown; restyled?: unknown };
    if (!Object.prototype.hasOwnProperty.call(PROMPTS, mode)) throw new ProviderError('input', 'Unknown review mode.', 400);
    const chosen = selection(typeof reviewer === 'string' ? reviewer : '');
    freeOnly(chosen.provider, chosen.model, true); picked = chosen;
    if (!Array.isArray(sets) || sets.length < SETS[mode][0] || sets.length > SETS[mode][1] || !sets.every((set) => Array.isArray(set) && set.length === MAX_LOOK_IMAGES && set.every((i) => typeof i === 'string' && i.startsWith('data:image/') && i.length <= MAX_IMAGE_B64))) throw new ProviderError('input', 'Missing or oversized frames.', 400);
    if (mode !== 'blind' && (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000)) throw new ProviderError('input', 'Missing the original request.', 400);
    if (mode === 'change' && (typeof change !== 'string' || !change.trim() || change.length > MAX_CHANGE)) throw new ProviderError('input', 'Missing the requested change.', 400);

    const once = readOnce(length), asked = once ? PROMPTS[mode].replace(LOOK, LOOK_ONCE(once)) : PROMPTS[mode];
    client = createProvider(chosen.provider, AbortSignal.any([request.signal, AbortSignal.timeout(180000 + 61000)]));
    await client.validate(chosen.model);
    const seen = mode === 'review' ? readBlind(blind ?? {}) : null, skip = mode === 'review' ? readProblems(tried) ?? [] : [];
    const parts: ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[] = [
      // A blind check never carries the request, even if a caller sends it.
      { type: 'text', text: asked + (background === 'none' ? '\n\nThe drawing is made to lie over a video, so it has no background on purpose. The plain grey behind it is not part of it; never count a missing background, ground or shadow as a problem.' : '') + (dimension === '3d' ? THREE_NOTE : '') + (mode === 'blind' ? '' : `\n\nRequest: ${prompt}`)
        + (mode === 'change' ? `\n\nChange the user asked for: ${change}` : '') + (mode === 'change' && restyled === true ? '\n\nThe user asked for a whole new style, so B was made anew: every line and surface may differ. "kept" is true if the subject, the setting and what happens are still the same.' : '')
        + (seen ? `\n\nBefore knowing the request, you described the same drawing as: ${JSON.stringify(seen)}` : '')
        + (skip.length ? `\n\nThese repairs were tried and did not make it better. Do not list them again; choose different problems:\n${skip.map((p) => `- ${p.part}: ${p.wrong}`).join('\n')}` : '') },
      ...sets.flatMap((set, s) => [
        ...(sets.length > 1 ? [{ type: 'text' as const, text: `Drawing ${'ABCD'[s]}:` }] : []),
        ...set.flatMap((url, i) => [{ type: 'text' as const, text: i < MAX_LOOK_IMAGES - 1 ? `Frame ${i + 1}` : 'Full-size frame' }, { type: 'image_url' as const, image_url: { url } }]),
      ]),
    ];
    let raw = '', finish: { truncated: boolean; usage: { inputTokens?: number; outputTokens?: number; servedModel?: string } } | undefined;
    await takeFreeSlot(chosen.provider, chosen.model, request.signal);
    apiCalls++;
    for await (const chunk of client.generate({ model: chosen.model, messages: [{ role: 'user', content: parts }], maxTokens: 16000, requireParameters: false, ...(chosen.provider === 'gemini' ? { reasoning: { effort: 'high' as const } } : {}) })) {
      if (chunk.type === 'delta') raw += chunk.text; else finish = chunk;
      if (raw.length > 32000) throw new ProviderError('size', 'Response exceeded 32 KB.');
    }
    if (!finish || finish.truncated) throw new ProviderError('incomplete', 'The reviewer stopped before finishing.', 502);
    const value = parseJsonObject(raw), why = String(value.why ?? '').slice(0, 600);
    const better = ({ A: 0, B: 1, SAME: null } as Record<string, 0 | 1 | null | undefined>)[String(value.better).trim().toUpperCase()];
    const result = mode === 'blind' ? { blind: readBlind(value) }
      : mode === 'review' ? { problems: readProblems(value.problems)?.slice(0, FIXES_PER_ROUND) ?? null, good: readGood(value.good) }
      : mode === 'rank' ? { order: readRanking(value.ranking, sets.length), why }
      : mode === 'change' ? { change: typeof value.done !== 'boolean' || typeof value.kept !== 'boolean' ? null : { done: value.done, kept: value.kept, why } }
      : { verdict: better === undefined || typeof value.clearly !== 'boolean' ? null : { better, clearly: value.clearly, why } };
    if (Object.values(result)[0] === null) throw new ProviderError('invalid_response', 'The reviewer answer was missing the expected fields.', 502);
    return Response.json({ ...result, apiCalls, diagnostics: { model: chosen.model, servedModel: finish.usage.servedModel, promptTokens: finish.usage.inputTokens, generatedTokens: finish.usage.outputTokens, totalMs: performance.now() - started } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    if (picked) noteDailyLimit(picked.provider, picked.model, safe);
    return Response.json({ error: safe.message, code: safe.code, apiCalls, ...(safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}) }, { status: safe.status });
  } finally { client?.abort(); }
}

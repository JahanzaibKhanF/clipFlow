import { createProvider, selection, publicError, ProviderError } from '../../../../../src/server/ai/providers';
import { noteDailyLimit, takeFreeSlot } from '../../../../../src/server/ai/geminiQuota';
import { FIXES_PER_ROUND, readChanges, readGood, readProblems } from '../../../../../src/utils/ai/graphicsLoop';
import { libraryNames } from '../../../../../src/utils/ai/library';
import { SHOWN } from '../../../../../src/utils/ai/libraryPrompt';
import { isThreeCode, onceSeconds } from '../../../../../src/utils/ai/generatedCanvasSandbox';
import { withLibrary, markOnce, readOnce, timed, CODE_FORMAT_3D, CODE_RULES_3D, CRAFT_3D, LIBRARY_3D, SIGNATURE_3D, CRAFT, mustBeFlat, mustBeThree, MAX_CHANGE, MAX_CODE, MAX_IMAGE_B64, HELPERS_DESCRIPTION, CODE_RULES, CODE_FORMAT, MAX_LOOK_IMAGES, WRITER_MAX_CHARS, extractCode, freeOnly, readEffort, withProgress, writerClock, writerSettings, writerTimeout } from '../shared';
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
const FIX_SYSTEM = `You wrote a Canvas 2D animation as one JavaScript function draw(ctx, t, w, h), looping every 3 seconds, on a 640 by 360 canvas. You will see the original request, your current code, and either what a reviewer found GOOD plus at most two numbered problems, or the error that stopped the code. You may also get the rendered frames: 8 in time order over one repeat of the movement, then one full-size frame.

This is a small, careful repair, not a new version. Solve only the numbered problems (or the error), completely enough that the difference is clearly visible. Everything listed as GOOD, and every part nobody criticised, must look and move exactly as before: copy that code unchanged, keep its numbers, colours and order, and do not rename, tidy or rewrite it. If the canvas is transparent around the subject, keep it so unless a background is asked for. If one part must move, check every part attached to it. Before answering, work through the coordinates at two or three moments to make sure that parts still join and nothing new is broken.

First write one line per numbered problem, saying concretely what you changed in the code:
CHANGED 1: <what you changed>
Then the complete source, changed and unchanged parts together.

${HELPERS_DESCRIPTION} ${CODE_RULES} ${CODE_FORMAT}`;
// Used when the user asks for a change to a graphic that is already on the timeline.
const CHANGE_SYSTEM = `You wrote a Canvas 2D animation as one JavaScript function draw(ctx, t, w, h), looping every 3 seconds, on a 640 by 360 canvas. You will see the original request, your current code and one change the user wants now. You may also get the rendered frames: 8 in time order over one repeat of the movement, then one full-size frame.

Make exactly that change, everywhere it applies and strongly enough that anyone sees it at once. Everything else must look and move exactly as before: copy that code unchanged, keep its numbers, colours and order, and do not rename, tidy or rewrite it. If the canvas is transparent around the subject, keep it so unless a background is asked for. If something must move differently, check every part attached to it, and keep a whole number of repeats per loop.

First write one line saying concretely what you changed in the code:
CHANGED 1: <what you changed>
Then the complete source, changed and unchanged parts together.

${HELPERS_DESCRIPTION} ${CODE_RULES} ${CODE_FORMAT}`;
// 3D drawings get the same two tasks; only what the code is and may use differs. Known from the code itself.
const as3d = (text: string) => text
  .replace('a Canvas 2D animation as one JavaScript function draw(ctx, t, w, h)', `a 3D animation with Three.js as one JavaScript function ${SIGNATURE_3D}`)
  .replace('work through the coordinates', 'work through the positions in space, also as seen from the moving camera,')
  .replace(`${HELPERS_DESCRIPTION} ${CODE_RULES} ${CODE_FORMAT}`, `${LIBRARY_3D}\nIf the current code does not use LIB, keep its own light and materials, and use LIB only for what the change or the problem needs.\n\n${CODE_RULES_3D}\n\n${CODE_FORMAT_3D}`);
const FIX_3D = as3d(FIX_SYSTEM), CHANGE_3D = as3d(CHANGE_SYSTEM);
// Used when a flat drawing is to become a 3D one.
const TO_3D = `You will see a request, the code of a flat Canvas 2D drawing made for it, one change the user wants now, and maybe its rendered frames. Build the same subject as a real 3D scene with the change applied: keep its colours, proportions, character, setting and movement, and give it true depth. If the drawing is transparent around the subject, set no background and add no ground. Write one JavaScript function with exactly this signature: ${SIGNATURE_3D}. w and h are 640 and 360.

First write one line: CHANGED 1: <what you changed>
Then the complete source.

${LIBRARY_3D}

${CRAFT_3D}

${CODE_RULES_3D}

${CODE_FORMAT_3D}`;
// And the other way: a 3D scene becomes a cartoon or another flat drawing.
const TO_2D = `You will see a request, the code of a 3D scene made for it, one change the user wants now, and maybe its rendered frames. Make the same picture again as a flat Canvas 2D drawing in the style the user asks for: keep the subject, its colours, its setting and what happens, and give it clear outlines and simple, well-chosen forms. If the scene is transparent around the subject, paint no background. Write one JavaScript function with exactly this signature: function draw(ctx, t, w, h). It draws one complete frame at time t in seconds, looping every 3 seconds, on a canvas of 640 by 360.

First write one line: CHANGED 1: <what you changed>
Then the complete source.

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

export const POST = withProgress(async (request, live) => {
  const started = performance.now(); let apiCalls = 0;
  let client: ReturnType<typeof createProvider> | undefined, picked: ReturnType<typeof selection> | undefined, clock: ReturnType<typeof writerClock> | undefined;
  // Declared outside the try block so the catch block can still report dev-only image
  // diagnostics for a request that got far enough to parse these, even if it later failed.
  let image: unknown, imageWidth: unknown, imageHeight: unknown;
  try {
    const body = await request.text();
    if (body.length > MAX_LOOK_IMAGES * MAX_IMAGE_B64) throw new ProviderError('input', 'Request too large.', 413);
    const parsedBody = JSON.parse(body);
    const { prompt, code, model, provider, maxCalls } = parsedBody;
    const runError = typeof parsedBody.runError === 'string' ? parsedBody.runError.slice(0, 1000) : '';
    const problems = (readProblems(parsedBody.problems) ?? []).slice(0, FIXES_PER_ROUND), good = readGood(parsedBody.good);
    const change = typeof parsedBody.change === 'string' ? parsedBody.change.trim() : '', textOnly = !!runError || !!change || problems.length > 0;
    const wasThree = typeof parsedBody.code === 'string' && isThreeCode(parsedBody.code), flat = wasThree && !!parsedBody.change && !parsedBody.runError && parsedBody.dimension === '2d', three = !flat && (wasThree || parsedBody.dimension === '3d');
    // How long the movement is: as before, unless the request says something else.
    const wasOnce = typeof parsedBody.code === 'string' ? onceSeconds(parsedBody.code) : undefined, once = (readOnce(parsedBody.once) ?? wasOnce) || undefined;
    if (change.length > MAX_CHANGE) throw new ProviderError('input', `Describe the change in at most ${MAX_CHANGE} characters.`, 400);
    image = parsedBody.image; imageWidth = parsedBody.imageWidth; imageHeight = parsedBody.imageHeight;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    if (typeof code !== 'string' || !code.trim()) throw new ProviderError('input', 'Missing current code to refine.', 400);
    if (code.length > MAX_CODE) throw new ProviderError('size', `Current code exceeded the ${MAX_CODE}-character limit.`, 413);
    if (!textOnly && (typeof image !== 'string' || !image.startsWith('data:image/'))) throw new ProviderError('input', 'Missing a rendered contact-sheet image.', 400);
    if (!textOnly && (image as string).length > MAX_IMAGE_B64) throw new ProviderError('size', `Contact-sheet image exceeded the ${MAX_IMAGE_B64}-character limit.`, 413);
    const imageUrl = image as string; // narrowed const, safe to capture in the closure below

    const chosen = selection(model, provider);
    clock = writerClock(live);
    const signal = AbortSignal.any([live.signal, AbortSignal.timeout(textOnly ? writerTimeout(chosen.provider) : 180000)]);
    freeOnly(chosen.provider, chosen.model, textOnly); picked = chosen;
    // Of the free writers, only Gemini also accepts pictures.
    const frames: string[] = textOnly && chosen.provider === 'gemini' && Array.isArray(parsedBody.images) ? parsedBody.images.slice(0, MAX_LOOK_IMAGES) : [];
    if (!frames.every((f) => typeof f === 'string' && f.startsWith('data:image/') && f.length <= MAX_IMAGE_B64)) throw new ProviderError('input', 'Unusable or oversized frames.', 400);
    client = createProvider(chosen.provider, signal);
    await client.validate(chosen.model);

    const task = `Original request: ${prompt}\n\nCurrent code:\n${markOnce(code)}\n\n${[change && `Change the user wants now: ${change}`, textOnly && once !== wasOnce && (once ? `The movement must now play once from a beginning to an end, over ${once} seconds. The current code ${wasOnce ? `plays once over ${wasOnce} seconds` : 'repeats every 3 seconds'}: plan its movement anew for the new length.` : `The movement must now repeat every 3 seconds without a visible seam. The current code plays once over ${wasOnce} seconds: plan its movement anew.`), runError && `The code did not run. Error: ${runError}`, good.length && `GOOD, must stay as it is:\n${good.map((g) => `- ${g}`).join('\n')}`, problems.length && `Problems to solve:\n${problems.map((p, i) => `${i + 1}. ${p.part}: ${p.wrong} Fix: ${p.fix}`).join('\n')}`].filter(Boolean).join('\n\n')}`;
    // A scene that is there already names its models itself.
    const models = wasThree ? libraryNames(code).map((n) => SHOWN[n] ?? n) : undefined, fitting = (text: string) => timed(three ? withLibrary(text, models, `${prompt} ${change}`) : text, once);
    const attempt = async () => {
      await takeFreeSlot(chosen.provider, chosen.model, live.signal);
      apiCalls++; clock!.sent();
      const response = client!.generate(textOnly ? {
        model: chosen.model, ...writerSettings(chosen.provider, readEffort(parsedBody.effort)), onProgress: clock!.onProgress,
        messages: [{ role: 'system', content: fitting(change && !runError ? (flat ? TO_2D : wasThree ? CHANGE_3D : three ? TO_3D : CHANGE_SYSTEM) : three ? FIX_3D : FIX_SYSTEM) }, { role: 'user', content: frames.length ? [{ type: 'text', text: task }, ...frames.map((url) => ({ type: 'image_url' as const, image_url: { url } }))] : task }],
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
    if (textOnly) { const { code: fixed, before } = extractCode(result.raw); if (three) mustBeThree(fixed); else if (flat) mustBeFlat(fixed); changes = readChanges(before, change ? 1 : problems.length); parsed = { critique: '', satisfied: false, code: fixed }; }
    else try { parsed = JSON.parse(result.raw); } catch { throw new ProviderError('invalid_response', 'The assistant did not return valid JSON.', 502); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ProviderError('invalid_response', 'The assistant response was not a JSON object.', 502);
    const { critique, satisfied, code: nextCode } = parsed as Record<string, unknown>;
    if (typeof critique !== 'string' || typeof satisfied !== 'boolean' || typeof nextCode !== 'string') throw new ProviderError('invalid_response', 'The assistant response did not include critique, satisfied and code.', 502);
    if (!nextCode.trim()) throw new ProviderError('empty', 'The assistant returned empty code.', 502);
    if (nextCode.length > MAX_CODE) throw new ProviderError('size', `Generated code exceeded the ${MAX_CODE}-character limit.`, 413);

    const debugImage = debugImageInfo(image, imageWidth, imageHeight);
    return Response.json({
      critique, satisfied, code: textOnly ? markOnce(nextCode, once) : nextCode, ...(changes ? { changes } : {}), apiCalls, diagnostics: {
        provider: chosen.provider, model: chosen.model, retried,
        promptChars: SYSTEM.length + prompt.length,
        ...result.usage, ...clock.times(), totalMs: performance.now() - started,
        promptTokens: result.usage.inputTokens, generatedTokens: result.usage.outputTokens,
        ...(debugImage ? { debugImage } : {}),
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    if (picked) noteDailyLimit(picked.provider, picked.model, safe);
    const dev = process.env.NODE_ENV === 'development';
    const debugImage = debugImageInfo(image, imageWidth, imageHeight);
    return Response.json({
      error: safe.message, code: safe.code, apiCalls, ...clock?.times(), totalMs: performance.now() - started,
      // Dev-only, never present in production or for any other route — a SAFE subset of the
      // upstream error body (see DebugUpstream in providers.ts), plus the image diagnostics
      // above. Never keys, headers, the request body, or any image bytes.
      ...(dev && safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}),
      ...(debugImage ? { debugImage } : {}),
    }, { status: safe.status });
  } finally { client?.abort(); }
});

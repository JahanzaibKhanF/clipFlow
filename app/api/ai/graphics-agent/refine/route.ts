import { ProviderError } from '../../../../../src/server/ai/providers';
import { askJson, errorResponse } from '../ask';
import { PlanError, describePlan, validatePlan } from '../plan';
import { MAX_CODE, MAX_IMAGE_B64, HELPERS_DESCRIPTION, CODE_RULES, DRAWING_RULES, localOnly, repairCode } from '../shared';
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

If you revise the code, follow the drawing plan when one is given. ${DRAWING_RULES}

${HELPERS_DESCRIPTION} ${CODE_RULES} No prose outside the JSON object.`;
// The text-only alternative, for when no upstream accepts the image. The numbers come from
// app/experiments/graphics-agent/measure.ts, so the prompt says plainly that they are
// measurements and that the model has not seen the picture.
const MEASURED_SYSTEM = `You are improving a Canvas 2D animation written in JavaScript, looping every 3 seconds. You can NOT see the picture. You are given the original request, the drawing plan, the current code, and measurements a program took from the rendered frames.

First fix every listed problem; if the code failed to run, fix that error. Then read the code against the plan as an illustrator would: find parts that are missing, crude (bare ellipses or rectangles standing in for a real outline), in the wrong place, wrongly proportioned or facing the wrong way, and redraw them. Keep what already works.

Return ONLY compact JSON: {"code":"<complete revised source>","critique":"<one sentence on what you changed>"}. "code" is required and holds all three functions in full, never a fragment or a description of the changes.

${DRAWING_RULES}

${HELPERS_DESCRIPTION} ${CODE_RULES} No prose outside the JSON object.`;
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
  const started = performance.now(), calls = { used: 0 };
  // Declared outside the try block so a failed request can still report image diagnostics.
  let image: unknown, imageWidth: unknown, imageHeight: unknown;
  try {
    const body = await request.text();
    if (body.length > 420000) throw new ProviderError('input', 'Request too large.', 413);
    const parsedBody = JSON.parse(body);
    const { prompt, code, model, provider, plan, measurements, maxCalls } = parsedBody;
    image = parsedBody.image; imageWidth = parsedBody.imageWidth; imageHeight = parsedBody.imageHeight;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    if (typeof code !== 'string' || !code.trim()) throw new ProviderError('input', 'Missing current code to refine.', 400);
    if (code.length > MAX_CODE) throw new ProviderError('size', `Current code exceeded the ${MAX_CODE}-character limit.`, 413);
    const measured = measurements !== undefined;
    if (measured) {
      if (typeof measurements !== 'string' || !measurements.trim() || measurements.length > 3000) throw new ProviderError('input', 'Invalid frame measurements.', 400);
    } else {
      if (typeof image !== 'string' || !image.startsWith('data:image/')) throw new ProviderError('input', 'Missing a rendered contact-sheet image.', 400);
      if (image.length > MAX_IMAGE_B64) throw new ProviderError('size', `Contact-sheet image exceeded the ${MAX_IMAGE_B64}-character limit.`, 413);
    }
    let planText = '';
    if (plan !== undefined) try { planText = `\n\nDrawing plan:\n${describePlan(validatePlan(plan))}`; } catch (e) { throw e instanceof PlanError ? new ProviderError('input', e.message, 400) : e; }
    const text = `Original request: ${prompt}${planText}\n\nCurrent code:\n${code}`;
    const answer = await askJson(request, model, provider, measured
      ? { messages: [{ role: 'system', content: MEASURED_SYSTEM }, { role: 'user', content: `${text}\n\nMeasured from the rendered frames:\n${measurements}` }], schema: { type: 'object', additionalProperties: false, required: ['code', 'critique'], properties: { code: { type: 'string' }, critique: { type: 'string' } } } }
      // No schema with an image: see the comment above SYSTEM.
      : { messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: image as string } }] }], requireParameters: false },
    maxCalls, calls);
    const nextCode = typeof answer.value.code === 'string' ? repairCode(answer.value.code) : undefined;
    // A measured round is never "satisfied" (the model saw nothing) and can do without a critique.
    const critique = answer.value.critique ?? (measured ? '' : undefined), satisfied = measured ? false : answer.value.satisfied;
    if (typeof critique !== 'string' || typeof satisfied !== 'boolean' || typeof nextCode !== 'string') throw new ProviderError('invalid_response', `The assistant response did not include ${measured ? 'code' : 'critique, satisfied and code'}. It had: ${Object.keys(answer.value).map((k) => k.replace(/[^\w-]/g, '').slice(0, 20)).slice(0, 6).join(', ') || 'nothing'}.`, 502);
    if (!nextCode.trim()) throw new ProviderError('empty', 'The assistant returned empty code.', 502);
    if (nextCode.length > MAX_CODE) throw new ProviderError('size', `Generated code exceeded the ${MAX_CODE}-character limit.`, 413);
    const debugImage = debugImageInfo(image, imageWidth, imageHeight);
    return Response.json({
      critique, satisfied, code: nextCode, feedback: measured ? 'measured' : 'image', apiCalls: calls.used, diagnostics: {
        step: measured ? 'measured fix' : 'image review', provider: answer.provider, model: answer.model, retried: answer.retried,
        promptChars: (measured ? MEASURED_SYSTEM : SYSTEM).length + text.length,
        ...answer.usage, totalMs: performance.now() - started,
        promptTokens: answer.usage.inputTokens, generatedTokens: answer.usage.outputTokens,
        ...(debugImage ? { debugImage } : {}),
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const debugImage = debugImageInfo(image, imageWidth, imageHeight);
    return errorResponse(error, started, calls, debugImage ? { debugImage } : {});
  }
}

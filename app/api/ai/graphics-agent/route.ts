import { ProviderError } from '../../../../src/server/ai/providers';
import { askJson, errorResponse } from './ask';
import { PlanError, describePlan, validatePlan } from './plan';
import { MAX_CODE, DEFAULT_MODEL, HELPERS_DESCRIPTION, CODE_RULES, DRAWING_RULES, localOnly, repairCode } from './shared';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Dev-only, localhost-guarded experiment, same pattern as /api/ai/svg-experiment and
// /api/ai/procedural. Asks the model for ONE Canvas-2D drawing function as JSON; the
// returned code is only ever executed client-side, inside the sandbox described in
// docs/ai-audit/prototypes/graphics-agent-prototype.html — this route never runs it.
//
// GENERAL guidance only — no subject-specific content. The same prompt applies to every
// request regardless of what's being drawn.
const SYSTEM = `Return ONLY compact JSON: {"code":"<source>"}. "code" is complete JavaScript source defining a function draw with exactly this signature: function draw(ctx, t, w, h) { ... }. ctx is a Canvas 2D rendering context; t is the current time in seconds, looping every 3 seconds (0 <= t < 3); w and h are the canvas width and height in pixels.

You are an expert vector illustrator. You are given a drawing plan with positions already worked out in pixels; follow it, and refine the outlines so the result looks like the real thing rather than a diagram.

${DRAWING_RULES}

${HELPERS_DESCRIPTION} ${CODE_RULES} No prose, no markdown fences, no comments about what you are doing — return only the JSON object.`;
const SCHEMA = { type: 'object', additionalProperties: false, required: ['code'], properties: { code: { type: 'string' } } };

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now(), calls = { used: 0 };
  try {
    const body = await request.text();
    if (body.length > 20000) throw new ProviderError('input', 'Request too large.', 413);
    const { prompt, model, provider, plan, maxCalls } = JSON.parse(body);
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    let planText = '';
    // Re-validated: the plan comes back from the browser, so it is untrusted input here.
    if (plan !== undefined) try { planText = `\n\nDrawing plan:\n${describePlan(validatePlan(plan))}`; } catch (e) { throw e instanceof PlanError ? new ProviderError('input', e.message, 400) : e; }
    const answer = await askJson(request, model, provider, { messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt + planText }], schema: SCHEMA }, maxCalls, calls);
    if (typeof answer.value.code !== 'string') throw new ProviderError('invalid_response', 'The assistant response did not include code.', 502);
    const code = repairCode(answer.value.code);
    if (!code.trim()) throw new ProviderError('empty', 'The assistant returned empty code.', 502);
    if (code.length > MAX_CODE) throw new ProviderError('size', `Generated code exceeded the ${MAX_CODE}-character limit.`, 413);
    return Response.json({
      code, apiCalls: calls.used, diagnostics: {
        step: 'code', provider: answer.provider, model: answer.model, retried: answer.retried,
        promptChars: SYSTEM.length + prompt.length + planText.length, schemaChars: JSON.stringify(SCHEMA).length,
        ...answer.usage, totalMs: performance.now() - started,
        promptTokens: answer.usage.inputTokens, generatedTokens: answer.usage.outputTokens,
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return errorResponse(error, started, calls); }
}

export async function GET(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  return Response.json({ defaultModel: DEFAULT_MODEL });
}

import { ProviderError } from '../../../../../src/server/ai/providers';
import { askJson, errorResponse } from '../ask';
import { PLAN_SCHEMA, PlanError, validatePlan, type Plan } from '../plan';
import { localOnly } from '../shared';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Step 1 of a generation: decide what to draw before writing code. Dev-only and
// localhost-guarded like the other two routes. General guidance only, no subject content.
const SYSTEM = `You plan a flat cartoon illustration that will be animated in a 640x360 frame with a 3 second loop. Return ONLY compact JSON describing ONE subject.

Think like an illustrator: what does this subject look like in silhouette, and which 3-6 features make a viewer name it instantly? Choose the view that shows those features best (usually side view for anything that travels). Exaggerate the distinctive features.

"parts": 4 to 14 parts covering the main mass, every recognisable feature, and face or surface details. Pairs of limbs, wheels or wings are separate parts with unique names. x and y are the CENTRE of the part and w and h its size, all as fractions 0..1 of the subject's bounding box: x=0 left, x=1 right, y=0 TOP, y=1 BOTTOM. Use realistic proportions, and place things where they really are relative to the direction the subject faces: if it faces right, its front end is near x=1. "attachedTo" names the part it joins; exactly one part, the main mass, has null. Attached parts must overlap their parent, but fins, wings, limbs, tails, ears and wheels must stick out of it so they show in the silhouette: the main mass must not fill the whole box. "shape" is a short description of the outline. "motion" says how that part moves in the loop.

Include EVERY limb, wheel or wing visible from the chosen view, in its real number, those on the far side too, shifted slightly sideways and listed first in layerOrder. Spread them along the body to where each really joins it, for example one pair near the front end and one near the rear end, never all at one spot. Every entry in "features" must also exist as a part, small ones on the head or surface included. "kind" is the mechanism: "limb" for a leg that steps (its box runs from the joint at the top to the foot at the bottom), "spin" for something that turns around its own centre, "flap" for something that swings around where it is attached, such as a wing, tail or fin, "fixed" for everything else. "phase" 0..1 puts repeated parts out of step. "bodyMotion" is what the whole subject does: "bob" with its stride, "bounce" only if it leaves the ground completely each time like a thrown toy, "hover" in the air or in water, or "none" for anything that rolls or slides along. "support" is "ground" if it stands, runs, rolls or lands on a surface and "none" if it flies, swims or floats. "front" is the name of the part at its very front, the end that leads when it moves; that part's x must be near 1 when facing right and near 0 when facing left. "cycles" is how many times the motion repeats in the 3 second loop: about 5-6 for running, 3 for walking or swimming, 2-3 for bouncing, 12 or more for fast wings, 2-4 for wheels. Shadows, ground and speed lines are NOT parts; mention them in the background.

"facing" and "travel" must agree: things move the way they face. "heightFraction" is the subject's height as a fraction of the frame: 0.4 to 0.6 (about 0.35 for something that bounces, so it has room) unless the request asks for another size. "aspect" is the subject's width divided by its height. "layerOrder" lists all part names from back to front. All colours are #rrggbb; the main mass must contrast strongly with the background colours, and neighbouring parts must differ from each other.`;

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now(), calls = { used: 0 };
  try {
    const body = await request.text();
    if (body.length > 4000) throw new ProviderError('input', 'Request too large.', 413);
    const { prompt, model, provider, maxCalls } = JSON.parse(body);
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    const answer = await askJson(request, model, provider, { messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], schema: PLAN_SCHEMA }, maxCalls, calls);
    let plan: Plan;
    try { plan = validatePlan(answer.value); } catch (e) { throw e instanceof PlanError ? new ProviderError('invalid_response', e.message, 502) : e; }
    return Response.json({ plan, apiCalls: calls.used, diagnostics: { step: 'plan', provider: answer.provider, model: answer.model, retried: answer.retried, ...answer.usage, totalMs: performance.now() - started } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return errorResponse(error, started, calls); }
}

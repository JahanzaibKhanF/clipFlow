// Shared by both /api/ai/graphics-agent and /api/ai/graphics-agent/refine, so their
// system prompts and limits stay in sync rather than drifting apart.
export const MAX_CODE = 20000;
export const MAX_IMAGE_B64 = 300000;
export const DEFAULT_MODEL = 'openrouter::nvidia/nemotron-3.5-super-vl:free';

// Describes the generic (no subject-specific content) helper functions injected into the
// sandbox's global scope by app/experiments/graphics-agent/sandbox.ts — kept here as plain
// text so both routes' system prompts describe the exact same API without duplicating it.
export const HELPERS_DESCRIPTION = 'You may call these helper functions, already defined in scope, in addition to the standard Canvas 2D API. Points are always written as [x, y] pairs, for example [[-20, 0], [0, -12], [20, 0]]. phase(t, period) returns a 0..1 repeating fraction of t through period; fillEllipse(ctx, cx, cy, rx, ry, rotation) fills an ellipse; roundedLimb(ctx, x1, y1, x2, y2, width) fills a rounded capsule between two points, useful for limbs or thick lines; smoothPath(ctx, points, closed) builds a smooth curved path near an array of points (call ctx.fill() or ctx.stroke() yourself afterward); paintShape(ctx, points, color, lineColor) is the main drawing tool: it FILLS a smooth closed shape passing through every point, shaded lighter at the top and darker at the bottom from one #rrggbb colour, and outlines it in lineColor (null for no outline); paintPolygon(ctx, points, radius, color, lineColor) does the same with straight edges and corners rounded by radius, for manufactured or angular things; paintEllipse(ctx, cx, cy, rx, ry, rotation, color, lineColor) does the same for an ellipse; smoothShape(ctx, points) only builds that closed path, so you must then call ctx.fill(); taperedLimb(ctx, x1, y1, x2, y2, w1, w2) fills a rounded limb going from width w1 to w2; jointedLimb(ctx, x, y, angle1, len1, bend, len2, w1, w2) fills a two-segment tapered limb from (x,y), where angle 0 points straight down and positive angles swing toward +x, bend is added at the joint, and returns {jointX, jointY, endX, endY, angle}; linearFill(ctx, x1, y1, x2, y2, colors) and radialFill(ctx, x, y, r, colors) return a gradient for ctx.fillStyle; softShadow(ctx, cx, cy, rx, ry, alpha) draws a blurry dark ellipse, for the ground under something; outline(ctx, color, width) strokes the current path with round joins; ease(u) eases 0..1; gait(t, period, offset) returns one leg of a walk or run cycle as {swing: -1 back..1 forward, lift: 0..1 off the ground}, with offset 0..1 to put legs out of step. Periods must divide 3 exactly (3, 1.5, 1, 0.75, 0.6, 0.5).';

export const CODE_RULES = 'Never define a function with the same name as a helper. Only use ctx, the helpers above, and plain JavaScript math/logic — never the DOM, window, network, timers, workers, imports or eval. Write plain, short statements and check that every object literal has keys and every bracket closes. The animation must loop seamlessly: draw(ctx,0,w,h) and draw(ctx,3,w,h) must look identical.';

// The same drawing rules for the first drawing and every later round.
export const DRAWING_RULES = `Define THREE functions: drawBackground(ctx, t, w, h) paints the whole frame; drawSubject(ctx, t, w, h) paints ONLY the subject, never scenery, shadows, dust or speed lines; draw(ctx, t, w, h) calls drawBackground, then paints any ground shadow, then calls drawSubject, then paints any foreground effects.

When a plan is given, start from its drawSubject skeleton. Keep every translate, rotate, gait and jointedLimb line, the part order and the cx, cy line exactly as they are, and never scale or squash the subject yourself. Turning parts stay round. Your work is the outlines: replace each stand-in paintEllipse with one call around the same centre and filling the same box, either paintShape with 8 or more points for organic outlines or paintPolygon for built things with edges, following the real silhouette of that part as seen from the planned view. Keep parts that really are round as ellipses. Then add the small details that make the subject recognisable, inside the save/restore of the part they belong to so they move with it, and within that part's box so nothing floats beside it. Every feature listed as "must be recognisable by" has to be clearly visible in what you draw. Without a plan, use the same structure: ctx.save(), translate to the subject centre, draw each part relative to it, back to front, ctx.restore().

Every part must overlap the part it is attached to by several pixels in every frame; move a limb by rotating it around its attachment point, never by sliding it away. Draw far-side limbs in a darker shade. Keep the subject large (about 40-60% of frame height unless the request asks otherwise), completely inside the frame at all times, and facing the way it moves. If it travels, keep it near the middle of the frame and scroll the scenery the opposite way, with offsets that wrap so the loop has no jump; use t for the subject's own body motion.`;

/**
 * Repairs two slips that are never valid JavaScript and have one possible meaning: a keyless
 * point `{-3,4}` and a colour argument without quotes, `(0.5,#a8d8ff)`. Text only; the result
 * still runs nowhere but the sandbox.
 */
export const repairCode = (code: string) => code
  .replace(/\{\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*\}/g, '{x:$1,y:$2}')
  .replace(/([(,[:=]\s*)(#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3}))(?=\s*[,)\];}])/gi, "$1'$2'");

export function localOnly(request: Request) {
  if (process.env.NODE_ENV !== 'development') return new Response('Local AI is available in development only.', { status: 404 });
  const url = new URL(request.url), origin = request.headers.get('origin');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || (origin && origin !== url.origin)) return new Response('Open the experiment on localhost to use local AI.', { status: 403 });
}

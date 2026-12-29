// Shared by both /api/ai/graphics-agent and /api/ai/graphics-agent/refine, so their
// system prompts and limits stay in sync rather than drifting apart.
import { ProviderError } from '../../../../src/server/ai/providers';

export const MAX_CODE = 20000;
export const MAX_IMAGE_B64 = 300000;
export const DEFAULT_MODEL = 'openrouter::nvidia/nemotron-3.5-super-vl:free';

// Describes the generic (no subject-specific content) helper functions injected into the
// sandbox's global scope by app/experiments/graphics-agent/sandbox.ts — kept here as plain
// text so both routes' system prompts describe the exact same API without duplicating it.
export const HELPERS_DESCRIPTION = 'You may call these helper functions, already defined in scope, in addition to the standard Canvas 2D API: phase(t, period) returns a 0..1 repeating fraction of t through period; fillEllipse(ctx, cx, cy, rx, ry, rotation) fills an ellipse; roundedLimb(ctx, x1, y1, x2, y2, width) fills a rounded capsule between two points, useful for limbs or thick lines; smoothPath(ctx, points, closed) builds a smooth curved path through an array of {x,y} points (call ctx.fill() or ctx.stroke() yourself afterward).';

export const CODE_RULES = 'Only use ctx, the helpers above, and plain JavaScript math/logic — never the DOM, window, network, timers, workers, imports or eval. The animation must loop seamlessly: draw(ctx,0,w,h) and draw(ctx,3,w,h) must look identical.';

/** The model's whole answer as one JSON object. A ```json fence around all of it is unwrapped. */
export function parseJsonObject(raw: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1')); } catch { throw new ProviderError('invalid_response', 'The assistant did not return valid JSON.', 502); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProviderError('invalid_response', 'The assistant response was not a JSON object.', 502);
  return value as Record<string, unknown>;
}

export function localOnly(request: Request) {
  if (process.env.NODE_ENV !== 'development') return new Response('Local AI is available in development only.', { status: 404 });
  const url = new URL(request.url), origin = request.headers.get('origin');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || (origin && origin !== url.origin)) return new Response('Open the experiment on localhost to use local AI.', { status: 403 });
}

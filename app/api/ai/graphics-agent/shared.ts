// Shared by both /api/ai/graphics-agent and /api/ai/graphics-agent/refine, so their
// system prompts and limits stay in sync rather than drifting apart.
import { ProviderError } from '../../../../src/server/ai/providers';
import { isThreeCode, onceLength, markOnce } from '../../../../src/utils/ai/generatedCanvasSandbox';
import { LIBRARY_3D, MODEL_NAMES, library3d } from '../../../../src/utils/ai/libraryPrompt';
import { FREE_WRITERS, isFreeModel } from '../../../../src/utils/ai/graphicsLoop';

export const MAX_CODE = 60000;
/** Longest "make it ..." request for an existing graphic. */
export const MAX_CHANGE = 500;
export const MAX_IMAGE_B64 = 300000;
/** 8 frames over one repeat of the movement plus one full-size frame. */
export const MAX_LOOK_IMAGES = 9;
export const DEFAULT_MODEL = FREE_WRITERS[0];

// Describes the generic (no subject-specific content) helper functions injected into the
// sandbox's global scope by app/experiments/graphics-agent/sandbox.ts — kept here as plain
// text so both routes' system prompts describe the exact same API without duplicating it.
export const HELPERS_DESCRIPTION = 'You may call these helper functions, already defined in scope, in addition to the standard Canvas 2D API: phase(t, period) returns a 0..1 repeating fraction of t through period; fillEllipse(ctx, cx, cy, rx, ry, rotation) fills an ellipse; roundedLimb(ctx, x1, y1, x2, y2, width) fills a rounded capsule between two points, useful for limbs or thick lines; smoothPath(ctx, points, closed) builds a smooth curved path through an array of {x,y} points (call ctx.fill() or ctx.stroke() yourself afterward).';

export const CODE_RULES = 'Only use ctx, the helpers above, and plain JavaScript math/logic — never the DOM, window, network, timers, workers, imports or eval. The animation must loop seamlessly: draw(ctx,0,w,h) and draw(ctx,3,w,h) must look identical.';

// What a writer gets. The first version forced JSON, asked for compact code, turned reasoning
// off and allowed 12000 tokens and 180 s; drawings came back as ~1 KB of code. This is only for
// the dev-only graphics experiment: the Director's own deadline is separate and unchanged.
// Gemini may take longer. The extra minute covers waiting for a free per-minute slot.
export const WRITER_MAX_CHARS = 100000, writerTimeout = (provider: string) => (provider === 'gemini' ? 600000 : 300000) + 61000;
/** How long the writer may think. `low` is for people who are waiting; `medium` is the default. */
export type Effort = 'low' | 'medium';
export const readEffort = (v: unknown): Effort => (v === 'low' ? 'low' : 'medium');
export const writerSettings = (provider: string, effort: Effort = 'medium') => provider === 'openrouter'
  // Reasoning is on but bounded: unbounded, three of three models thought for 5 minutes and wrote nothing.
  ? { maxTokens: 32000, reasoning: { max_tokens: 4000 }, requireParameters: false, stream: true }
  // Thinking counts towards Gemini's output limit; its models allow 65536.
  : provider === 'gemini' ? { maxTokens: 60000, reasoning: { effort }, stream: true }
  : { maxTokens: 12000, contextSize: 16384 };

// GENERAL craft advice only: nothing here may name or describe a particular subject.
export const CRAFT = `Work like an illustrator and animator.
1. Plan the form first, in short notes: viewpoint, silhouette, the main masses and their proportions, where parts join, the key poses. Work out real coordinates. y grows downwards.
2. Silhouette: the subject must be recognisable from its outline alone. Get the features that identify it right before adding detail.
3. Build organic forms from smooth curves (bezier or smooth paths) that flow into each other, not from boxes, loose ovals or stick lines. Parts overlap where they join. Every long tapering part (tail, limb, neck, stem and the like) is ONE smooth shape: take points along its curved centre line, step out to both sides by a width that shrinks evenly towards the tip, and fill that single outline, never a row of capsules or circles whose joints show. Bands or patterns on top follow the same curve.
4. Things that bend have joints: compute each joint from the one before it, then draw one continuous outline through them, rounded at the bends. Give near and far parts different phases and slightly different tones.
5. Motion: give the pose itself a cycle that fits the kind of movement, with weight and follow-through, instead of sliding a fixed picture. Repeat the cycle a whole number of times per loop.
6. Attachment: every part belongs to a body. Draw it in the same coordinate system and inside the same transform (between the same save and restore) as that body, and compute its position from the body's own points, never from separate canvas coordinates. Parts that lie on a surface stay inside its outline. Check two or three moments with real numbers.
7. Contact: whatever rests on a surface touches it. Derive its position from the surface and add a soft contact shadow.
8. Light: one light direction, a lighter and a darker tone or gradient on the main forms, small highlights where they help.
9. Size: the subject is the star and takes up roughly half of the frame height, drawn in its own coordinate system. Other things have natural sizes compared with it; what is nearer looks larger. The background is simpler and lower in contrast.`;

/** For a graphic that will lie over the user's own video. */
export const NO_BACKGROUND = 'IMPORTANT, this overrides anything above about backgrounds and settings: draw ONLY the subject and what belongs directly to it. The rest of the canvas must stay fully transparent, because the graphic is placed over a video: no sky, ground, scenery, backdrop, frame, vignette or fill over the whole canvas, and no shadow on a floor that is not there. Do not clear or paint the canvas first. The subject must stand out on both dark and light pictures, for example with a thin darker contour and a light rim.';

/** 3D drawings: what the code may use and must return. The limits are those of threeSandbox.ts; breaking them is an error the writer gets back. */
export const SIGNATURE_3D = 'function build(THREE, w, h, LIB) { ... return { scene, camera, update }; }';
export const CODE_RULES_3D = `Rules of the 3D runtime:
- THREE is the core Three.js library (release 188): no add-ons, no file loaders. The renderer exists already (sRGB, ACES tone mapping, antialiasing, soft shadows): never create one, never render yourself.
- build runs once and makes geometry, materials, textures and lights. It returns { scene, camera, update }. update(t) gets the time in seconds, 0 <= t < 3, and only sets positions, rotations, scales, colours, intensities and the camera, each computed from t alone: never add to an earlier value, keep no state, create and remove nothing.
- The movement loops seamlessly: update(0) and update(3) must give the same picture. Build every movement from whole repeats of Math.PI * 2 * t / 3.
- Only THREE, LIB and plain JavaScript: no DOM, network, timers, workers, imports or eval. Math.random gives the same numbers every time.
- Your own textures: paint a new OffscreenCanvas(1024, 1024), then new THREE.CanvasTexture(canvas), with colorSpace = THREE.SRGBColorSpace for colours. At most 32 textures, up to 2048 px.
- Limits: 300000 triangles in all, copies counted; 3000 objects; 8 lights, 3 of them with castShadow; shadow maps up to 2048. InstancedMesh for many equal things. No Points or Line objects, use small meshes or thin tubes.`;
export { LIBRARY_3D };
/** The instructions with only the library items that can matter: `chosen` by the planner or used in the code, and what the words name. */
export const withLibrary = (text: string, chosen: unknown, words: string) => (Array.isArray(chosen) ? text.replace(LIBRARY_3D, () => library3d(chosen.filter((n) => MODEL_NAMES.includes(n)).slice(0, 12), words)) : text);

// GENERAL craft advice only: nothing here may name or describe a particular subject.
export const CRAFT_3D = `Work like a sculptor, a lighting artist and a camera operator.
1. Plan once, in short notes: real proportions in metres, where parts join, what stands where, the path of the camera. y points up, the ground is y = 0.
2. Natural sizes: every thing has the size it has in reality, also compared with the others. Something small is shown large by bringing it nearer to the camera, never by making it bigger. Only the request can ask for another size.
3. Form: what you build yourself must be recognisable from its outline, from every side the camera shows. LatheGeometry for turned forms, ExtrudeGeometry with a bevel for flat outlines, TubeGeometry along a CatmullRomCurve3 for long bent parts, spheres with moved vertices for organic forms, 32 or more segments on curves. Plain boxes and spheres alone look like a toy kit.
4. Parts of one thing belong into one THREE.Group and overlap where they join. Joints are nested groups that turn around their own origin. Whatever rests on a surface touches it: compute its height from its own size.
5. Your own materials: MeshStandardMaterial or MeshPhysicalMaterial, told apart at one glance by lightness and gloss: paint and varnish roughness 0.25 to 0.5; bare metal metalness 1, roughness 0.15 to 0.4; rough or natural materials 0.85 to 1. Glass and window panes seen from outside are dark and reflective: opaque, in a nearly black colour (about '#0a0f14'), roughness 0.05, clearcoat 1; transparent only where something behind it matters. No washed-out surfaces: deep, rich base colours instead of more light; large pale surfaces at most about '#c8c8c8'.
6. Light: LIB.environment is the whole light; castShadow and receiveShadow on everything solid. A PointLight or SpotLight (50 to 300) only for lamps and accents. Nothing important is black or burnt out.
7. Camera: PerspectiveCamera, 30 to 45 degrees, lookAt the subject in every frame. If it moves, it moves on one smooth closed path at an even or gently changing speed, never through an object or below the ground, and the subject stays completely in view.
8. What matters is seen at once: the subject fills roughly half of the frame height. EVERYTHING else that the request names is in view too, also small things: near the camera, at least a seventh of the frame height, uncovered, showing its typical outline, in another lightness or colour than what is right behind it. Place these first and check each one from the camera: its size from distance and field of view, and a free line of sight. Then put scenery into the places that are left.
9. Setting: no empty and no dark scenes unless the request asks for one. Three depths: something near the camera at the edge, the subject, and things that belong there far into the distance. The ground is the one such a place really has, with what usually lies and grows on it, and reaches beyond the picture. The air is clear unless the request says otherwise. Everything else is calmer than the subject.`;

export const NO_BACKGROUND_3D = 'IMPORTANT, this overrides anything above about backgrounds and settings: the graphic is placed over a video, so everything around the subject must stay transparent. Use LIB.environment(scene, name, { background: false }) for the light, do not set scene.background or fog, and add no ground, walls, sky, scenery or backdrop. Light, reflections and shadows of the subject on itself stay. The subject must stand out on both dark and light pictures, for example with a light rim.';

export const CODE_FORMAT_3D = 'Write compact code, because somebody is waiting: helper functions and arrays instead of repeated lines, short names, no comments, nothing that nobody can see, and no second draft. Save on the code, never on the picture. Put the complete source in ONE ```js code block with the top-level function build, whose first parameter is named THREE; your own helper functions may stand next to it and get THREE passed in. Its first line must be the comment "// cycle: S", where S is how many seconds one full repeat of the main movement takes (3 if it repeats once per loop, as for a camera that goes around once).';

export const CODE_FORMAT = 'Write as much code as a good drawing needs, but no comments, no repeated lines and no second draft, because somebody is waiting. Order, because the drawing is previewed while you write: shared constants first; then draw, which paints the background and calls one helper per part; then those helpers as top-level function declarations (never inside draw), in the order in which they paint. Put the complete source in ONE ```js code block. Its first line must be the comment "// cycle: S", where S is how many seconds one full repeat of the subject\'s own main movement takes (3 if it repeats once per loop).';

/**
 * The instructions above describe a movement that repeats every 3 seconds. For one that plays once, exactly those
 * sentences are exchanged; everything else stays word for word.
 */
const PLAYS_ONCE = (s: number): [string, string][] => [
  ['looping every 3 seconds (0 <= t < 3)', `from 0 to ${s}: the animation plays ONCE over these ${s} seconds and does not repeat`],
  ['The scene is shown as a video that loops every 3 seconds.', `The scene is shown as one continuous take of ${s} seconds that plays ONCE and does not repeat.`],
  [', looping every 3 seconds', `, playing once over ${s} seconds without repeating`],
  ['8 in time order over one repeat of the movement', '8 in time order from the beginning to the end of the movement'],
  ['Repeat the cycle a whole number of times per loop.', `The movement as a whole has a beginning, a middle and an end: decide what happens at which second and use all ${s} seconds. Only small movements inside it repeat.`],
  ['The animation must loop seamlessly: draw(ctx,0,w,h) and draw(ctx,3,w,h) must look identical.', `t = 0 is the beginning and t = ${s} the end. Nothing may jump or start again in between, and the last picture must be one that can stay on the screen.`],
  ['0 <= t < 3, and only', `0 <= t <= ${s}, and only`],
  ['- The movement loops seamlessly: update(0) and update(3) must give the same picture. Build every movement from whole repeats of Math.PI * 2 * t / 3.', `- The movement plays once: t = 0 is the beginning, t = ${s} the end, and it does not return to its beginning. Plan it in seconds, use all ${s} of them, and let one part flow into the next without a jump, for example with THREE.MathUtils.smoothstep. Small movements inside it may repeat at their own speed. The last picture must be one that can stay on the screen. What moves through the scene must have scenery around it for the whole way.`],
  ['it moves on one smooth closed path at an even or gently changing speed', `it makes one smooth journey from a beginning to an end over the ${s} seconds, easing between its parts instead of jumping`],
  [' (3 if it repeats once per loop, as for a camera that goes around once)', ` (${s} if it happens only once)`],
  [' (3 if it repeats once per loop)', ` (${s} if it happens only once)`],
  [' Ground that moves in a loop must move by a multiple of 8 * size.', ''],
  ['keep a whole number of repeats per loop', `keep the whole movement ${s} seconds long`],
];
export const timed = (text: string, once?: number) => (once ? PLAYS_ONCE(once).reduce((all, [from, to]) => all.replaceAll(from, to), text) : text);
/** `once` of a request: seconds, 0 for "repeat again", or undefined when it says nothing about it. */
export const readOnce = (v: unknown): number | undefined => (v === 0 ? 0 : onceLength(v));
export { markOnce };

/** Gemini is approved for its free tier only, so a model that is not on the free list is refused before any call. */
export function freeOnly(provider: string, model: string, strict = false) {
  if ((strict || provider === 'gemini') && !isFreeModel(`${provider}::${model}`)) throw new ProviderError('model', 'Only free models may be used here: OpenRouter names ending in :free, or Gemini models on the free list.', 400);
}

/** The code from a reply: the last fenced block that has draw() or, for 3D, build(THREE), a {"code"} object, or bare code. */
export function extractCode(raw: string): { code: string; before: string } {
  const blocks = [...raw.matchAll(/```[a-zA-Z]*[ \t]*\n([\s\S]*?)```/g)].filter((m) => /\bdraw\b/.test(m[1]) || isThreeCode(m[1]));
  const block = blocks[blocks.length - 1], inside = (block ? block[1] : raw).trim(), before = block ? raw.slice(0, block.index) : '';
  if (inside.startsWith('{')) {
    const { code } = parseJsonObject(inside);
    if (typeof code !== 'string') throw new ProviderError('invalid_response', 'The assistant response did not include code.', 502);
    return { code, before };
  }
  if (block) return { code: inside, before };
  const start = /^(?:async )?(?:function|const|let|var)\b/m.exec(raw), end = Math.max(raw.lastIndexOf('}'), raw.lastIndexOf(';'));
  if (!start || raw.includes('```') || !(/function draw\b|\bdraw\s*=/.test(raw) || isThreeCode(raw)) || end < start.index) throw new ProviderError('invalid_response', 'The assistant response did not include a drawing function in a code block.', 502);
  return { code: raw.slice(start.index, end + 1), before: raw.slice(0, start.index) };
}

/** A 3D drawing was asked for, so a flat one is no answer. */
export function mustBeThree(code: string) {
  if (!isThreeCode(code)) throw new ProviderError('invalid_response', 'The assistant response did not include function build(THREE, w, h).', 502);
}

/** And the other way: a cartoon was asked for. */
export function mustBeFlat(code: string) {
  if (isThreeCode(code) || !/\bdraw\b/.test(code)) throw new ProviderError('invalid_response', 'The assistant response did not include function draw(ctx, t, w, h).', 502);
}

/** The model's whole answer as one JSON object. A ```json fence around all of it is unwrapped. */
export function parseJsonObject(raw: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1')); } catch { throw new ProviderError('invalid_response', 'The assistant did not return valid JSON.', 502); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProviderError('invalid_response', 'The assistant response was not a JSON object.', 502);
  return value as Record<string, unknown>;
}

/** What a waiting page may hear while a drawing is written. Never the reasoning, only its length. */
export type Progress = { type: 'sent' } | { type: 'thinking'; chars: number } | { type: 'text'; text: string };
export type Live = { send?: (p: Progress) => void; signal: AbortSignal };
/**
 * With "Accept: application/x-ndjson" the reply is one JSON object per line: progress while the
 * model works, then {type:"done", status, data} with exactly what the plain reply would have been.
 */
export const withProgress = (handler: (request: Request, live: Live) => Promise<Response>) => async (request: Request): Promise<Response> => {
  const blocked = localOnly(request); if (blocked) return blocked;
  if (request.headers.get('accept') !== 'application/x-ndjson') return handler(request, { signal: request.signal });
  const left = new AbortController(), encoder = new TextEncoder();
  return new Response(new ReadableStream({
    async start(out) {
      const line = (value: object) => { if (!left.signal.aborted) out.enqueue(encoder.encode(JSON.stringify(value) + '\n')); };
      const reply = await handler(request, { send: line, signal: AbortSignal.any([request.signal, left.signal]) });
      line({ type: 'done', status: reply.status, data: await reply.json() });
      if (!left.signal.aborted) out.close();
    },
    cancel() { left.abort(); },
  }), { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
};

/** Times one writer call and passes its progress on. */
export function writerClock(live: Live) {
  const asked = performance.now(); let sent = 0, first = 0, wrote = 0, thought = 0;
  return {
    sent() { sent = performance.now(); live.send?.({ type: 'sent' }); },
    onProgress(piece: { thought: number; text: string }) {
      const now = performance.now(); first ||= now;
      if (piece.thought) { thought += piece.thought; live.send?.({ type: 'thinking', chars: thought }); }
      if (piece.text) { wrote ||= now; live.send?.({ type: 'text', text: piece.text }); }
    },
    /** Where the time went: waiting for a free slot, for the first sign of an answer, thinking, writing. */
    times() {
      const end = performance.now(), ms = (n: number) => Math.round(n);
      return { queueMs: ms((sent || end) - asked), ...(sent ? { startMs: ms((first || end) - sent) } : {}), ...(first ? { thinkMs: ms((wrote || end) - first) } : {}), ...(wrote ? { writeMs: ms(end - wrote) } : {}) };
    },
  };
}

export function localOnly(request: Request) {
  if (process.env.NODE_ENV !== 'development') return new Response('Local AI is available in development only.', { status: 404 });
  const url = new URL(request.url), origin = request.headers.get('origin');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || (origin && origin !== url.origin)) return new Response('Open the experiment on localhost to use local AI.', { status: 403 });
}

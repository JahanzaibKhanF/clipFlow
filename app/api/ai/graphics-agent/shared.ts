// Shared by both /api/ai/graphics-agent and /api/ai/graphics-agent/refine, so their
// system prompts and limits stay in sync rather than drifting apart.
import { ProviderError } from '../../../../src/server/ai/providers';
import { isThreeCode, onceLength, markOnce } from '../../../../src/utils/ai/generatedCanvasSandbox';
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
1. Plan the form first: decide the viewpoint, the silhouette, the main masses and their proportions relative to each other, where parts join, and the key poses of the motion. Work out real coordinates for them.
2. Silhouette: the subject must be recognisable from its outline alone. Get the features that identify it right before adding detail.
3. Build organic forms from smooth curves (bezier or smooth paths) that flow into each other, not from boxes, loose ovals or stick lines. Parts must overlap where they join, with no gaps. Every long tapering part (tail, limb, neck, stem and the like) is ONE smooth shape: take points along its curved centre line, step out to both sides by a width that shrinks evenly towards the tip, and fill that single outline. Never build it from a row of capsules, circles or segments whose joints show. Draw bands or patterns on top of it, following the same curve.
4. Things that bend have joints: compute each joint position from the one before it, then draw one continuous outline through the joints, rounded at the bends and as wide at each joint on both sides of it. Give near and far parts different phases and slightly different tones.
5. Motion: give the pose itself a cycle that fits the kind of movement, with weight and follow-through, instead of sliding a fixed picture. Repeat the cycle a whole number of times per loop.
6. Attachment: every part belongs to a body. Draw it in the same coordinate system and inside the same transform (between the same save and restore) as that body, and compute its position from the body's own points and size, never from separate canvas coordinates. Then nothing is left behind when the body moves, turns, bends or is scaled. Parts that lie on a surface stay inside its outline. Check two or three moments with real numbers: is every part still where it belongs?
7. Contact: whatever rests on or pushes against a surface must touch it. Derive its position from the surface and add a soft contact shadow.
8. Light: choose one light direction, then add a lighter and a darker tone or gradient to the main forms, and small highlights where they help.
9. Size: the subject is the star and should take up roughly half of the frame height, drawn in its own coordinate system so it can be placed and scaled as a whole. Keep the background simpler and lower in contrast.
10. Remember that y grows downwards: check which parts are above and which are below.`;

/** For a graphic that will lie over the user's own video. */
export const NO_BACKGROUND = 'IMPORTANT, this overrides anything above about backgrounds and settings: draw ONLY the subject and what belongs directly to it. The rest of the canvas must stay fully transparent, because the graphic is placed over a video: no sky, ground, scenery, backdrop, frame, vignette or fill over the whole canvas, and no shadow on a floor that is not there. Do not clear or paint the canvas first. The subject must stand out on both dark and light pictures, for example with a thin darker contour and a light rim.';

/** 3D drawings: what the code may use and must return. The limits are those of threeSandbox.ts; breaking them is an error the writer gets back. */
export const SIGNATURE_3D = 'function build(THREE, w, h) { ... return { scene, camera, update }; }';
export const CODE_RULES_3D = `Rules of the 3D runtime:
- THREE is the core Three.js library (release 188), without add-ons and without loaders of files. The renderer exists already and is not yours: sRGB output, ACES tone mapping, antialiasing and soft shadows are on. Never create a renderer, never render yourself.
- build runs once and makes everything: geometry, materials, textures, lights. It returns { scene, camera, update }. update(t) gets the time in seconds, 0 <= t < 3, and only sets positions, rotations, scales, colours, intensities and the camera, each computed from t alone. The same t must always give the same picture, in any order: never add to an earlier value, keep no state between calls, create and remove nothing in update.
- The movement loops seamlessly: update(0) and update(3) must give the same picture. Build every movement from whole repeats of Math.PI * 2 * t / 3.
- Only THREE and plain JavaScript: no DOM, document, window, network, files, timers, clock, workers, imports or eval. Math.random gives the same numbers every time.
- Pictures for textures are painted in code: const c = new OffscreenCanvas(1024, 1024), its "2d" context, then new THREE.CanvasTexture(c); set colorSpace = THREE.SRGBColorSpace for colour maps, none for bump or roughness maps. At most 2048 px wide and high, at most 32 textures.
- Limits: 300000 triangles in all (copies in an InstancedMesh count), 3000 objects, 8 lights, 3 of them with castShadow, shadow maps up to 2048. Use InstancedMesh for many equal things.
- Do not use Points or Line objects: their size is in pixels and changes with the output size. Use small meshes, thin tubes or cylinders.`;

// GENERAL craft advice only: nothing here may name or describe a particular subject.
export const CRAFT_3D = `Work like a sculptor, a lighting artist and a camera operator.
1. Plan first: the real proportions of the subject in scene units, where its parts join, what stands where, and the path of the camera. Work out real coordinates. y points up; put the ground at y = 0.
2. Form: the subject must be recognisable from its outline, from every side the camera shows. Use the geometry that fits the form: LatheGeometry for turned forms, ExtrudeGeometry with a bevel for flat outlines, TubeGeometry along a CatmullRomCurve3 for long bent parts, spheres whose vertices you move for organic forms, and your own BufferGeometry with computeVertexNormals() where nothing fits. Plain boxes and spheres alone look like a toy kit. Round the edges and give curved surfaces 32 or more segments.
3. Attachment: parts of one thing belong into one THREE.Group and overlap where they join, with no gaps. Joints are nested groups that turn around their own origin. Then nothing is left behind when the thing moves.
4. Contact: whatever rests on a surface touches it. Compute its height from its own size.
5. Materials: MeshStandardMaterial or MeshPhysicalMaterial with a fitting roughness and metalness for each surface. Different materials must be told apart at one glance, by lightness and by gloss: painted or varnished surfaces roughness 0.25 to 0.5, metalness 0, clearcoat where they shine; bare metal metalness 1, a mid grey or its own tint, roughness 0.15 to 0.4; rough, soft or natural materials roughness 0.85 to 1. Inside one material, slight differences between neighbouring parts. Give large surfaces structure with a texture or bump map painted in code. Metal and glass need something to reflect: paint a soft gradient with a few bright areas on a canvas, make it a CanvasTexture with mapping = THREE.EquirectangularReflectionMapping and set it as scene.environment. Put some of the bright areas, as upright strips with soft edges, around the middle of its height: upright surfaces reflect that part. Give glass and metal the same texture as their own envMap with envMapIntensity 1.5 to 2, or they turn plain black. Glass and window panes seen from outside are dark and reflective, never white, grey or flat light blue: an opaque MeshPhysicalMaterial in a nearly black colour (about '#0a0f14'), metalness 0, roughness about 0.05, clearcoat 1, so that the bright strips show as reflections. Make glass transparent only where something behind it matters, with opacity 0.2 to 0.4 and a dark tint.
6. Light: one strong key light from the side and above with castShadow, a weaker fill (HemisphereLight) and a rim light from behind. Light strengths are physical: about 2 to 4 for a DirectionalLight, about 1 for a HemisphereLight, 50 to 300 for a PointLight or SpotLight a few units away. Nothing important may be black or burnt out. No washed-out surfaces: the environment counts as light too, so keep scene.environmentIntensity at about 0.3 to 0.6 (it does not weaken an own envMap), and the lit side must still show its own colour clearly, with a visibly darker side away from the light. The tone mapping makes bright colours paler: for a rich colour choose a deeper, more saturated base colour, not more light. Keep white and very pale tones for small accents; large pale surfaces get at most about '#c8c8c8'.
7. Soft shadows: castShadow and receiveShadow on everything solid, mapSize 2048, shadow.radius 4 to 8, normalBias about 0.03, and the shadow camera set tightly around the scene (left, right, top, bottom, near, far), so that no shadow is cut off.
8. Camera: a PerspectiveCamera with a field of view of 30 to 45 degrees that looks at the subject in every frame with lookAt. If it moves, it moves on one smooth closed path at an even or gently changing speed, never through an object or below the ground, and the subject stays completely in view. Show depth: something in front, the subject, something behind.
9. Size: the subject fills roughly half of the frame height. Check it with the distance and the field of view.
10. Setting: a background colour or a painted gradient texture as scene.background, a ground that reaches beyond the picture or fades out in THREE.Fog of the same colour, and fewer and calmer things than the subject.`;

export const NO_BACKGROUND_3D = 'IMPORTANT, this overrides anything above about backgrounds and settings: the graphic is placed over a video, so everything around the subject must stay transparent. Do not set scene.background or fog, and add no ground, walls, sky, scenery or backdrop. Light, reflections and shadows of the subject on itself stay. The subject must stand out on both dark and light pictures, for example with a light rim.';

export const CODE_FORMAT_3D = 'Write as much code as a good scene needs; do not shorten it. Put the complete source in ONE ```js code block with the top-level function build, whose first parameter is named THREE; your own helper functions may stand next to it and get THREE passed in. Its first line must be the comment "// cycle: S", where S is how many seconds one full repeat of the main movement takes (3 if it repeats once per loop, as for a camera that goes around once).';

export const CODE_FORMAT = 'Write as much code as a good drawing needs; do not shorten it. You may define your own helper functions and constants next to draw. Order, because the drawing is previewed while you write: shared constants first; then draw, which paints the background and calls one helper per part; then those helpers as top-level function declarations (never inside draw), in the order in which they paint. Put the complete source in ONE ```js code block. Its first line must be the comment "// cycle: S", where S is how many seconds one full repeat of the subject\'s own main movement takes (3 if it repeats once per loop).';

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

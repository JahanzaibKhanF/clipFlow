// The drawing plan: what the model decides BEFORE writing any code. Pure (no network, no
// DOM) so validation and geometry are unit-testable. Nothing here knows about any subject:
// parts are named by the model, and every rule applies to all of them alike.
/** How a part moves, as a mechanism rather than a thing: a limb steps from its joint, a
 *  spinning part turns about its centre, a flapping one swings about its attachment. */
export const MOTION_KINDS = ['limb', 'spin', 'flap', 'fixed'] as const;
/** How the whole subject moves while it stays in view. */
export const BODY_MOTIONS = ['bob', 'bounce', 'hover', 'none'] as const;
export type PlanPart = {
  name: string; shape: string; kind: (typeof MOTION_KINDS)[number];
  /** Where in the cycle this part starts, 0..1, so repeated parts don't move in unison. */
  phase: number;
  /** Centre and size as fractions of the subject's bounding box; x right, y down. */
  x: number; y: number; w: number; h: number;
  attachedTo: string | null; color: string; motion: string;
};
export type Plan = {
  subject: string; view: 'side' | 'front' | 'three-quarter' | 'top';
  facing: 'left' | 'right' | 'viewer' | 'none'; travel: 'left' | 'right' | 'up' | 'down' | 'none';
  /** Subject box: fraction of the frame height, and width / height. */
  heightFraction: number; aspect: number;
  bodyMotion: (typeof BODY_MOTIONS)[number];
  /** Whether the subject rests on a surface, so its lowest point must sit on the ground line. */
  support: 'ground' | 'none';
  /** The part at the very front in the facing direction; used to detect a mirrored layout. */
  front: string | null;
  /** Motion cycles per 3 second loop. */
  cycles: number;
  features: string[]; parts: PlanPart[]; layerOrder: string[];
  background: { description: string; colors: string[] };
};

const text = (max: number) => ({ type: 'string', maxLength: max });
export const PLAN_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['subject', 'view', 'facing', 'travel', 'heightFraction', 'aspect', 'bodyMotion', 'support', 'front', 'cycles', 'features', 'parts', 'layerOrder', 'background'],
  properties: {
    subject: text(120), view: { enum: ['side', 'front', 'three-quarter', 'top'] }, facing: { enum: ['left', 'right', 'viewer', 'none'] },
    travel: { enum: ['left', 'right', 'up', 'down', 'none'] },
    heightFraction: { type: 'number', minimum: 0.1, maximum: 0.95 }, aspect: { type: 'number', minimum: 0.2, maximum: 5 },
    bodyMotion: { enum: BODY_MOTIONS }, support: { enum: ['ground', 'none'] }, front: { type: ['string', 'null'] }, cycles: { type: 'integer', minimum: 1, maximum: 24 },
    features: { type: 'array', minItems: 2, maxItems: 8, items: text(120) },
    parts: { type: 'array', minItems: 1, maxItems: 20, items: {
      type: 'object', additionalProperties: false, required: ['name', 'shape', 'kind', 'phase', 'x', 'y', 'w', 'h', 'attachedTo', 'color', 'motion'],
      properties: { name: text(40), shape: text(80), kind: { enum: MOTION_KINDS }, phase: { type: 'number', minimum: 0, maximum: 1 }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, attachedTo: { type: ['string', 'null'] }, color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, motion: text(120) },
    } },
    layerOrder: { type: 'array', items: text(40) },
    background: { type: 'object', additionalProperties: false, required: ['description', 'colors'], properties: { description: text(200), colors: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } } } },
  },
};

export class PlanError extends Error {}
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Checks the model's plan and repairs what can be repaired without guessing its intent. */
export function validatePlan(value: unknown): Plan {
  if (!isObject(value)) throw new PlanError('The plan was not a JSON object.');
  const str = (v: unknown, field: string, max: number) => {
    if (typeof v !== 'string' || !v.trim()) throw new PlanError(`Plan is missing "${field}".`);
    return v.trim().slice(0, max);
  };
  const num = (v: unknown, field: string, lo: number, hi: number) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new PlanError(`Plan field "${field}" must be a number.`);
    return clamp(v, lo, hi);
  };
  const pick = <T extends string>(v: unknown, field: string, allowed: readonly T[]): T => {
    if (!allowed.includes(v as T)) throw new PlanError(`Plan field "${field}" must be one of: ${allowed.join(', ')}.`);
    return v as T;
  };
  const hex = (v: unknown, field: string) => {
    const short = typeof v === 'string' && /^#[0-9a-f]{3}$/i.test(v) ? '#' + [...v.slice(1)].map((c) => c + c).join('') : v;
    if (typeof short !== 'string' || !/^#[0-9a-f]{6}$/i.test(short)) throw new PlanError(`Plan field "${field}" must be a #rrggbb colour.`);
    return short.toLowerCase();
  };
  if (!Array.isArray(value.parts) || !value.parts.length || value.parts.length > 20) throw new PlanError('The plan needs 1 to 20 parts.');
  const used = new Set<string>();
  let parts: PlanPart[] = value.parts.map((p: unknown, i: number) => {
    if (!isObject(p)) throw new PlanError(`Plan part ${i + 1} was not an object.`);
    // A missing or repeated name is a labelling slip, not a reason to lose the whole plan.
    let name = typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 40) : `part ${i + 1}`;
    if (used.has(name)) name = `${name.slice(0, 34)} (${i + 1})`;
    used.add(name);
    return {
      name, shape: str(p.shape, `${name}.shape`, 80),
      // Motion details are worth having but not worth throwing a whole plan away for.
      kind: MOTION_KINDS.find((k) => k === p.kind) ?? 'fixed', phase: typeof p.phase === 'number' && Number.isFinite(p.phase) ? clamp(p.phase, 0, 1) : 0,
      x: num(p.x, `${name}.x`, 0, 1), y: num(p.y, `${name}.y`, 0, 1), w: num(p.w, `${name}.w`, 0.01, 1), h: num(p.h, `${name}.h`, 0.01, 1),
      attachedTo: typeof p.attachedTo === 'string' && p.attachedTo.trim() ? p.attachedTo.trim().slice(0, 40) : null,
      color: hex(p.color, `${name}.color`), motion: typeof p.motion === 'string' ? p.motion.trim().slice(0, 120) : '',
    };
  });
  // The page's draw() paints shadows itself; as a part one would inflate the subject's box.
  const shadows = new Map(parts.filter((p) => /shadow/i.test(p.name)).map((p) => [p.name, p]));
  if (shadows.size < parts.length) parts = parts.filter((p) => !shadows.has(p.name)).map((p) => (p.attachedTo && shadows.has(p.attachedTo) ? { ...p, attachedTo: null } : p));
  const byName = new Map(parts.map((p) => [p.name, p]));
  const main = parts.filter((p) => !p.attachedTo).concat(parts).reduce((a, b) => (!a.attachedTo && b.attachedTo ? a : b.w * b.h > a.w * a.h ? b : a));
  for (const p of parts) {
    if (p !== main && (!p.attachedTo || !byName.has(p.attachedTo))) p.attachedTo = main.name;
    if (p === main && p.attachedTo && !byName.has(p.attachedTo)) p.attachedTo = null;
  }
  for (const p of parts) {
    const seen = new Set([p.name]);
    for (let q = p.attachedTo; q; q = byName.get(q)!.attachedTo) {
      if (seen.has(q)) throw new PlanError(`Attachment of "${p.name}" goes round in a circle.`);
      seen.add(q);
    }
  }
  const features = Array.isArray(value.features) ? value.features.filter((f): f is string => typeof f === 'string' && !!f.trim()).map((f) => f.trim().slice(0, 120)).slice(0, 8) : [];
  if (!features.length) throw new PlanError('Plan is missing "features".');
  // Unknown names are dropped and forgotten parts appended, so every part is drawn exactly once.
  const listed = Array.isArray(value.layerOrder) ? value.layerOrder.filter((n): n is string => typeof n === 'string' && byName.has(n)) : [];
  const layerOrder = [...new Set([...listed, ...parts.map((p) => p.name)])];
  const bg = isObject(value.background) ? value.background : {};
  const colors = Array.isArray(bg.colors) ? bg.colors.slice(0, 4).map((c, i) => hex(c, `background.colors[${i}]`)) : [];
  if (!colors.length) throw new PlanError('Plan is missing "background.colors".');
  const facing = pick(value.facing, 'facing', ['left', 'right', 'viewer', 'none'] as const);
  const front = typeof value.front === 'string' && byName.has(value.front.trim()) ? value.front.trim() : null;
  const laid = layOut(parts, num(value.aspect, 'aspect', 0.2, 5), facing, front);
  // Something on turning parts rolls along its surface; it cannot also leap off it every cycle.
  const wanted = BODY_MOTIONS.find((k) => k === value.bodyMotion) ?? 'none';
  const support = value.support === 'ground' || value.support === 'none' ? value.support : wanted === 'bob' || wanted === 'bounce' ? 'ground' : 'none';
  const bodyMotion = (wanted === 'bounce' && parts.some((p) => p.kind === 'spin')) || (wanted === 'hover' && support === 'ground') ? 'none' : wanted;
  return {
    subject: str(value.subject, 'subject', 120),
    view: pick(value.view, 'view', ['side', 'front', 'three-quarter', 'top'] as const),
    facing,
    travel: pick(value.travel, 'travel', ['left', 'right', 'up', 'down', 'none'] as const),
    heightFraction: num(value.heightFraction, 'heightFraction', 0.1, 0.95), aspect: laid.aspect,
    bodyMotion, support, front, cycles: typeof value.cycles === 'number' && Number.isFinite(value.cycles) ? clamp(Math.round(value.cycles), 1, 24) : 3,
    features, parts: laid.parts, layerOrder,
    background: { description: typeof bg.description === 'string' ? bg.description.trim().slice(0, 200) : '', colors },
  };
}

/**
 * Turns the model's rough boxes into a consistent layout: turning parts are round, every part
 * touches its parent, the front part is on the side the subject faces, and the parts together
 * fill the subject box exactly, so the planned size is the size that gets drawn.
 */
function layOut(input: PlanPart[], aspect: number, facing: Plan['facing'], front: string | null): { parts: PlanPart[]; aspect: number } {
  const fill = (list: PlanPart[]) => {
    const l = Math.min(...list.map((p) => p.x - p.w / 2)), r = Math.max(...list.map((p) => p.x + p.w / 2));
    const t = Math.min(...list.map((p) => p.y - p.h / 2)), b = Math.max(...list.map((p) => p.y + p.h / 2));
    return { stretch: (r - l) / (b - t), parts: list.map((p) => ({ ...p, x: (p.x - l) / (r - l), y: (p.y - t) / (b - t), w: p.w / (r - l), h: p.h / (b - t) })) };
  };
  // The stated width/height is trusted over the boxes, so rough boxes are stretched to it.
  // Rounding the turning parts comes after, and from then on proportions are kept.
  const boxed = fill(connectParts(spreadLimbs(input))).parts.map((p) => {
    if (p.kind !== 'spin') return p;
    const d = Math.max(p.w * aspect, p.h); // in units of the subject height
    return { ...p, w: d / aspect, h: d };
  });
  const { stretch, parts: laid } = fill(boxed);
  const nose = laid.find((p) => p.name === front), dir = facing === 'right' ? 1 : facing === 'left' ? -1 : 0;
  const parts = nose && dir * (nose.x - 0.5) < -0.1 ? laid.map((p) => ({ ...p, x: 1 - p.x })) : laid;
  return { parts, aspect: clamp(aspect * stretch, 0.2, 5) };
}

/** Four or more limbs bunched at one spot of their parent are shared between its two ends. */
function spreadLimbs(parts: PlanPart[]): PlanPart[] {
  return parts.map((p) => {
    const parent = parts.find((q) => q.name === p.attachedTo);
    if (p.kind !== 'limb' || !parent) return p;
    const group = parts.filter((q) => q.kind === 'limb' && q.attachedTo === p.attachedTo), xs = group.map((q) => q.x);
    if (group.length < 4 || Math.max(...xs) - Math.min(...xs) >= parent.w * 0.3) return p;
    // Alternate ends, keeping the small offsets that separate near and far limbs.
    const middle = xs.reduce((a, b) => a + b, 0) / xs.length, end = group.indexOf(p) % 2 ? 1 : -1;
    return { ...p, x: clamp(parent.x + end * parent.w * 0.32 + (p.x - middle), 0, 1) };
  });
}

/**
 * Moves a part whose box doesn't overlap its parent's just far enough to overlap it, and a
 * moving part that is buried in its parent far enough out to show in the silhouette.
 */
function connectParts(parts: PlanPart[]): PlanPart[] {
  const done = new Map<string, PlanPart>();
  const place = (p: PlanPart): PlanPart => {
    const existing = done.get(p.name); if (existing) return existing;
    let { x, y } = p;
    if (p.attachedTo) {
      const parent = place(parts.find((q) => q.name === p.attachedTo)!);
      const pull = (c: number, size: number, pc: number, psize: number) => {
        const reach = (size + psize) / 2 - 0.2 * Math.min(size, psize);
        return clamp(c, pc - reach, pc + reach);
      };
      x = pull(x, p.w, parent.x, parent.w); y = pull(y, p.h, parent.y, parent.h);
      if (p.kind === 'limb' || p.kind === 'flap') {
        // Outward along the side it is already nearest to; a limb always hangs down.
        const ox = (x - parent.x) / parent.w, oy = (y - parent.y) / parent.h;
        const reach = (size: number, psize: number) => (size + psize) / 2 - 0.35 * size;
        if (p.kind === 'flap' && Math.abs(ox) > Math.abs(oy)) x = parent.x + Math.sign(ox) * Math.max(Math.abs(x - parent.x), reach(p.w, parent.w));
        else { const side = p.kind === 'limb' || oy > 0 ? 1 : -1; y = parent.y + side * Math.max(side * (y - parent.y), reach(p.h, parent.h)); }
      }
    }
    const placed = { ...p, x, y }; done.set(p.name, placed); return placed;
  };
  return parts.map(place);
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const shade = (hex: string, k: number) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
const n2 = (v: number) => String(Math.round(v * 100) / 100 || 0);

/** One part as runnable code: its place and motion are final, its outline is a stand-in. */
function partCode(p: PlanPart, plan: Plan, W: number, H: number): string {
  const n = n2, cx = (p.x - 0.5) * W, cy = (p.y - 0.5) * H, w = p.w * W, h = p.h * H;
  const parent = plan.parts.find((q) => q.name === p.attachedTo), forward = plan.facing === 'left' ? -1 : 1;
  const paint = (x: number, y: number) => `paintEllipse(ctx, ${n(x)}, ${n(y)}, ${n(Math.max(1, w / 2))}, ${n(Math.max(1, h / 2))}, 0, '${p.color}', '${shade(p.color, 0.5)}');`;
  if (p.kind === 'limb') {
    const len = Math.max(h, w * 0.6), thick = Math.max(6, Math.min(w, h) * 0.6);
    // From the top of the box, tucked into the parent so the joint can't show a gap.
    return `{ const g = gait(t, ${n(3 / plan.cycles)}, ${n(p.phase)}); ctx.fillStyle = '${p.color}'; const foot = jointedLimb(ctx, ${n(cx)}, ${n(cy - h / 2)}, ${n(0.6 * forward)}*g.swing, ${n(len * 0.52)}, ${n(-0.9 * forward)}*g.lift, ${n(len * 0.48)}, ${n(thick)}, ${n(thick * 0.6)}); /* its tip is at foot.endX, foot.endY */ }`;
  }
  if (p.kind === 'spin') return `ctx.save(); ctx.translate(${n(cx)}, ${n(cy)}); ctx.rotate(${n(forward * plan.cycles)}*Math.PI*2*t/3); ${paint(0, 0)} /* add marks or spokes around (0,0) so the turning shows; keep it round */ ctx.restore();`;
  if (p.kind === 'flap') {
    // Pivot: the point of the part's box closest to its parent's centre.
    const px = parent ? clamp((parent.x - 0.5) * W, cx - w / 2, cx + w / 2) : cx, py = parent ? clamp((parent.y - 0.5) * H, cy - h / 2, cy + h / 2) : cy;
    return `ctx.save(); ctx.translate(${n(px)}, ${n(py)}); ctx.rotate(0.45*Math.sin(Math.PI*2*(${plan.cycles}*t/3 + ${n(p.phase)}))); ${paint(cx - px, cy - py)} ctx.restore();`;
  }
  return `ctx.save(); ctx.translate(${n(cx)}, ${n(cy)}); ${paint(0, 0)} ctx.restore();`;
}

/** Where the subject centre is at time t, chosen so the whole subject stays in the frame. */
function placement(plan: Plan, H: number, frameW: number, frameH: number): { cx: number; cy: string; ground: number | null } {
  const r = Math.round, cx = r(frameW / 2), margin = frameH * 0.06, room = Math.max(0, frameH - H - 2 * margin);
  if (plan.bodyMotion === 'bounce') return { cx, cy: `${r(frameH - margin - H / 2)} - ${r(room)}*4*phase(t, ${n2(3 / plan.cycles)})*(1 - phase(t, ${n2(3 / plan.cycles)}))`, ground: r(frameH - margin) };
  const swing = (amount: number, cycles: number) => (amount ? ` + ${n2(amount)}*Math.sin(Math.PI*2*${cycles}*t/3)` : '');
  // A body can't bob as fast as a wing beats.
  const cycles = plan.bodyMotion === 'hover' ? 1 : Math.min(plan.cycles, 6);
  if (plan.support === 'ground') {
    const amount = plan.bodyMotion === 'bob' ? H * 0.02 : 0, ground = Math.min(r(frameH - margin / 2), r(Math.max(frameH * 0.86, H + margin)));
    return { cx, cy: `${n2(ground - H / 2 - amount)}${swing(amount, cycles)}`, ground };
  }
  const amount = Math.min(room / 2, plan.bodyMotion === 'hover' ? frameH * 0.06 : plan.bodyMotion === 'bob' ? H * 0.04 : 0);
  return { cx, cy: `${r(frameH / 2)}${swing(amount, cycles)}`, ground: null };
}

/** The plan as concrete numbers and working code, so the model doesn't redo the geometry. */
export function describePlan(plan: Plan, frameW = 640, frameH = 360): string {
  // A bouncing subject needs height to bounce in; anything else may use the planned size.
  const fraction = plan.bodyMotion === 'bounce' ? Math.min(plan.heightFraction, 0.42) : plan.heightFraction;
  const scale = Math.min(1, (frameW * 0.9) / (fraction * frameH * plan.aspect));
  const H = fraction * frameH * scale, W = H * plan.aspect, r = Math.round;
  const inOrder = plan.layerOrder.map((n) => plan.parts.find((p) => p.name === n)).filter((p): p is PlanPart => !!p);
  const lines = inOrder.map((p) => `- ${p.name}: ${p.shape}; size ${Math.max(2, r(p.w * W))}x${Math.max(2, r(p.h * H))}, ${p.color}; ${p.attachedTo ? `attached to ${p.attachedTo}` : 'main mass'}${p.motion ? `; ${p.motion}` : ''}`);
  const main = plan.parts.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
  const weak = plan.background.colors.filter((c) => contrastRatio(main.color, c) < 1.6);
  const at = placement(plan, H, frameW, frameH);
  return [
    `Subject: ${plan.subject}. View: ${plan.view}. Facing: ${plan.facing}. Travels: ${plan.travel}.`,
    `Must be recognisable by: ${plan.features.join('; ')}.`,
    `Subject box: ${r(W)}x${r(H)} px in a ${frameW}x${frameH} frame. Parts, back to front:`,
    ...lines,
    'Working skeleton of drawSubject. Positions, sizes, order and motion are correct and final; the plain ellipses are stand-ins for the outlines you must draw:',
    'function drawSubject(ctx, t, w, h) {',
    `  const cx = ${at.cx}, cy = ${at.cy};`,
    '  ctx.save(); ctx.translate(cx, cy);',
    ...inOrder.map((p) => `  // ${p.name}\n  ${partCode(p, plan, W, H)}`),
    '  ctx.restore();',
    '}',
    `Background: ${plan.background.description} Colours: ${plan.background.colors.join(', ')}. ${at.ground === null ? 'The subject is not on the ground: draw no shadow or ground directly under it.' : `The surface it rests on must fill the full width from about y = ${r(at.ground - frameH * 0.12)} down to the bottom edge; the subject touches it at y = ${at.ground}, so a ground shadow goes exactly there.`} Paint the whole frame, sky or wall included.`,
    ...(weak.length ? [`The ${main.name} colour ${main.color} is too close to background ${weak.join(', ')}: shift the background lighter or darker behind the subject, or outline the subject.`] : []),
  ].join('\n');
}

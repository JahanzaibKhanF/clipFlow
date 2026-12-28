/** What the model returns for "Scene builder": words and numbers only. Our code finds the pictures
 *  and does all the placing and motion (see compile.ts). */
export const MOTION_TYPES = ["travel", "bounce", "hop", "hover", "spin", "sway", "pulse", "fade", "slide-in", "pop-in"] as const;
export type MotionType = (typeof MOTION_TYPES)[number];
export const SIDES = ["left", "right", "top", "bottom"] as const;
export type Side = (typeof SIDES)[number];
export type Point = { x: number; y: number };
/** `amount`: height (bounce, hop, hover) as a fraction of the frame, degrees (sway), extra size (pulse).
 *  `count`: how many times it happens between start and end; for spin, whole turns (negative = anticlockwise). */
export type Motion = { type: MotionType; start: number; end: number; from?: Point; to?: Point; amount?: number; count?: number; side?: Side; mode?: "in" | "out" };
export type Actor = {
  query: string; alternatives: string[]; x: number; y: number; size: number; depth: number;
  facing: "left" | "right" | "auto"; onGround: boolean; start: number; end: number; motions: Motion[];
};
export const ENTRANCES = ["none", "fade", "slide-in", "pop-in"] as const;
export type SceneText = { content: string; x: number; y: number; size: number; color: string; start: number; end: number; entrance: (typeof ENTRANCES)[number] };
export type Background = { color: string; color2?: string; groundColor?: string; groundHeight: number };
export type ScenePlan = { duration: number; background: Background; actors: Actor[]; texts: SceneText[] };
export const MAX_ACTORS = 8, MAX_TEXTS = 3, MAX_ALTERNATIVES = 3, MAX_MOTIONS = 8;

const num = { type: "number" }, str = { type: "string" };
const point = { type: "object", additionalProperties: false, required: ["x", "y"], properties: { x: num, y: num } };
export const SCENE_SCHEMA = {
  type: "object", additionalProperties: false, required: ["duration", "background", "actors", "texts"],
  properties: {
    duration: num,
    background: { type: "object", additionalProperties: false, required: ["color"], properties: { color: str, color2: str, groundColor: str, groundHeight: num } },
    actors: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["query", "alternatives", "x", "y", "size", "depth", "facing", "onGround", "start", "end", "motions"],
      properties: {
        query: str, alternatives: { type: "array", items: str }, x: num, y: num, size: num, depth: num,
        facing: { type: "string", enum: ["left", "right", "auto"] }, onGround: { type: "boolean" }, start: num, end: num,
        motions: { type: "array", items: {
          type: "object", additionalProperties: false, required: ["type", "start", "end"],
          properties: { type: { type: "string", enum: [...MOTION_TYPES] }, start: num, end: num, from: point, to: point, amount: num, count: num, side: { type: "string", enum: [...SIDES] }, mode: { type: "string", enum: ["in", "out"] } },
        } },
      },
    } },
    texts: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["content", "x", "y", "size", "color", "start", "end", "entrance"],
      properties: { content: str, x: num, y: num, size: num, color: str, start: num, end: num, entrance: { type: "string", enum: [...ENTRANCES] } },
    } },
  },
};

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (v && typeof v === "object" && !Array.isArray(v) ? (v as Bag) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim().slice(0, max) : "");
const oneOf = <T extends string>(v: unknown, all: readonly T[]) => all.find((a) => a === (typeof v === "string" ? v.trim().toLowerCase().replace(/[\s_]+/g, "-") : v));
function read(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}
function color(v: unknown): string | undefined {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(typeof v === "string" ? v.trim() : "");
  if (!m) return undefined;
  return "#" + (m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]).toLowerCase();
}

/** Repairs what it can and says so in `notes`. Throws only when nothing could be drawn. */
export function validateScenePlan(value: unknown): { plan: ScenePlan; notes: string[] } {
  const notes: string[] = [], root = bag(value);
  const clamp = (v: unknown, min: number, max: number, fallback: number, what: string) => {
    const n = read(v);
    if (n === undefined) { if (v !== undefined && v !== null) notes.push(`${what}: not a number, used ${fallback}.`); return fallback; }
    const c = Math.min(max, Math.max(min, n));
    if (c !== n) notes.push(`${what}: ${n} changed to ${c}.`);
    return c;
  };
  const span = (o: Bag, from: number, to: number, what: string, min = 0.2) => {
    const start = clamp(o.start, from, to - min, from, `${what} start`), end = clamp(o.end, from, to, to, `${what} end`);
    if (end - start >= min) return { start, end };
    notes.push(`${what}: ended before it started, now runs to ${to}s.`);
    return { start, end: to };
  };

  const duration = clamp(root.duration, 3, 15, 6, "duration");
  const bg = bag(root.background), base = color(bg.color);
  if (!base) notes.push("background: no usable colour, used a light blue.");
  const groundColor = color(bg.groundColor);
  const background: Background = { color: base ?? "#bfe3f5", color2: color(bg.color2), groundColor, groundHeight: groundColor ? clamp(bg.groundHeight, 0.05, 0.6, 0.25, "ground height") : 0 };

  const point = (v: unknown, what: string): Point | undefined => {
    const p = bag(v), x = read(p.x), y = read(p.y);
    // Outside 0..1 is allowed here: that is how a plan says "enter" or "leave".
    return x === undefined || y === undefined ? undefined : { x: clamp(x, -1, 2, 0.5, `${what} x`), y: clamp(y, -1, 2, 0.5, `${what} y`) };
  };
  const rawActors = list(root.actors), rawTexts = list(root.texts);
  if (rawActors.length > MAX_ACTORS) notes.push(`Only the first ${MAX_ACTORS} actors were kept.`);
  if (rawTexts.length > MAX_TEXTS) notes.push(`Only the first ${MAX_TEXTS} texts were kept.`);

  const actors = rawActors.slice(0, MAX_ACTORS).flatMap((raw, i): Actor[] => {
    const a = bag(raw), query = text(a.query, 60), what = `actor ${i + 1}${query ? ` (${query})` : ""}`;
    if (!query) { notes.push(`${what}: no query, removed.`); return []; }
    const { start, end } = span(a, 0, duration, what, 0.5);
    const y = clamp(a.y, 0, 1, 0.5, `${what} y`), size = clamp(a.size, 0.04, 1, 0.3, `${what} size`);
    const motions = list(a.motions).slice(0, MAX_MOTIONS).flatMap((r): Motion[] => {
      const m = bag(r), type = oneOf(m.type, MOTION_TYPES);
      if (!type) { notes.push(`${what}: unknown motion "${text(m.type, 20)}", removed.`); return []; }
      const w = `${what} ${type}`, out: Motion = { type, ...span(m, start, end, w) };
      const amount = (min: number, max: number, d: number) => { out.amount = clamp(m.amount, min, max, d, `${w} amount`); };
      const count = (max: number, d: number) => { out.count = Math.max(1, Math.round(clamp(m.count, 1, max, Math.max(1, Math.min(max, d)), `${w} count`))); };
      const long = out.end - out.start;
      if (type === "travel") {
        out.from = point(m.from, `${w} from`); out.to = point(m.to, `${w} to`);
        if (!out.to) { notes.push(`${w}: no destination, removed.`); return []; }
      } else if (type === "bounce") { amount(0.02, 0.8, 0.3); count(Math.ceil(long * 4), Math.round(long)); }
      else if (type === "hop") { amount(0.01, 0.5, 0.08); count(Math.ceil(long * 5), Math.round(long * 2)); }
      else if (type === "hover") { amount(0.005, 0.2, 0.03); count(Math.ceil(long * 4), Math.round(long / 2)); }
      else if (type === "sway") { amount(1, 20, 8); count(Math.ceil(long * 4), Math.round(long / 2)); }
      else if (type === "pulse") { amount(0.02, 0.5, 0.1); count(Math.ceil(long * 4), Math.round(long)); }
      else if (type === "spin") {
        const max = Math.ceil(long * 4), n = Math.round(clamp(m.count, -max, max, Math.max(1, Math.round(long / 2)), `${w} count`));
        out.count = n || 1;
      } else if (type === "slide-in") out.side = oneOf(m.side, SIDES) ?? "left";
      else if (type === "fade") out.mode = oneOf(m.mode, ["in", "out"] as const) ?? "in";
      return [out];
    });
    return [{
      query, alternatives: list(typeof a.alternatives === "string" ? a.alternatives.split(",") : a.alternatives).map((t) => text(t, 60)).filter(Boolean).slice(0, MAX_ALTERNATIVES),
      x: clamp(a.x, 0, 1, 0.5, `${what} x`), y, size, depth: clamp(a.depth, 0, 10, 5, `${what} depth`), facing: oneOf(a.facing, ["left", "right", "auto"] as const) ?? "auto",
      onGround: typeof a.onGround === "boolean" ? a.onGround : background.groundHeight > 0 && y + size / 2 >= 1 - background.groundHeight,
      start, end, motions,
    }];
  });
  const texts = rawTexts.slice(0, MAX_TEXTS).flatMap((raw, i): SceneText[] => {
    const t = bag(raw), content = text(t.content, 120), what = `text ${i + 1}`;
    if (!content) { notes.push(`${what}: empty, removed.`); return []; }
    return [{
      content, x: clamp(t.x, 0, 1, 0.5, `${what} x`), y: clamp(t.y, 0, 1, 0.15, `${what} y`), size: clamp(t.size, 0.04, 0.25, 0.1, `${what} size`),
      color: color(t.color) ?? "#ffffff", ...span(t, 0, duration, what, 0.5), entrance: oneOf(t.entrance, ENTRANCES) ?? "none",
    }];
  });
  if (!actors.length && !texts.length) throw new Error("The plan had no usable actors or texts.");
  return { plan: { duration, background, actors, texts }, notes };
}

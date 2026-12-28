import type { ImageDetails, KeyframeTrack, KfProp, ShapeDetails, TextDetails } from "../../../types/types";
import { evalKeyframes } from "../../keyframes";
import { arcs, beats, curve, merge, squash, wave, LINEAR, type Key } from "./motion";
import type { Actor, Motion, Point, ScenePlan, SceneText } from "./plan";
import { gradientSvg } from "./svg";

/**
 * Turns a scene plan into ordinary editor layers. No AI and no browser: sizes of pictures and
 * text come in as arguments. Everything a plan can say is general (sizes, places, motions);
 * nothing here knows what a picture shows, only its shape and which way it points.
 */
export type Facing = "left" | "right" | "none" | number;
/** A picture already turned the right way and cut to its content (see build.ts). */
export type PreparedArt = { title: string; svg: string; aspect: number };
export type MeasureText = (text: string, fontSize: number, maxWidth: number) => { width: number; height: number };
export type SceneImage = Omit<ImageDetails, "src" | "image"> & { svg: string };
export type SceneLayers = { images: SceneImage[]; shapes: ShapeDetails[]; texts: TextDetails[]; duration: number; notes: string[] };
type Frame = { width: number; height: number };
type Box = { x: number; y: number; w: number; h: number };

export const TEXT_FONT = "Arial", TEXT_LINE = 1.2;
const outside = (v: number) => v <= 0 || v >= 1;
const travels = (a: Actor) => a.motions.filter((m) => m.type === "travel").sort((p, q) => p.start - q.start);

/** Direction of each trip in degrees (0 = right, 90 = up); null when it goes nowhere. */
function headings(a: Actor, f: Frame): (number | null)[] {
  let at: Point = travels(a)[0]?.from ?? a;
  return travels(a).map((m) => {
    const from = m.from && outside(m.from.x) ? m.from : at, dx = (m.to!.x - from.x) * f.width, dy = (m.to!.y - from.y) * f.height;
    at = m.to!;
    return Math.hypot(dx, dy) < 0.02 * f.width ? null : (Math.atan2(-dy, dx) * 180) / Math.PI;
  });
}
/** Straight up and down is neither left nor right. */
const sideOf = (deg: number | null) => (deg === null || Math.abs(Math.cos((deg * Math.PI) / 180)) < 0.17 ? null : Math.abs(deg) < 90 ? "right" : "left");
const turn = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** How the picture must be mirrored and turned (degrees clockwise) to face the way it first moves. */
export function orientation(a: Actor, facing: Facing, f: Frame): { mirror: boolean; rotate: number } {
  const ways = headings(a, f), way = ways.find((d) => d !== null) ?? null;
  const want = ways.map(sideOf).find((s) => s) ?? (a.facing === "auto" ? null : a.facing);
  if (facing === "none") return { mirror: false, rotate: 0 };
  if (typeof facing === "number") {
    const natural = Math.cos((facing * Math.PI) / 180) >= 0 ? "right" : "left", mirror = !!want && want !== natural;
    return { mirror, rotate: way === null ? 0 : turn((mirror ? 180 - facing : facing) - way) };
  }
  return { mirror: !!want && want !== facing, rotate: 0 };
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (a: string, b: string, u: number) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - u) + parseInt(b.slice(i, i + 2), 16) * u).toString(16).padStart(2, "0")).join("");

type Parts = Partial<Record<KfProp, Key[][]>>;
const add = (parts: Parts, prop: KfProp, keys: Key[]) => { (parts[prop] ??= []).push(keys); };
/** Entrances, fades and pulses, the same for pictures and text. `rest` is where the layer's box stands. */
function common(parts: Parts, m: Motion, rest: Box, f: Frame) {
  const { start, end } = m, short = Math.min(end - start, 0.8);
  if (m.type === "fade") add(parts, "opacity", m.mode === "out"
    ? [{ t: end - short, value: 1 }, { t: end, value: 0 }] : [{ t: start, value: 0 }, { t: start + short, value: 1 }]);
  else if (m.type === "pop-in") {
    const d = Math.min(end - start, 0.5);
    add(parts, "scale", [{ t: start, value: 0, ease: [0.2, 0.6, 0.4, 1] }, { t: start + d * 0.65, value: 1.1 }, { t: start + d, value: 1 }]);
  } else if (m.type === "slide-in") {
    const [prop, from]: [KfProp, number] = m.side === "right" ? ["x", f.width - rest.x] : m.side === "top" ? ["y", -(rest.y + rest.h)] : m.side === "bottom" ? ["y", f.height - rest.y] : ["x", -(rest.x + rest.w)];
    add(parts, prop, [{ t: start, value: from, ease: [0.1, 0.7, 0.3, 1] }, { t: start + short, value: 0 }]);
  } else if (m.type === "pulse") add(parts, "scale", beats(start, end, m.count!, 1, 1 + m.amount!));
}
const PROPS: KfProp[] = ["x", "y", "scale", "scaleX", "scaleY", "rotation", "opacity"];
const tracksOf = (parts: Parts): KeyframeTrack[] => PROPS.flatMap((p) => merge(p, parts[p] ?? []) ?? []);

/** Where a layer is at time t, as the box around it. */
export function boxAt(l: { x: number; y: number; w: number; h: number; keyframes?: KeyframeTrack[] }, t: number): Box {
  const k = evalKeyframes(l.keyframes, t), r = ((k.rotation ?? 0) * Math.PI) / 180, s = k.scale ?? 1;
  const w0 = l.w * s * Math.abs(k.scaleX ?? 1), h0 = l.h * s * (k.scaleY ?? 1), c = Math.abs(Math.cos(r)), d = Math.abs(Math.sin(r));
  const w = w0 * c + h0 * d, h = w0 * d + h0 * c;
  return { x: l.x + l.w / 2 + (k.x ?? 0) - w / 2, y: l.y + l.h / 2 + (k.y ?? 0) - h / 2, w, h };
}

type Placed = { box: Box; keyframes: KeyframeTrack[] };
function placeActor(a: Actor, aspect: number, facing: Facing, contact: number, f: Frame): Placed {
  const W = f.width, H = f.height, gap = 0.01 * Math.min(W, H);
  const has = (t: Motion["type"]) => a.motions.filter((m) => m.type === t);
  const legs = travels(a), ways = headings(a, f);
  const turns = typeof facing === "number" && ways.some((d) => d !== null);
  const spins = has("spin").length > 0, swayBy = Math.max(0, ...has("sway").map((m) => m.amount!)), grow = 1 + Math.max(0, ...has("pulse").map((m) => m.amount!));
  // Half the space the picture needs around its centre, whatever it does there.
  const reach = (w: number, h: number) => {
    const r = (swayBy * Math.PI) / 180, d = Math.hypot(w, h) / 2;
    const free = spins || (turns && legs.length > 1);
    const x = free ? d : (w * Math.cos(r) + h * Math.sin(r)) / 2 + (a.onGround ? (Math.sin(r) * h) / 2 : 0), y = free ? d : (h * Math.cos(r) + w * Math.sin(r)) / 2;
    return { x: x * grow * (has("bounce").length ? 1.1 : 1), y: y * grow };
  };
  const long = a.size * Math.min(W, H);
  let w = aspect >= 1 ? long : long * aspect, h = aspect >= 1 ? long / aspect : long;
  const room = reach(w, h), tall = (a.onGround ? contact : H) - 2 * gap;
  const fit = Math.min(1, (W - 2 * gap) / (2 * room.x), tall / (2 * room.y));
  w *= fit; h *= fit;
  const need = reach(w, h), hover = Math.max(0, ...has("hover").map((m) => m.amount!)) * H;
  // A pulse grows and a spin sweeps below the centre too, so the ground line is met by the resting shape.
  const standing = contact - (spins ? Math.max(w, h) / 2 : h / 2);
  const between = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  const inX = (v: number) => between(v * W, need.x + gap, W - need.x - gap);
  const bob = Math.min(hover, Math.max(0, (H - 2 * need.y) / 2 - gap));
  const inY = (v: number) => between(v * H, need.y + bob + gap, H - need.y - bob - gap);
  // On a trip, a coordinate at or past the edge means "enter" or "leave": go fully out of sight.
  const along = (v: number, size: number, r: number, inside: (v: number) => number) => (v <= 0 ? -r - gap : v >= 1 ? size + r + gap : inside(v));
  const parts: Parts = {};

  let grounded = a.onGround && !(legs[0]?.from && legs[0].to!.y - legs[0].from.y > 0.15);
  const spot = (p: Point): Point => ({ x: along(p.x, W, need.x, inX), y: grounded ? standing : along(p.y, H, need.y + bob, inY) });
  const rest: Point = { x: inX(a.x), y: a.onGround ? standing : inY(a.y) };
  // Trips: runs of points; a new run starts only where the actor re-enters from outside.
  type Stop = Point & { t: number; out: boolean };
  const runs: Stop[][] = [];
  let at: Point = { x: a.x, y: a.y };
  legs.forEach((m, i) => {
    const run = runs[runs.length - 1], previous = run?.[run.length - 1], start = previous ? Math.max(m.start, previous.t) : m.start;
    if (m.end - start < 0.05) return;
    const from = i ? (m.from && previous?.out ? m.from : at) : m.from ?? at, to = m.to!;
    const isOut = (p: Point) => outside(p.x) || (!grounded && outside(p.y));
    if (!previous || (previous.out && m.from)) runs.push([{ ...spot(from), t: start, out: isOut(from) }]);
    else if (start > previous.t + 0.02) run.push({ ...previous, t: start });
    if (a.onGround && to.y - from.y > 0.15) grounded = true;
    if (a.onGround && from.y - to.y > 0.15) grounded = false;
    runs[runs.length - 1].push({ ...spot(to), t: m.end, out: isOut(to) });
    at = to;
  });
  const stops = runs.flat(), home: Point = [...stops].reverse().find((s) => !s.out) ?? stops[0] ?? rest;
  if (stops.length) for (const p of ["x", "y"] as const) {
    if (stops.every((s) => Math.abs(s[p] - home[p]) < 0.5)) continue;
    const keys = runs.flatMap((run, i) => {
      const part = curve(run.map((s) => ({ t: s.t, value: s[p] - home[p] })), { start: run[0].out, end: run[run.length - 1].out });
      if (i < runs.length - 1) part[part.length - 1].ease = "hold";
      if (i) part[0].t += 0.001;
      return part;
    });
    add(parts, p, keys);
  }
  // Pictures that point along a line turn with each trip; the others are mirrored when they turn back.
  const first = ways.find((d) => d !== null) ?? null, side = ways.map(sideOf).find((s) => s);
  if (legs.length > 1 && facing !== "none" && first !== null) {
    const keys: Key[] = [{ t: a.start, value: turns ? 0 : 1, ease: "hold" }];
    legs.forEach((m, i) => {
      if (ways[i] === null) return;
      const s = sideOf(ways[i]), value = turns ? turn(first - ways[i]!) : s ? (s === side ? 1 : -1) : keys[keys.length - 1].value;
      if (Math.abs(value - keys[keys.length - 1].value) > 0.5) keys.push({ t: Math.max(m.start, a.start + 0.002), value, ease: "hold" });
    });
    if (keys.length > 1) add(parts, turns ? "rotation" : "scaleX", keys);
  }

  const box: Box = { x: home.x - w / 2, y: home.y - h / 2, w, h };
  for (const m of a.motions) {
    if (m.type === "bounce" || m.type === "hop") {
      const highest = Math.min(home.y, ...stops.filter((s) => !s.out).map((s) => s.y)) - need.y - gap;
      const height = Math.min(m.amount! * H, Math.max(0, highest));
      const press = m.type === "bounce" && !spins && !turns ? 1 - Math.min(0.14, a.onGround ? 1 : gap / h) : 1;
      add(parts, "y", arcs(m.start, m.end, m.count!, height, m.type === "hop" ? 0.2 : 0, ((1 - press) * h) / 2));
      if (press < 1 && m.count! > 1) {
        add(parts, "scaleY", squash(m.start, m.end, m.count!, press));
        add(parts, "scaleX", squash(m.start, m.end, m.count!, 1.1));
      }
    } else if (m.type === "hover") add(parts, "y", wave(m.start, m.end, m.count!, -Math.min(m.amount! * H, a.onGround ? hover : bob)));
    else if (m.type === "sway") {
      add(parts, "rotation", wave(m.start, m.end, m.count!, m.amount!));
      // Something standing on the ground leans from its foot, not from its middle.
      if (a.onGround) add(parts, "x", wave(m.start, m.end, m.count!, (Math.sin((m.amount! * Math.PI) / 180) * h) / 2));
    } else if (m.type === "spin") {
      const way = side === "left" ? -1 : 1, whole = m.count! * (side ? way * Math.sign(m.count!) : 1);
      add(parts, "rotation", [{ t: m.start, value: 0, ease: LINEAR }, { t: m.end, value: 360 * whole, ease: LINEAR }]);
    } else common(parts, m, box, f);
  }
  return { box, keyframes: tracksOf(parts) };
}

const hits = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** Everywhere the layer is seen between two times. */
function sweep(p: Placed, start: number, end: number): Box[] {
  const n = Math.max(1, Math.ceil((end - start) / 0.1));
  return Array.from({ length: n + 1 }, (_, i) => boxAt({ ...p.box, keyframes: p.keyframes }, start + ((end - start) * i) / n));
}

function placeText(t: SceneText, busy: Box[], others: Box[], measure: MeasureText, f: Frame): { box: Box; fontSize: number; wrap: number; clear: boolean } {
  const W = f.width, H = f.height, pad = 0.03 * Math.min(W, H);
  // The main actor and other texts must stay clear; the remaining actors only if there is room at a good size.
  let best: { box: Box; fontSize: number; wrap: number; cost: number } | undefined, free: typeof best;
  for (const shrink of [1, 0.8, 0.62, 0.48]) {
    for (const share of [0.9, 0.44]) {
      const wrap = W * share;
      let fontSize = Math.max(14, t.size * Math.min(W, H) * shrink), size = measure(t.content, fontSize, wrap);
      while (fontSize > 14 && (size.width > wrap || size.height > H * 0.4)) { fontSize *= 0.9; size = measure(t.content, fontSize, wrap); }
      const w = Math.min(wrap, size.width), h = size.height;
      const spots = [{ x: t.x, y: t.y }, ...[0.1, 0.25, 0.5, 0.75, 0.9].flatMap((y) => [0.5, 0.25, 0.75].map((x) => ({ x, y })))
        .sort((p, q) => Math.hypot(p.x - t.x, p.y - t.y) - Math.hypot(q.x - t.x, q.y - t.y))];
      for (const p of spots) {
        const x = Math.min(W - pad - w, Math.max(pad, p.x * W - w / 2)), y = Math.min(H - pad - h, Math.max(pad, p.y * H - h / 2));
        const box = { x, y, w, h }, room = { x: x - pad / 2, y: y - pad / 2, w: w + pad, h: h + pad };
        const cost = Math.max(0, ...busy.map((b) => hits(room, b)));
        if (!best || cost < best.cost - 1) best = { box, fontSize, wrap, cost };
        if (cost === 0 && !others.some((b) => hits(room, b))) return { box, fontSize, wrap, clear: true };
        if (cost === 0) free ??= { box, fontSize, wrap, cost };
      }
    }
    if (free && shrink < 1) return { ...free, clear: true };
  }
  return free ? { ...free, clear: true } : { ...best!, clear: false };
}

export function compileScene(plan: ScenePlan, art: ({ picture: PreparedArt; facing: Facing } | null)[], opts: Frame & { id: string; frontZ: number; measure: MeasureText }): SceneLayers {
  const { width: W, height: H, id, measure } = opts, bg = plan.background, duration = plan.duration, notes: string[] = [];
  let z = opts.frontZ;
  const images: SceneImage[] = [], shapes: ShapeDetails[] = [], texts: TextDetails[] = [];
  const image = (key: string, name: string, svg: string, b: Box, start: number, end: number, keyframes: KeyframeTrack[]): SceneImage => ({
    id: `${id}-${key}`, svg, sourceFileName: `${name}.svg`, imageX: b.x, imageY: b.y, width: b.w, height: b.h, scaleX: 1, scaleY: 1,
    opacity: 1, startTime: start, endTime: end, animation: "none", zIndex: z--, ...(keyframes.length ? { keyframes } : {}),
  });
  const full = { x: 0, y: 0, w: W, h: H }, horizon = H * (1 - bg.groundHeight);
  if (bg.color2) images.push(image("bg", "Background", gradientSvg(bg.color, bg.color2, W, H), full, 0, duration, []));
  else shapes.push({ id: `${id}-bg`, kind: "rectangle", x: 0, y: 0, width: W, height: H, fill: bg.color, opacity: 1, startTime: 0, endTime: duration, zIndex: z--, animation: "none" });
  if (bg.groundColor) shapes.push({ id: `${id}-ground`, kind: "rectangle", x: 0, y: horizon, width: W, height: H - horizon, fill: bg.groundColor, opacity: 1, startTime: 0, endTime: duration, zIndex: z--, animation: "none" });

  // The nearer an actor is, the lower on the ground it stands.
  const near = [...new Set(plan.actors.filter((a) => a.onGround).map((a) => a.depth))].sort((a, b) => a - b);
  const contactOf = (a: Actor) => bg.groundHeight ? horizon + (H - horizon) * (near.length < 2 ? 0.45 : 0.08 + (0.6 * near.indexOf(a.depth)) / (near.length - 1)) : H * 0.92;
  const placed = plan.actors.map((a, i) => { const p = art[i]; return p && placeActor(a, p.picture.aspect, p.facing, contactOf(a), opts); });
  plan.actors.map((a, i) => ({ a, i })).sort((p, q) => p.a.depth - q.a.depth || p.i - q.i).forEach(({ a, i }) => {
    const p = placed[i];
    if (p) images.push(image(`actor-${i}`, art[i]!.picture.title, art[i]!.picture.svg, p.box, a.start, a.end, p.keyframes));
  });

  // The first actor with a picture is the main one.
  const main = placed.findIndex(Boolean), taken: { box: Box; start: number; end: number }[] = [];
  plan.texts.forEach((t, i) => {
    const seen = (n: number) => {
      const p = placed[n], start = Math.max(t.start, plan.actors[n]?.start), end = Math.min(t.end, plan.actors[n]?.end);
      return p && end > start ? sweep(p, start, end) : [];
    };
    const busy = [...seen(main), ...taken.filter((o) => o.start < t.end && o.end > t.start).map((o) => o.box)];
    const { box, fontSize, wrap, clear } = placeText(t, busy, plan.actors.flatMap((_, n) => (n === main ? [] : seen(n))), measure, opts);
    if (!clear) notes.push(`Text ${i + 1} could not be kept fully clear of the main actor.`);
    taken.push({ box, start: t.start, end: t.end });
    const middle = box.y + box.h / 2;
    const behind = bg.groundColor && middle > horizon ? bg.groundColor : bg.color2 ? mix(bg.color, bg.color2, middle / H) : bg.color;
    const dark = "#14213d", light = "#ffffff", textColor = contrast(t.color, behind) >= 3 ? t.color : contrast(light, behind) >= contrast(dark, behind) ? light : dark;
    if (textColor !== t.color) notes.push(`Text ${i + 1} colour changed so it can be read.`);
    const parts: Parts = {};
    if (t.entrance !== "none") common(parts, { type: t.entrance, start: t.start, end: t.end, side: "left", mode: "in" }, { ...box, x: box.x + box.w / 2 - wrap / 2, w: wrap }, opts);
    const keyframes = tracksOf(parts);
    texts.push({
      id: `${id}-text-${i}`, text: t.content, textAlign: "center", textX: box.x + box.w / 2 - wrap / 2, textY: box.y, width: wrap, height: box.h, fontSize, lineHeight: TEXT_LINE,
      fontFamily: TEXT_FONT, textColor, backgroundColor: "transparent", shadowColor: "transparent", shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
      isBold: true, isItalic: false, isUnderline: false, opacity: 1, startTime: t.start, endTime: t.end, animation: "none", zIndex: z--,
      strokeColor: contrast(light, textColor) >= contrast(dark, textColor) ? light : dark, strokeWidth: Math.round(fontSize * 0.12 * 10) / 10, ...(keyframes.length ? { keyframes } : {}),
    });
  });
  return { images, shapes, texts, duration, notes };
}

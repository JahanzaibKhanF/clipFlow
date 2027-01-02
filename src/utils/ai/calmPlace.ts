/**
 * A place for a new title when the user did not name one: where the picture is calm, at the top or bottom first, and
 * never over the main thing. It looks only at pixels, never at words. No DOM code: the pictures come from calmLook.ts.
 */
import type { TextDetails } from "../../types/types";
import { measureTextBlock } from "../measureText";
import type { EditorDocument } from "./editorPlan";
import { TITLE_ROOM } from "./titleStyle";

/** Size of the small pictures. */
export const LOOK_W = 96, LOOK_H = 54;
/** How much there is to see in every pixel, 0 to 1, at one moment of the video. */
export type Look = { at: number; busy: Float32Array };
type Rect = { x: number; y: number; width: number; height: number };

const median = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1];
/**
 * Things stand out from what is left and right of them: sky, sea and ground look alike along a row. Edges make
 * letters hard to read, and what moves attracts the eye.
 */
export function lookAt(data: ArrayLike<number>, before?: ArrayLike<number>): Float32Array {
  const out = new Float32Array(LOOK_W * LOOK_H), far = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number) => (Math.abs(a[i] - b[j]) + Math.abs(a[i + 1] - b[j + 1]) + Math.abs(a[i + 2] - b[j + 2])) / 765;
  for (let y = 0; y < LOOK_H; y++) {
    const row = [0, 1, 2].map((c) => median(Array.from({ length: LOOK_W }, (_, x) => data[(y * LOOK_W + x) * 4 + c])));
    for (let x = 0; x < LOOK_W; x++) {
      const i = (y * LOOK_W + x) * 4, edge = (x + 1 < LOOK_W ? far(data, i, data, i + 4) : 0) + (y + 1 < LOOK_H ? far(data, i, data, i + LOOK_W * 4) : 0);
      out[y * LOOK_W + x] = Math.min(1, far(data, i, row, 0) * 1.6 + edge * 1.2 + (before ? far(data, i, before, i) * 0.8 : 0));
    }
  }
  return out;
}

/** The words themselves, which are often much smaller than their box. */
function words(t: TextDetails): Rect {
  const b = measureTextBlock(t.text, t.fontSize, t.fontFamily, t.lineHeight, t.width, t.isBold, t.isItalic), width = Math.min(t.width, b.width), height = Math.min(t.height || b.height, b.height);
  return { x: t.textX + (t.width - width) * (t.textAlign === "left" ? 0 : t.textAlign === "right" ? 1 : 0.5), y: t.textY, width, height };
}
const around = (list: Rect[]): Rect => { const x = Math.min(...list.map((r) => r.x)), y = Math.min(...list.map((r) => r.y)); return { x, y, width: Math.max(...list.map((r) => r.x + r.width)) - x, height: Math.max(...list.map((r) => r.y + r.height)) - y }; };

/** How much a title at this place would cover: the average, and above all the busiest part. */
function covers(looks: Look[], r: Rect, canvas: { width: number; height: number }): number {
  const px = canvas.width / LOOK_W, py = canvas.height / LOOK_H, air = 1, seen: number[] = [];
  const x0 = Math.max(0, Math.floor(r.x / px) - air), x1 = Math.min(LOOK_W, Math.ceil((r.x + r.width) / px) + air), y0 = Math.max(0, Math.floor(r.y / py) - air), y1 = Math.min(LOOK_H, Math.ceil((r.y + r.height) / py) + air);
  for (const { busy } of looks) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) seen.push(busy[y * LOOK_W + x]);
  if (!seen.length) return 1;
  return (seen.reduce((a, v) => a + v, 0) / seen.length + seen.sort((a, b) => a - b)[Math.floor(seen.length * 0.93)]) / 2;
}

/** Top and bottom first, then the corners, the middle only when everything else covers something. */
const PLACES: [x: number, y: number, later: number][] = [[0.5, 0, 0], [0.5, 1, 0.015], [0, 0, 0.05], [1, 0, 0.05], [0, 1, 0.06], [1, 1, 0.06], [0.5, 0.25, 0.12], [0.5, 0.75, 0.12], [0.5, 0.5, 0.2]];

/** Moves the new titles together, or makes a single one a little smaller when nothing else helps. Everything else stays. */
export function placeCalmly(before: EditorDocument, next: EditorDocument, looks: Look[], canvas: { width: number; height: number }): EditorDocument {
  const old = new Set(before.texts.map((t) => t.id)), fresh = next.texts.filter((t) => !old.has(t.id) && !t.keyframes?.some((k) => k.prop === "x" || k.prop === "y"));
  if (!fresh.length || !looks.length) return next;
  const start = Math.min(...fresh.map((t) => t.startTime)), end = Math.max(...fresh.map((t) => t.endTime)), then = looks.filter((l) => l.at >= start - 0.01 && l.at <= end + 0.01), seen = then.length ? then : looks;
  // Other words at the same time are as bad as the main thing.
  const others = next.texts.filter((t) => old.has(t.id) && t.startTime < end && t.endTime > start).map(words), hits = (r: Rect) => others.some((o) => o.x < r.x + r.width && r.x < o.x + o.width && o.y < r.y + r.height && r.y < o.y + o.height);
  const margin = TITLE_ROOM.margin * Math.min(canvas.width, canvas.height), all = around(fresh.map(words)); let best: { cost: number; x: number; y: number; size: number } | undefined;
  for (const size of fresh.length === 1 ? [1, 0.75] : [1]) for (const [px, py, later] of PLACES) {
    const width = all.width * size, height = all.height * size, room = (whole: number, part: number, at: number) => (part + 2 * margin >= whole ? (whole - part) / 2 : margin + (whole - part - 2 * margin) * at);
    const r = { x: room(canvas.width, width, px), y: room(canvas.height, height, py), width, height }, cost = covers(seen, r, canvas) + later + (size < 1 ? 0.06 : 0) + (hits(r) ? 1 : 0);
    if (!best || cost < best.cost - 1e-6) best = { cost, x: r.x, y: r.y, size };
  }
  const { x, y, size } = best!, ids = new Set(fresh.map((t) => t.id));
  return { ...next, texts: next.texts.map((t) => {
    if (!ids.has(t.id)) return t;
    if (size === 1) return { ...t, textX: t.textX + x - all.x, textY: t.textY + y - all.y };
    const own = words(t), fontSize = Math.round(t.fontSize * size), width = t.width * size, height = t.height * size;
    return { ...t, fontSize, width, height, textX: x - (own.x - t.textX) * size, textY: y - (own.y - t.textY) * size };
  }) };
}

const SPOT = /\b(top|bottom|upper|lower|left|right|middle|cent(?:er|re)d?|corner|above|below|underneath|beside|next to)\b/i, MIDDLE = /\b(middle|cent(?:er|re))/i;
const spot = (text: string) => SPOT.test(text.replace(/\bfrom (?:the )?(?:top|bottom|left|right|above|below)\b/gi, " ")); // where it flies in from is no place
/**
 * The user said where the title goes. The planner's `position` counts, except a middle nobody spoke of. In the
 * request only the words after "title" are read: "a boat on the left, title Hello" says nothing about the title.
 */
export function namesPlace({ position = "", text = "", words = "" }: { position?: string; text?: string; words?: string }, said: string): boolean {
  const without = (s: string) => (words ? s.split(words).join(" ") : s), rest = /\b(?:title|text|caption|headline|heading|words?|subtitle|name)\b(.{0,80})/i.exec(without(said))?.[1] ?? "";
  const latin = /^[\u0000-\u024f\s\u2010-\u2026]*$/.test(said), invented = latin && MIDDLE.test(position) && !/\b(mid|cen)/i.test(without(said));
  return (!!position && !invented) || (!invented && spot(without(text))) || spot(rest);
}

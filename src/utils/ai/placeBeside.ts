/**
 * Puts something new right behind or in front of a layer that is there. The AI Director chooses what the new thing
 * looks like; the order, and a size and place that make sense, are worked out here, because it does not know
 * drawings and often gets the stacking numbers wrong. No DOM code: measuring is in layerBox.ts.
 */
import type { KeyframeTrack } from "../../types/types";
import type { EditorDocument } from "./editorPlan";

export type Rect = { x: number; y: number; width: number; height: number };
export type Beside = {
  kind: string; name: string; place: "behind" | "front"; /** What is really visible of the layer, in canvas pixels. */ box: Rect;
  zIndex: number; start: number; end: number; /** Its movement, so that something behind it moves along. */ motion?: KeyframeTrack[];
};
export const COVERED = "That layer fills the whole video, so nothing behind it can be seen. Make it smaller first, or ask for something in front of it.";

const right = (r: Rect) => r.x + r.width, bottom = (r: Rect) => r.y + r.height;
const overlap = (a: Rect, b: Rect) => a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);
const inside = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && right(a) <= right(b) && bottom(a) <= bottom(b);
export const coversAll = (r: Rect, canvas: { width: number; height: number }) => inside({ x: 1, y: 1, width: canvas.width - 2, height: canvas.height - 2 }, r);

/** The box with an even border around it, no wider than the canvas. */
export function boxAround(box: Rect, canvas: { width: number; height: number }): Rect {
  const short = Math.min(canvas.width, canvas.height), pad = Math.min(short * 0.06, Math.max(short * 0.015, Math.min(box.width, box.height) * 0.25));
  const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad), round = Math.round;
  return { x: round(x), y: round(y), width: round(Math.max(1, Math.min(canvas.width, right(box) + pad) - x)), height: round(Math.max(1, Math.min(canvas.height, bottom(box) + pad) - y)) };
}

/** Told to the AI Director together with the step. */
export function besideWords({ kind, name, place, box, start, end }: Beside, canvas: { width: number; height: number }): string {
  const say = (r: Rect) => `x ${Math.round(r.x)}, y ${Math.round(r.y)}, width ${Math.round(r.width)}, height ${Math.round(r.height)}`;
  return `The new part goes ${place === "behind" ? "directly behind" : "in front of"} an existing layer of kind ${kind} named ${JSON.stringify(name)}. That layer is visible at ${say(box)} (canvas pixels) from ${start} to ${end} seconds. `
    + "Only ADD the new part. Do not change, delete or repeat the existing layer. The app sets the stacking order, so leave out zIndex. "
    + `Unless the request says otherwise, use ${place === "behind" ? `${say(boxAround(box, canvas))}, so that it shows all around the layer,` : "a place on that layer"} and startTime ${start}, endTime ${end}.\n`;
}

type Row = { id: string; zIndex?: number; startTime: number; endTime: number; keyframes?: KeyframeTrack[] };
const LISTS = ["texts", "images", "blurs", "shapes", "brushes"] as const, BOXES = ["blurs", "shapes", "brushes"];

/** `drawings`: AI drawings, which the document of the AI Director leaves out. */
export function placeBeside(before: EditorDocument, next: EditorDocument, beside: Beside, drawings: { zIndex?: number }[], canvas: { width: number; height: number }): EditorDocument {
  const old = new Set(LISTS.flatMap((k) => before[k].map((l) => l.id))), z = (l: { zIndex?: number }) => l.zIndex ?? 0;
  const fresh = LISTS.flatMap((k) => (next[k] as Row[]).filter((l) => !old.has(l.id)).map((row) => ({ row, k }))).sort((a, b) => z(b.row) - z(a.row)); // back to front
  if (!fresh.length) return next;

  // Between the layer and its next neighbour, in the order the AI Director gave them. New words stay readable in front of everything.
  const others = [...LISTS.flatMap((k) => (next[k] as Row[]).filter((l) => old.has(l.id))), ...next.clips, ...drawings].map(z), at = beside.zIndex;
  const back = beside.place === "behind" ? Math.min(at + 1, ...others.filter((o) => o > at)) : at, front = beside.place === "behind" ? at : Math.max(at - 1, ...others.filter((o) => o < at)), top = Math.min(0, ...others);
  const zs = new Map(fresh.map(({ row, k }, i) => [row.id, k === "texts" && beside.place === "front" ? top - 1 - i : back - ((back - front) * (i + 1)) / (fresh.length + 1)]));

  // One frame around all new shapes: kept when it makes sense, otherwise moved and scaled as a whole.
  const boxes = fresh.filter(({ k }) => BOXES.includes(k)).map(({ row }) => row as unknown as Rect);
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y)), all = { x, y, width: Math.max(...boxes.map(right)) - x, height: Math.max(...boxes.map(bottom)) - y };
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5, unset = near(all.x, canvas.width * 0.4) && near(all.y, canvas.height * 0.4) && near(all.width, canvas.width * 0.2) && near(all.height, canvas.height * 0.2);
  const lost = boxes.length > 0 && (unset || !overlap(all, beside.box) || (beside.place === "behind" && inside(all, beside.box)));
  const to = beside.place === "behind" ? boxAround(beside.box, canvas) : beside.box, sx = to.width / all.width, sy = to.height / all.height;

  const motion = beside.place === "behind" ? (beside.motion ?? []).filter((t) => (t.prop === "x" || t.prop === "y") && t.keys.length) : [];
  const whole = Math.max(5, before.totalTime), mend = (row: Row, k: string): Row => {
    if (!zs.has(row.id)) return row;
    const still = !row.keyframes?.length, untimed = (row.startTime === 0 && near(row.endTime, whole)) || row.endTime <= beside.start || row.startTime >= beside.end, b = row as unknown as Rect;
    return {
      ...row, zIndex: zs.get(row.id),
      ...(still && untimed ? { startTime: beside.start, endTime: beside.end } : {}),
      ...(lost && BOXES.includes(k) ? { x: to.x + (b.x - all.x) * sx, y: to.y + (b.y - all.y) * sy, width: b.width * sx, height: b.height * sy } : {}),
      ...(still && motion.length && BOXES.includes(k) ? { keyframes: motion.map((t) => ({ ...t, keys: t.keys.map((key) => ({ ...key, id: crypto.randomUUID() })) })) } : {}),
    };
  };
  const placed = { ...next } as EditorDocument;
  for (const k of LISTS) (placed as any)[k] = (next[k] as Row[]).map((row) => mend(row, k));
  return placed;
}

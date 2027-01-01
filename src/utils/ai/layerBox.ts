/** Where a layer can really be seen, in canvas pixels. A drawing or a cut-out picture is often much smaller than its frame. */
import type { AppContextType } from "../../types/types";
import { measureTextBlock, measureTextInk } from "../measureText";
import { AUTHOR_HEIGHT, AUTHOR_WIDTH, GeneratedCanvasSandbox, onceSeconds } from "./generatedCanvasSandbox";
import { LOOP_SECONDS } from "./graphicsLoop";
import { COVERED, coversAll, type Beside, type Rect } from "./placeBeside";

const W = 320, H = 180, FRAMES = 8;
/** The painted part of some pictures, as fractions of their frame, and whether nothing shines through. Null: nothing can be said. */
function painted(ctx: CanvasRenderingContext2D, seen: { x0: number; y0: number; x1: number; y1: number; full: boolean }) {
  const { data } = ctx.getImageData(0, 0, W, H); let solid = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3] > 25) {
    solid++; seen.x0 = Math.min(seen.x0, x); seen.y0 = Math.min(seen.y0, y); seen.x1 = Math.max(seen.x1, x + 1); seen.y1 = Math.max(seen.y1, y + 1);
  }
  seen.full &&= solid > W * H * 0.98;
}
const nothing = () => ({ x0: W, y0: H, x1: 0, y1: 0, full: true });
const part = (frame: Rect, s: ReturnType<typeof nothing>): { box: Rect; full: boolean } => (s.x1 <= s.x0 ? { box: frame, full: false }
  : { box: { x: frame.x + (frame.width * s.x0) / W, y: frame.y + (frame.height * s.y0) / H, width: (frame.width * (s.x1 - s.x0)) / W, height: (frame.height * (s.y1 - s.y0)) / H }, full: s.full });
const small = () => Object.assign(document.createElement("canvas"), { width: W, height: H }).getContext("2d", { willReadFrequently: true })!;

/** Everything the drawing touches while it moves. */
async function drawnPart(code: string, width: number, height: number, frame: Rect, signal: AbortSignal) {
  const sandbox = new GeneratedCanvasSandbox(width, height), seen = nothing(), ctx = small(), once = onceSeconds(code);
  try {
    if (!(await sandbox.load(code)).ok) return { box: frame, full: false };
    for (let i = 0; i < FRAMES && !signal.aborted; i++) {
      const r = await sandbox.render(once ? (i * once) / (FRAMES - 1) : (i * LOOP_SECONDS) / FRAMES, W, H);
      if (!r.ok || !r.bmp) return { box: frame, full: false };
      ctx.clearRect(0, 0, W, H); ctx.drawImage(r.bmp, 0, 0, W, H); r.bmp.close(); painted(ctx, seen);
    }
    return part(frame, seen);
  } finally { sandbox.dispose(); }
}
/** The box around a turned rectangle. */
function turned(r: Rect, degrees = 0): Rect {
  const a = (degrees * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), width = r.width * c + r.height * s, height = r.width * s + r.height * c;
  return degrees ? { x: r.x + (r.width - width) / 2, y: r.y + (r.height - height) / 2, width, height } : r;
}

/** Undefined when the layer is gone or cannot be seen (sound). Throws when nothing behind it would be visible. */
export async function besideLayer(app: AppContextType, id: string, kind: string, name: string, place: Beside["place"], signal: AbortSignal): Promise<Beside | undefined> {
  const canvas = app.containerDimenions, of = <T extends { id: string }>(list: T[]) => list.find((l) => l.id === id);
  const make = (l: { zIndex?: number; rotation?: number; keyframes?: Beside["motion"] }, frame: Rect, found: { box: Rect; full: boolean }, start: number, end: number): Beside => {
    if (place === "behind" && found.full && !l.rotation && coversAll(frame, canvas)) throw new Error(COVERED);
    return { kind, name, place, box: turned(found.box, l.rotation), zIndex: l.zIndex ?? 0, start, end, motion: l.keyframes };
  };
  const text = of(app.textsDetails);
  if (text) {
    const filled = !!text.backgroundColor && text.backgroundColor !== "transparent", b = measureTextBlock(text.text, text.fontSize, text.fontFamily, text.lineHeight, text.width, text.isBold, text.isItalic);
    const width = filled ? text.width : Math.min(text.width, b.width), height = filled ? text.height : b.height, shift = text.textAlign === "left" ? 0 : text.textAlign === "right" ? 1 : 0.5;
    // Without a background only the letters count, so that a box behind them has the same border above and below.
    const ink = filled || text.curve ? null : measureTextInk(text.text, text.fontSize, text.fontFamily, text.lineHeight, text.width, text.isBold, text.isItalic);
    const box = { x: text.textX + (text.width - width) * shift, y: text.textY + (ink?.top ?? 0), width, height: ink ? ink.bottom - ink.top : height };
    return make(text, box, { box, full: false }, text.startTime, text.endTime);
  }
  const image = of(app.imagesDetails);
  if (image) {
    const frame = { x: image.imageX, y: image.imageY, width: image.width * image.scaleX, height: image.height * image.scaleY }, el = app.imageRefs[id]; let found = { box: frame, full: false };
    // Without its file, or from another website, a picture cannot be measured; then its frame counts.
    try { if (el) { const ctx = small(), seen = nothing(); ctx.drawImage(el, 0, 0, W, H); painted(ctx, seen); found = part(frame, seen); } } catch { /* its frame counts */ }
    return make(image, frame, found, image.startTime, image.endTime);
  }
  const drawing = of(app.generatedCanvasesDetails);
  if (drawing) return make(drawing, drawing, await drawnPart(drawing.code, drawing.authorWidth ?? AUTHOR_WIDTH, drawing.authorHeight ?? AUTHOR_HEIGHT, { x: drawing.x, y: drawing.y, width: drawing.width, height: drawing.height }, signal), drawing.startTime, drawing.endTime);
  const clip = of(app.clipsDetails);
  if (clip) {
    if (clip.audioOnly) return undefined;
    const box = { x: clip.x ?? 0, y: clip.y ?? 0, width: clip.width * (clip.scale ?? 1), height: clip.height * (clip.scale ?? 1) };
    return make(clip, box, { box, full: !clip.bgRemoved && !clip.chromaKey?.enabled }, clip.startPosition, clip.endPosition);
  }
  const other = of(app.shapesDetails) ?? of(app.brushesDetails) ?? of(app.blursDetails);
  if (!other) return undefined;
  const box = { x: other.x, y: other.y, width: other.width, height: other.height };
  return make(other, box, { box, full: false }, other.startTime, other.endTime);
}

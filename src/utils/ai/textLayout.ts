import { measureTextBlock } from "../measureText";
import type { EditorDocument } from "./editorPlan";
import type { TextDetails } from "../../types/types";

export interface TextLayout {
  relativeTo: string; // "canvas" or an existing video/image ID, never an inferred selection
  anchor: "top-left" | "top-center" | "top-right" | "center-left" | "center" | "center-right" | "bottom-left" | "bottom-center" | "bottom-right";
  margin?: number; // fraction of the shorter reference edge
  motion?: "none" | "left-to-right" | "right-to-left" | "top-to-bottom" | "bottom-to-top";
  duration?: number;
  allowOffscreen?: boolean;
}
type Rect = { x: number; y: number; width: number; height: number };

/** Native media boxes, not CSS preview zoom. The compositor stretches source pixels
 * into these stored boxes. Refuse animated/rotated references rather than promise
 * a static overlay will follow them. No subject/prompt matching here. */
export function layoutReference(doc: EditorDocument, canvas: { width: number; height: number }, id: string) {
  if (id === "canvas") return { x: 0, y: 0, ...canvas, start: 0, end: Math.max(5, doc.totalTime) };
  const video = doc.clips.find(c => c.id === id), image = doc.images.find(c => c.id === id);
  const media = video ?? image;
  if (!media) throw new Error("Text layout needs an existing video/image reference or the composition.");
  if ((media.rotation ?? 0) !== 0 || (media.animation && media.animation !== "none") || media.keyframes?.some(t => ["x", "y", "scale", "scaleX", "scaleY", "rotation"].includes(t.prop))) {
    throw new Error("Text layout cannot follow moving or rotated media yet. Use composition-relative placement or a stationary media layer.");
  }
  if (video && ((video.transition && video.transition !== "none") || doc.effects.some(e => e.clipId === video.id))) throw new Error("Text layout cannot track a video with clip effects or transitions. Use composition-relative placement.");
  const x = video ? video.x ?? 0 : image!.imageX, y = video ? video.y ?? 0 : image!.imageY;
  const width = video ? (video.width ?? canvas.width) * (video.scale ?? 1) : image!.width * (image!.scaleX ?? 1);
  const height = video ? (video.height ?? canvas.height) * (video.scale ?? 1) : image!.height * (image!.scaleY ?? 1);
  const left = Math.max(0, x), top = Math.max(0, y), right = Math.min(canvas.width, x + width), bottom = Math.min(canvas.height, y + height);
  if (right <= left || bottom <= top) throw new Error("The referenced media has no visible area inside the composition.");
  return { x: left, y: top, width: right - left, height: bottom - top,
    start: video ? video.startPosition : image!.startTime, end: video ? video.endPosition : image!.endTime };
}

/** Compiles semantic layout to native text values. Uses the very same font metrics
 * and wrapTextLines as Canvas/export. Explicit native dimensions/positions win;
 * impossible combinations fail atomically instead of silently shrinking them. */
export function compileTextLayout(doc: EditorDocument, canvas: { width: number; height: number }, text: TextDetails, layout: TextLayout, explicit: Record<string, unknown>, titleSize?: number): TextDetails {
  if (typeof document === "undefined") throw new Error("Automatic text layout requires the editor's Canvas font measurements.");
  const ref = layoutReference(doc, canvas, layout.relativeTo);
  const margin = Math.min(ref.width, ref.height) * (layout.margin ?? .05);
  const safe: Rect = { x: ref.x + margin, y: ref.y + margin, width: ref.width - 2 * margin, height: ref.height - 2 * margin };
  const motion = layout.motion ?? "none", moving = motion !== "none", horizontal = motion === "left-to-right" || motion === "right-to-left";
  const has = (k: string) => Object.hasOwn(explicit, k);
  const startTime = has("startTime") ? text.startTime : ref.start, endTime = has("endTime") ? text.endTime : ref.end;
  if (!(endTime > startTime) || (layout.relativeTo !== "canvas" && (startTime < ref.start || endTime > ref.end))) throw new Error("Text timing must fit inside the referenced media's visible timeline range.");
  const duration = layout.duration ?? Math.min(3, endTime - startTime);
  if (moving && (duration <= 0 || startTime + duration > endTime)) throw new Error("Text motion duration exceeds the text's visible time. Extend its duration or shorten the motion.");
  // Keep room for travel, not a composition-wide box that cannot move safely.
  const maxWidth = has("width") ? text.width : safe.width * (moving && horizontal ? .65 : 1);
  const maxHeight = has("height") ? text.height : safe.height * (moving && !horizontal ? .65 : 1);
  if (maxWidth <= 0 || maxHeight <= 0) throw new Error("The reference is too small for readable text.");
  let fontSize = has("fontSize") ? text.fontSize : Math.max(8, Math.min(72, Math.min(ref.width, ref.height) * .065));
  const measure = () => measureTextBlock(text.text, fontSize, text.fontFamily, text.lineHeight, maxWidth, text.isBold, text.isItalic);
  let block = measure();
  // Prefer a short title on one line. Longer content may wrap; never silently
  // override a requested font size. wrapTextLines is shared with the renderer.
  const preferredLines = Math.max(1, text.text.split("\n").length, Math.ceil(text.text.length / 65));
  if (!has("fontSize") && titleSize) {
    // A title may take two or three lines before it becomes small: a tall video is narrow.
    const largest = Math.max(8, Math.round(Math.min(ref.width, ref.height) * titleSize));
    for (let lines = text.text.split("\n").length, more = 0; ; lines++, more++) {
      fontSize = largest; block = measure();
      while (fontSize > 8 && (block.lines > lines || block.overflow || block.height > maxHeight)) { fontSize--; block = measure(); }
      if (fontSize >= largest * .7 || more >= Math.min(3, text.text.trim().split(/\s+/).length - 1)) break;
    }
  } else if (!has("fontSize")) {
    while (fontSize > 8 && (block.lines > preferredLines || block.overflow || block.height > maxHeight)) {
      fontSize = Math.max(8, Math.floor(fontSize - 1)); block = measure();
    }
  }
  const width = has("width") ? text.width : block.width, height = has("height") ? text.height : block.height;
  if (block.overflow || block.height > height + .01) throw new Error("The requested text size/box cannot fit its content. Increase the box or reduce the font size.");
  const alignX = layout.anchor.endsWith("left") ? 0 : layout.anchor.endsWith("right") ? 1 : .5;
  const alignY = layout.anchor.startsWith("top") ? 0 : layout.anchor.startsWith("bottom") ? 1 : .5;
  const textX = has("textX") ? text.textX : safe.x + (safe.width - width) * alignX;
  const textY = has("textY") ? text.textY : safe.y + (safe.height - height) * alignY;
  const tracks = [...(text.keyframes ?? [])];
  if (moving) {
    if (tracks.some(t => t.prop === "x" || t.prop === "y") || (text.animation && text.animation !== "none")) throw new Error("Choose layout motion or explicit position keyframes/preset, not both.");
    const reverse = motion === "right-to-left" || motion === "bottom-to-top";
    const base = horizontal ? textX : textY, extent = horizontal ? width : height;
    const near = (horizontal ? safe.x : safe.y) - (layout.allowOffscreen ? extent : 0);
    const far = (horizontal ? safe.x + safe.width : safe.y + safe.height) - (layout.allowOffscreen ? 0 : extent);
    if (far - near < 1) throw new Error("There is no room for visible text movement. Use a smaller text size or a larger reference.");
    tracks.push({ prop: horizontal ? "x" : "y", keys: [
      { id: `${text.id}:layout-start`, t: startTime, value: (reverse ? far : near) - base, ease: [0, 0, 1, 1] },
      { id: `${text.id}:layout-end`, t: startTime + duration, value: (reverse ? near : far) - base, ease: [0, 0, 1, 1] },
    ] });
  }
  if (!layout.allowOffscreen) {
    if ((text.rotation ?? 0) !== 0 || (text.curve ?? 0) !== 0 || (text.animation && text.animation !== "none") || tracks.some(t => !["x", "y", "opacity"].includes(t.prop))) throw new Error("Safe text layout supports translation and opacity. Rotating, scaling, curved text and presets require explicit unrestricted placement.");
    // Standard native easing stays between its keys. Check extrema, not just the
    // base box: that also covers multi-segment translations during playback.
    if (tracks.some(t => ["x", "y"].includes(t.prop) && t.keys.some(k => Array.isArray(k.ease) && (k.ease[1] < 0 || k.ease[1] > 1 || k.ease[3] < 0 || k.ease[3] > 1)))) throw new Error("Safe text layout needs easing that stays between its keyframes.");
    const xs = [0, ...(tracks.find(t => t.prop === "x")?.keys.map(k => k.value) ?? [])];
    const ys = [0, ...(tracks.find(t => t.prop === "y")?.keys.map(k => k.value) ?? [])];
    const decoration = (text.strokeWidth ?? 0) / 2 + (text.shadowColor && text.shadowColor !== "transparent" ? (text.shadowBlur ?? 0) * 2 + Math.max(Math.abs(text.shadowOffsetX ?? 0), Math.abs(text.shadowOffsetY ?? 0)) : 0);
    if (textX + Math.min(...xs) - decoration < ref.x || textY + Math.min(...ys) - decoration < ref.y || textX + Math.max(...xs) + width + decoration > ref.x + ref.width + .01 || textY + Math.max(...ys) + height + decoration > ref.y + ref.height + .01) throw new Error("The requested text size, position or animation leaves the visible reference. Choose a smaller size/position, or explicitly request off-screen motion.");
  }
  return { ...text, fontSize, width, height, textX, textY, startTime, endTime,
    textAlign: has("textAlign") ? text.textAlign : alignX === 0 ? "left" : alignX === 1 ? "right" : "center", keyframes: tracks };
}

export async function prepareLayoutFonts(plan: { operations: { layout?: TextLayout; values?: Record<string, unknown> }[] }) {
  if (typeof document === "undefined" || !document.fonts) return;
  await Promise.all(plan.operations.filter(o => o.layout).map(o => {
    const v = o.values ?? {};
    return document.fonts.load(`${v.isItalic ? "italic" : "normal"} ${v.isBold ? "bold" : "normal"} ${v.fontSize ?? 32}px "${v.fontFamily ?? "Inter"}"`);
  }));
}

import { measureTextBlock } from "../measureText";
import type { TextDetails } from "../../types/types";
import { applyPlan, type EditorDocument, type EditorPlan } from "./editorPlan";

/** How titles of the prompt box look. Only fonts, styles and animations the app already has.
 * What the user or the editing AI chose is never replaced: a look only fills what is missing. */
type Values = Record<string, unknown>;
type Canvas = { width: number; height: number };
/** `fontSize`: of the finished title, so that shadows and glows grow with it. */
type Look = { font?: string; bold?: boolean; animation?: string; style?: (fontSize: number, colour: string) => Values; note?: string };

export const TITLE_FONT = "Space Grotesk";
/** The size of a new title and its distance from the edges, as parts of the shorter side. */
export const TITLE_ROOM = { size: .1, margin: .08 };
const WHITE = "#FFFFFF";
const luminance = (hex: string) => {
  const h = /^#[0-9a-f]{3}$/i.test(hex) ? hex.slice(1).replace(/./g, "$&$&") : hex.slice(1, 7), n = parseInt(h, 16);
  return Number.isNaN(n) ? 1 : (.299 * (n >> 16) + .587 * ((n >> 8) & 255) + .114 * (n & 255)) / 255;
};
const px = (n: number) => Math.round(n * 10) / 10;
/** Readable on any background: dark behind light letters, light behind dark ones. */
const softShadow = (size: number, colour: string): Values =>
  ({ shadowColor: luminance(colour) < .35 ? "#FFFFFFB3" : "#000000B3", shadowBlur: px(Math.min(24, size * .16)), shadowOffsetX: 0, shadowOffsetY: px(Math.min(8, size * .04)) });
const PLAIN: Look = { font: TITLE_FONT, bold: true, animation: "fadeInOut", style: softShadow };

/** General style words, never subjects. */
const LOOKS: [RegExp, Look][] = [
  [/\b(neon|glow(?:ing|s)?)\b/, { animation: "fadeInOut", style: (size, colour) => {
    // A colour the title already has stays the colour of the light.
    const light = colour.toUpperCase() !== WHITE && luminance(colour) >= .2 ? colour : "#FF2BD6";
    return { textColor: light === colour ? colour : "#FFE3FA", shadowColor: light, shadowBlur: px(Math.min(60, size * .4)), shadowOffsetX: 0, shadowOffsetY: 0, strokeColor: light, strokeWidth: px(Math.max(1, size * .02)) };
  } }],
  [/\b(elegant|classy|luxur(?:y|ious)|refined)\b/, { font: "Times New Roman", bold: false, animation: "fadeInOut", style: (size, colour) => ({ ...(colour.toUpperCase() === WHITE ? { textColor: "#F7EFDD" } : {}), ...softShadow(size, colour) }) }],
  [/\b(typewriter|type ?writer|typed|typing|letter by letter)\b/, { font: "JetBrains Mono", bold: false, animation: "typewriter", style: softShadow, note: "Letters cannot appear one by one yet, so I used a typewriter-like font and a slow fade in." }],
  [/\b(hand ?writ(?:ten|ing)|script|cursive)\b/, { font: "Caveat", bold: true, animation: "fadeInOut", style: softShadow }],
  [/\b(comic|cartoon|playful)\b/, { font: "Bangers", bold: false, animation: "bounceIn", style: softShadow }],
  [/\b(cinematic|movie|film)\b/, { font: "Bebas Neue", bold: false, animation: "fadeInOut", style: softShadow }],
  [/\b(retro|vintage)\b/, { font: "Righteous", bold: false, animation: "fadeInOut", style: softShadow }],
];
const COMES = "(?:slid(?:e|es|ing)|fl(?:y|ies|ying)|com(?:e|es|ing)|mov(?:e|es|ing))(?: it)? in(?:to (?:the )?\\w+)?";
const SLIDES: [RegExp, string][] = [
  [new RegExp(`\\b${COMES} from (?:the )?left\\b`), "slideIn"], [new RegExp(`\\b${COMES} from (?:the )?right\\b`), "slideInRight"],
  [new RegExp(`\\b${COMES} from (?:the )?(?:top|above)\\b`), "slideDown"], [new RegExp(`\\b${COMES} from (?:the )?(?:bottom|below)\\b`), "slideUp"],
];
const FONTS = [TITLE_FONT, ...LOOKS.flatMap(([, look]) => look.font ?? [])];

/** The request without the words that are shown: a title that says "Neon" does not ask for neon. */
function wishes(prompt: string, shown: string[]) {
  let words = prompt;
  for (const text of shown) if (text.trim()) words = words.split(text).join(" ");
  words = words.replace(/["\u201c][^"\u201d]*["\u201d]/g, " ").toLowerCase().replace(/[\u2019]/g, "'");
  const wanted = words.replace(/\b(?:not|no|without|isn't|less|instead of|don't make it|remove the|stop the)\s+(?:(?:a|an|the|so|too|any|be|look)\s+)*[\w-]+/g, " ");
  const no = (what: string) => new RegExp(`\\b(?:no|without|remove the|keep the|same|don't change the|leave the)\\s+(?:(?:any|its|same|old)\\s+)*(?:${what})\\b`).test(words) || /\bplain\b/.test(words);
  const look = LOOKS.find(([said]) => said.test(wanted))?.[1], slide = SLIDES.find(([said]) => said.test(wanted))?.[1];
  return { look, slide, arial: /\barial\b/.test(words), keepFont: no("font|letters|lettering"), noShadow: no("shadows?|glow"), noMotion: no("animations?|motion|movement|fades?|fading") || /\b(static|still)\b/.test(words), keepColour: no("colou?rs?") };
}

/** Loaded before a title is measured; otherwise its box would fit another font. */
export async function loadTitleFonts(words: string) {
  if (typeof document === "undefined" || !document.fonts) return;
  const load = Promise.all([...new Set(FONTS)].flatMap((f) => ["normal", "bold"].map((w) => document.fonts.load(`${w} 32px "${f}"`, words).catch(() => []))));
  await Promise.race([load, new Promise((done) => setTimeout(done, 4000))]);
}

const HELD = ["animation", "shadowColor", "shadowBlur", "shadowOffsetX", "shadowOffsetY", "strokeColor", "strokeWidth"];
const missing = (values: Values, has: (field: string) => boolean) => Object.fromEntries(Object.entries(values).filter(([field]) => !has(field)));

/** Applies the plan of a prompt box step, with the look of its titles. Same input, same result. */
export function applyWithTitles(doc: EditorDocument, plan: EditorPlan, canvas: Canvas, prompt: string): { doc: EditorDocument; note?: string } {
  const old = new Map(doc.texts.map((t) => [t.id, t]));
  const shown = [...doc.texts.map((t) => t.text), ...plan.operations.flatMap((op) => (op.layer === "text" && typeof op.values?.text === "string" ? [op.values.text] : []))];
  const wish = wishes(prompt, shown), short = Math.min(canvas.width, canvas.height);
  /** Fields of the look that wait until the place and size of the title are known. */
  const held: { id?: string; explicit: Values }[] = [];
  let note: string | undefined;

  const operations = plan.operations.map((op) => {
    const before = op.action === "update" && op.targetId ? old.get(op.targetId) : undefined;
    if (op.layer !== "text" || !(op.action === "add" || (before && (wish.look || wish.slide)))) return op;
    const look: Look = op.action === "add" ? { ...PLAIN, ...wish.look } : wish.look ?? {}, values: Values = { ...op.values };
    // A model often fills in these although nobody asked for them.
    if (values.fontFamily === "Arial" && !wish.arial) delete values.fontFamily;
    if (values.shadowColor === "transparent") for (const f of ["shadowColor", "shadowBlur", "shadowOffsetX", "shadowOffsetY"]) delete values[f];
    if (values.animation === "none") delete values.animation;
    if (wish.slide) values.animation = wish.slide;
    // A text that a glow is added to keeps the font somebody chose for it.
    if (look.font && !Object.hasOwn(values, "fontFamily") && !(before && wish.keepFont)) {
      values.fontFamily = look.font;
      if (look.bold !== undefined && !Object.hasOwn(values, "isBold")) values.isBold = look.bold;
    }
    const placed = ["textX", "textY", "width", "height"].some((f) => Object.hasOwn(values, f));
    let layout = op.layout ?? (op.action === "add" && !placed ? { relativeTo: "canvas", anchor: "center" as const } : undefined);
    if (layout) layout = { ...layout, margin: layout.margin ?? TITLE_ROOM.margin, ...(wish.slide ? { motion: "none" as const } : {}) };
    else if (op.action === "add" && !Object.hasOwn(values, "fontSize")) values.fontSize = Math.round(short * TITLE_ROOM.size);
    const explicit = Object.fromEntries(HELD.filter((f) => Object.hasOwn(values, f)).map((f) => [f, values[f]]));
    held.push({ id: before?.id, explicit: { ...explicit, ...(Object.hasOwn(values, "textColor") ? { textColor: values.textColor } : {}) } });
    for (const f of HELD) delete values[f];
    if (before && !Object.keys(values).length && !layout) values.text = before.text; // an update needs a field; the look follows below
    if (wish.look?.note && !Object.hasOwn(explicit, "animation")) note = wish.look.note;
    return { ...op, values, ...(layout ? { layout } : {}) } as typeof op;
  });
  if (!held.length) return { doc: applyPlan(doc, plan, canvas), note };
  // Checked as the AI wrote it: held fields are not part of the plan that is applied.
  const next = applyPlan(doc, { ...plan, operations }, canvas, TITLE_ROOM.size), fresh = next.texts.filter((t) => !old.has(t.id));
  let added = 0;
  const waiting = held.map((h) => ({ ...h, id: h.id ?? fresh[added++]?.id }));
  const texts = next.texts.map((text) => waiting.filter((h) => h.id === text.id).reduce<TextDetails>((t, { explicit }) => {
    const before = old.get(t.id), look: Look = before ? wish.look ?? {} : { ...PLAIN, ...wish.look }, has = (f: string) => Object.hasOwn(explicit, f);
    const own = has("shadowColor") || (!before && has("shadowBlur"));
    let style = missing(look.style?.(t.fontSize, t.textColor ?? WHITE) ?? {}, has);
    if (own) style = missing(style, (f) => f.startsWith("shadow"));
    if (wish.noShadow) style = missing(style, (f) => f.startsWith("shadow") || f.startsWith("stroke"));
    if (before && wish.keepColour) delete style.textColor;
    const moves = (t.keyframes ?? []).some((k) => k.prop === "opacity"), animation = wish.noMotion || moves ? undefined : look.animation;
    const done = { ...t, ...(animation && (!before || look.animation === "typewriter") ? { animation } : {}), ...style, ...explicit } as TextDetails;
    return inside(before ? refit(before, done, canvas) : done, canvas);
  }, text));
  return { doc: { ...next, texts }, note };
}

/** A shadow or glow must not be cut at the edge of the picture. */
function inside(text: TextDetails, canvas: Canvas): TextDetails {
  if (!text.shadowColor || text.shadowColor === "transparent" || !text.shadowBlur) return text;
  const room = Math.min(text.textX, text.textY, canvas.width - text.textX - text.width!, canvas.height - text.textY - text.height!);
  const most = Math.max(4, (room - Math.max(Math.abs(text.shadowOffsetX ?? 0), Math.abs(text.shadowOffsetY ?? 0))) / 2);
  return room > 0 && text.shadowBlur > most ? { ...text, shadowBlur: px(most) } : text;
}

/** Another font is wider or narrower: the title keeps its number of lines, its middle and its place in the picture. */
function refit(before: TextDetails, text: TextDetails, canvas: Canvas): TextDetails {
  if (before.fontFamily === text.fontFamily && !!before.isBold === !!text.isBold) return text;
  const measure = (t: TextDetails, size: number, width: number) => measureTextBlock(t.text, size, t.fontFamily, t.lineHeight ?? 1.2, width, t.isBold, t.isItalic);
  const width = before.width ?? canvas.width * .6, was = measure(before, before.fontSize, width), widest = Math.max(width, canvas.width - 2 * TITLE_ROOM.margin * Math.min(canvas.width, canvas.height));
  let fontSize = text.fontSize, now = measure(text, fontSize, widest);
  while (fontSize > 8 && (now.lines > was.lines || now.overflow)) now = measure(text, --fontSize, widest);
  const next = Math.max(now.width, width - was.width > 4 ? Math.min(width, widest) : 0), height = Math.max(now.height, (before.height ?? 0) - was.height > 4 ? before.height! : 0);
  const middle = text.textX + (width - next) * (text.textAlign === "left" ? 0 : text.textAlign === "right" ? 1 : .5), top = text.textY + ((before.height ?? height) - height) / 2;
  const within = (at: number, size: number, all: number) => Math.max(0, Math.min(all - size, at));
  return { ...text, fontSize, width: next, height, textX: within(middle, next, canvas.width), textY: within(top, height, canvas.height) };
}

/** The sentence the AI wrote when only something similar exists. */
export const closestNote = (summary: string) => /^closest:\s*(.{8,160})$/i.exec(summary.replace(/\s+/g, " ").trim())?.[1];

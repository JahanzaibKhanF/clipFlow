import { layoutReference, compileTextLayout, type TextLayout } from "./textLayout";
import type { AudioDetails, BlurDetails, BrushDetails, ClipDetails, ClipEffectDetails, ImageDetails, LayerOrder, ShapeDetails, TextDetails } from "../../types/types";

export interface EditorDocument {
  clips: ClipDetails[]; texts: TextDetails[]; images: ImageDetails[]; blurs: BlurDetails[];
  shapes: ShapeDetails[]; brushes: BrushDetails[]; audio: AudioDetails[];
  effects: ClipEffectDetails[]; layerOrder: LayerOrder[]; totalTime: number;
}

type Schema = {
  title?: string; description?: string;
  anyOf?: Schema[];
  type?: string; enum?: readonly unknown[]; properties?: Record<string, Schema>; required?: string[];
  additionalProperties?: boolean; items?: Schema; minItems?: number; maxItems?: number;
  minimum?: number; maximum?: number; maxLength?: number; minLength?: number; pattern?: string;
};
const num = (minimum: number, maximum: number): Schema => ({ type: "number", minimum, maximum });
const str = (maxLength = 200): Schema => ({ type: "string", maxLength });
const choice = (...values: string[]): Schema => ({ type: "string", enum: values });
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: "object", properties, required, additionalProperties: false });
const list = (items: Schema, maxItems: number, minItems = 0): Schema => ({ type: "array", items, maxItems, minItems });
const bool: Schema = { type: "boolean" };
const color: Schema = { type: "string", pattern: "^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|transparent)$" };
const time = num(0, 3600);
const position = num(-16384, 16384);
const size = num(1, 8192);
export const AI_ANIMATIONS = ["none", "slideIn", "slideInRight", "slideUp", "slideDown", "fadeIn", "fadeOut", "fadeInOut", "zoomIn", "rotateIn", "pulse", "bounceIn", "wiggle", "typewriter", "drawIn"];
export const AI_TRANSITIONS = ["none", "crossDissolve", "dipToBlack", "dipToWhite", "filmDissolve", "wipeLeftToRight", "wipeTopToBottom", "slideIn", "push", "zoom", "morphCut", "fadeIn", "slideUp", "slideRight", "flipIn", "blurIn", "scaleIn"];
const keyframes = list(obj({
  prop: choice("x", "y", "scale", "scaleX", "scaleY", "rotation", "opacity", "blur", "curve"),
  keys: list(obj({ t: time, value: num(-16384, 16384), ease: choice("linear", "smooth", "easeIn", "easeOut", "easeInOut", "hold") }, ["t", "value"]), 64, 1),
}, ["prop", "keys"]), 9);
const common: Record<string, Schema> = {
  width: size, height: size, rotation: num(-3600, 3600), opacity: num(0, 1),
  startTime: time, endTime: time, zIndex: num(-10000, 10000),
  animation: choice(...AI_ANIMATIONS), keyframes,
};
const xy = { x: position, y: position };
const chromaKey = obj({ enabled: bool, color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" }, tolerance: num(0, 1), edgeFeather: num(0.01, 1), edgeThin: num(-1, 1) }, ["enabled", "color", "tolerance", "edgeFeather", "edgeThin"]);
const grading = obj({ brightness: num(0, 3), contrast: num(0, 3), saturation: num(0, 3), temperature: num(-100, 100) }, ["brightness", "contrast", "saturation", "temperature"]);
export const FIELD_SCHEMAS: Record<string, Record<string, Schema>> = {
  shape: { ...common, ...xy, kind: choice("rectangle", "ellipse", "polygon"), fill: color, stroke: color, strokeWidth: num(0, 100), sides: { type: "integer", minimum: 3, maximum: 12 } },
  brush: { ...common, ...xy, drawDuration: num(0.05, 3600), smooth: bool, closed: bool, fill: color, points: list(obj({ x: num(0, 1), y: num(0, 1) }, ["x", "y"]), 256, 2), color, strokeWidth: num(1, 100) },
  text: { ...common, textAlign: choice("left", "center", "right"), text: str(2000), textX: position, textY: position, fontSize: num(8, 600), lineHeight: num(0.5, 4),
    fontFamily: choice("Inter", "Arial", "Space Grotesk", "Anton", "Bebas Neue", "Oswald", "Permanent Marker", "Caveat", "Archivo Black", "Righteous", "Bangers", "JetBrains Mono", "Times New Roman"),
    textColor: color, backgroundColor: color, isBold: bool, isItalic: bool, isUnderline: bool,
    shadowColor: color, shadowBlur: num(0, 100), shadowOffsetX: num(-100, 100), shadowOffsetY: num(-100, 100),
    fillMode: choice("solid", "gradient"), gradientColorStart: color, gradientColorEnd: color, gradientAngle: num(-360, 360), strokeColor: color, strokeWidth: num(0, 100), curve: num(-100, 100) },
  image: { ...common, imageX: position, imageY: position, scaleX: num(0.01, 20), scaleY: num(0.01, 20), colorAdjustments: grading, chromaKey },
  blur: { ...xy, width: size, height: size, startTime: time, endTime: time, blurAmount: num(0, 100), zIndex: common.zIndex, keyframes },
  video: { ...xy, width: size, height: size, scale: num(0.01, 20), rotation: common.rotation, zIndex: common.zIndex,
    muted: bool, animation: common.animation, transition: choice(...AI_TRANSITIONS), keyframes, colorAdjustments: grading, chromaKey },
  audio: { volume: num(0, 1), muted: bool },
};
// Documentation lives on the actual validated fields, so tool inspection and
// constrained generation share the same contract. These are tool semantics,
// never prompt matching or predefined drawings.
const FIELD_HELP: Record<string, string> = {
  width: "Bounding-box width in canvas pixels.", height: "Bounding-box height in canvas pixels.",
  x: "Base left position in canvas pixels; animation x is an offset from this position.",
  y: "Base top position in canvas pixels; positive y goes down.",
  textAlign: "Horizontal alignment of each wrapped line inside the text box: left, center or right.",
  textX: "Text box left position in canvas pixels.", textY: "Text box top position in canvas pixels.",
  imageX: "Image left position in canvas pixels.", imageY: "Image top position in canvas pixels.",
  rotation: "Base rotation in degrees.", opacity: "Visibility: 0 is invisible, 1 is fully opaque.",
  startTime: "Layer visibility begins at this absolute timeline second.",
  endTime: "Layer visibility ends at this absolute timeline second; must exceed startTime.",
  zIndex: "Stacking order: smaller numbers appear in front. Add background parts before foreground parts.",
  animation: "Optional built-in animation preset. Use keyframes for precise requested movement; omit unrequested animation.",
  keyframes: "Animation tracks. One track per property; distinct absolute timeline times per track. Updates replace matching tracks; [] clears all tracks.",
  prop: "Animated property: x/y are pixel offsets from the base position; negative y moves up. Scale is a multiplier; rotation is degrees; opacity is 0..1; blur is 0..100; curve is -100..100 and text only.",
  keys: "Ordered animation samples. Use at least two distinct times to create movement, within the layer's visible time window.",
  t: "Absolute timeline time in seconds, not a frame number or delay.",
  value: "Value for this track's property: scale/scaleX/scaleY 0.01..20, opacity 0..1, blur 0..100, curve -100..100; x/y pixels, rotation degrees.",
  ease: "Interpolation toward the next sample: linear constant speed, easeIn accelerates, easeOut decelerates, easeInOut/smooth soften movement, hold keeps the value until the next sample.",
  kind: "Primitive geometry only: rectangle, ellipse, or regular polygon. Compose several parts or use brush contours for other silhouettes.",
  fill: "Interior color as hexadecimal or transparent; a brush fill requires a closed contour.",
  stroke: "Shape outline color as hexadecimal or transparent.", strokeWidth: "Outline or brush line thickness in pixels; text/shape allow 0 for no outline.",
  sides: "Number of vertices for a regular polygon, integer 3..12; irrelevant to rectangles and ellipses.",
  drawDuration: "Seconds to trace a brush path when animation is drawIn, starting at startTime. Afterwards the complete drawing stays visible until endTime. Omit for a one-second reveal.",
  smooth: "Interpolate the brush points into a smooth curve instead of straight line segments.",
  closed: "Connect the final brush point to the first to form a closed contour. Use at least three points for a filled silhouette.",
  points: "Ordered custom contour points normalized to this brush's box, each coordinate 0..1. Separate disconnected strokes into separate brush layers.",
  color: "Brush line color as hexadecimal or transparent; does not set text color or interior fill.",
  text: "Only the words or Unicode characters to display, preserving requested spelling, case and punctuation. Exclude styling, repetition and animation instructions unless explicitly requested as literal text.",
  fontSize: "Text size in pixels; choose a size that fits the box and requested repetitions.",
  lineHeight: "Line spacing multiplier relative to font size.", fontFamily: "Typeface from the supported font names.",
  textColor: "Color of the displayed letters for solid text, as hexadecimal. This is the field for requests to color text.",
  backgroundColor: "Color behind the text box, not the letter color. Use transparent for no background.",
  isBold: "True makes the letters bold; false uses normal weight.", isItalic: "True slants the letters.", isUnderline: "True underlines the letters.",
  shadowColor: "Text shadow color; transparent disables visible shadow.", shadowBlur: "Text shadow softness in pixels.",
  shadowOffsetX: "Horizontal text shadow displacement in pixels; positive is right.", shadowOffsetY: "Vertical text shadow displacement in pixels; positive is down.",
  fillMode: "Use solid for one textColor, gradient for a blend of gradientColorStart and gradientColorEnd.",
  gradientColorStart: "First text gradient color in hexadecimal.", gradientColorEnd: "Second text gradient color in hexadecimal.",
  gradientAngle: "Text gradient direction in degrees.", strokeColor: "Text outline color, not the letter fill.",
  curve: "Text curvature from -100 to 100; 0 is straight.",
  scale: "Uniform size multiplier: 1 is original size.", scaleX: "Horizontal size multiplier: 1 is original width.", scaleY: "Vertical size multiplier: 1 is original height.",
  chromaKey: "Live color-screen removal on this existing video/image, shared by preview and WebCodecs export. Supply all five settings. This is NOT subject segmentation of arbitrary backgrounds.",
  enabled: "Whether this color-key filter is active.",
  tolerance: "Normalized RGB-distance threshold, 0..1. Larger values remove more colors; start conservatively.",
  edgeFeather: "Soft-edge width, .01..1; .12 is the manual default.",
  edgeThin: "Shrink (negative) or grow (positive) the remaining foreground edge, -1..1; 0 leaves it unchanged.",
  colorAdjustments: "Media color correction; provide all four values when setting this object.",
  brightness: "Brightness multiplier; 1 is unchanged.", contrast: "Contrast multiplier; 1 is unchanged.", saturation: "Color saturation multiplier; 1 is unchanged, 0 is grayscale.",
  temperature: "Color temperature adjustment: negative cooler, positive warmer, 0 unchanged.",
  blurAmount: "Strength of the rectangular blur region, 0..100.",
  muted: "True silences audio. Muting a video also mutes its linked audio.",
  volume: "Audio gain from 0 (silent) to 1 (full volume).",
  transition: "Supported video transition preset; applies to existing video media.",
};
function describeFields(fields: Record<string, Schema>, parent = ""): Record<string, Schema> {
  return Object.fromEntries(Object.entries(fields).map(([name, schema]) => {
    const description = parent === "chromaKey" && name === "color" ? "Backdrop color to remove, six-digit hex RGB. Use the actual requested screen color; do not guess an arbitrary background." : parent === "points" && (name === "x" || name === "y")
      ? `Normalized ${name === "x" ? "horizontal" : "vertical"} position inside the brush box, from 0 to 1.`
      : FIELD_HELP[name];
    if (!description) throw new Error(`Missing AI field documentation: ${name}`);
    const result: Schema = { ...schema, title: name.replace(/([A-Z])/g, " $1").replace(/^./, c => c.toUpperCase()), description };
    if (schema.properties) result.properties = describeFields(schema.properties, name);
    if (schema.items) result.items = { ...schema.items, ...(schema.items.properties ? { properties: describeFields(schema.items.properties, name) } : {}) };
    return [name, result];
  }));
}
for (const layer of Object.keys(FIELD_SCHEMAS)) {
  const fields = FIELD_SCHEMAS[layer];
  if (fields.keyframes) {
    const props = layer === "blur" ? ["x", "y", "blur"] : layer === "text"
      ? [...keyframes.items!.properties!.prop.enum!] : keyframes.items!.properties!.prop.enum!.filter(p => p !== "curve");
    fields.keyframes = { ...keyframes, items: { ...keyframes.items!, properties: { ...keyframes.items!.properties!, prop: choice(...props as string[]) } } };
  }
  FIELD_SCHEMAS[layer] = describeFields(fields);
}

/** One action registry drives constrained decoding and executor eligibility.
 * Field payloads remain FIELD_SCHEMAS; all mutations stay in applyPlan. */
export const EDIT_ACTIONS: Record<string, { title: string; layers: string[]; args: string[]; description: string }> = {
  add: { title: "Add native layer", layers: ["text", "shape", "brush", "blur"], args: ["values"], description: "Create editable native overlays; media must already be imported." },
  update: { title: "Edit existing layer", layers: Object.keys(FIELD_SCHEMAS), args: ["targetId", "values"], description: "Change supported properties, including video/image chromaKey, colorAdjustments and transforms; audio volume/mute." },
  delete: { title: "Delete existing layer", layers: Object.keys(FIELD_SCHEMAS), args: ["targetId"], description: "Remove a layer; video deletion also removes its linked audio and effects." },
  move: { title: "Move on timeline", layers: Object.keys(FIELD_SCHEMAS), args: ["targetId", "at"], description: "Scheduling ONLY: at is the new start in timeline seconds. For spatial travel use update.values.keyframes x/y and preserve timing. The model-facing action name is moveOnTimeline. Shifts associated timing." },
  split: { title: "Split video", layers: ["video"], args: ["targetId", "at"], description: "at is strictly inside the clip in timeline seconds. Normal speed and no clip effects only. New right-half ID is assigned by editor; do not invent it for subsequent steps." },
  trim: { title: "Trim video", layers: ["video"], args: ["targetId", "sourceStart", "sourceEnd"], description: "Keep a source-second range inside the existing trim; normal speed and no clip effects only. Timeline start is preserved." },
};
export const UNAVAILABLE_AI_CAPABILITIES = {
  removeBackground: "Automatic subject background removal is not connected to AI yet. The manual BG Remove panel processes the selected video frame by frame, but transparent encoding and original audio need verification. For a known solid screen, use chromaKey instead; never silently substitute it for subject segmentation.",
  clipEffects: "Stacked shake, wiggle, color burst, particles and gradient sweep are manual-only; use the Effects panel. Basic colorAdjustments and animation/keyframes are available to AI.",
  speed: "Speed changes and ramps are manual-only. AI cannot safely retime their source, audio and keyframes yet.",
  captions: "Automatic speech transcription is manual-only through Captions. AI may edit existing text but cannot hear or transcribe the attached video.",
  enhance: "Video enhancement is manual-only through Enhance; AI has no processing action for it.",
  mediaGeneration: "AI cannot generate or import video/audio files, inspect their pixels, or hear their content. Refer to existing timeline IDs and labels; ask for clarification when visual information is needed.",
};
export function editorCapabilityRegistry() {
  return { actions: EDIT_ACTIONS, layers: FIELD_SCHEMAS, unavailable: UNAVAILABLE_AI_CAPABILITIES };
}

export const TEXT_LAYOUT_SCHEMA: Schema = obj({
  relativeTo: { ...str(100), description: "canvas or an existing video/image ID. Never infer selected media from an unrelated mute/edit instruction." },
  anchor: choice("top-left", "top-center", "top-right", "center-left", "center", "center-right", "bottom-left", "bottom-center", "bottom-right"),
  margin: num(0, .25), motion: choice("none", "left-to-right", "right-to-left", "top-to-bottom", "bottom-to-top"),
  duration: num(.1, 3600), allowOffscreen: bool,
}, ["relativeTo", "anchor"]);

export const PLAN_SCHEMA: Schema = obj({
  version: { type: "integer", enum: [1], title: "Protocol version", description: "Use version 1 for native editor operations." }, summary: { ...str(500), title: "Outcome or clarification", description: "Describe actual edits, or ask a specific question with operations empty when essential details are missing." },
  operations: list({ anyOf: Object.entries(FIELD_SCHEMAS).map(([layer, fields]) => obj({
    action: choice(...Object.keys(EDIT_ACTIONS)),
    layer: choice(layer), targetId: str(100), values: obj(fields), ...(layer === "text" ? { layout: TEXT_LAYOUT_SCHEMA } : {}),
    at: time, sourceStart: time, sourceEnd: time,
  }, ["action", "layer"])) }, 80),
}, ["version", "summary", "operations"]);

/** Validates exactly the JSON Schema subset above, including every nested field. */
export function validateSchema(value: unknown, schema: Schema, path = "response"): void {
  if (schema.anyOf) {
    const layer = value && typeof value === "object" ? (value as Record<string, unknown>).layer : undefined;
    const branch = schema.anyOf.find(candidate => candidate.properties?.layer?.enum?.includes(layer));
    if (!branch) throw new Error(`${path}: unsupported layer type`);
    validateSchema(value, branch, path);
    return;
  }
  const fail = (why: string): never => { throw new Error(`${path}: ${why}`); };
  if (schema.enum && !schema.enum.includes(value)) fail(`unsupported value${schema.enum.length <= 20 ? `; use one of ${schema.enum.map((v) => JSON.stringify(v)).join(", ")}` : ""}`);
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("expected an object");
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!Object.hasOwn(record, key)) fail(`missing ${key}`);
    for (const [key, entry] of Object.entries(record)) {
      if (!Object.hasOwn(schema.properties ?? {}, key)) fail(`unsupported field ${key}`);
      validateSchema(entry, schema.properties![key], `${path}.${key}`);
    }
  } else if (schema.type === "array") {
    if (!Array.isArray(value)) fail("expected an array");
    const items = value as unknown[];
    if (items.length < (schema.minItems ?? 0) || items.length > (schema.maxItems ?? Infinity)) fail("too few or too many items");
    items.forEach((entry, i) => validateSchema(entry, schema.items!, `${path}[${i}]`));
  } else if (schema.type === "number" || schema.type === "integer") {
    if (typeof value !== "number" || !Number.isFinite(value)) fail("expected a finite number");
    const n = value as number;
    if (schema.type === "integer" && !Number.isInteger(n)) fail("expected an integer");
    if (n < (schema.minimum ?? -Infinity) || n > (schema.maximum ?? Infinity)) fail(`number outside supported range ${schema.minimum ?? "-infinity"}..${schema.maximum ?? "infinity"}; received ${n}`);
  } else if (schema.type === "string") {
    if (typeof value !== "string") fail("expected text");
    const s = value as string;
    if (s.length > (schema.maxLength ?? Infinity) || s.length < (schema.minLength ?? 0)) fail("text too long or too short");
    if (schema.pattern && !new RegExp(schema.pattern).test(s)) fail("unsupported format");
  } else if (schema.type === "boolean" && typeof value !== "boolean") fail("expected true or false");
}

type Layer = keyof typeof FIELD_SCHEMAS;
type Operation = { layout?: TextLayout; action: string; layer: Layer; targetId?: string; values?: Record<string, unknown>; at?: number; sourceStart?: number; sourceEnd?: number };
export interface EditorPlan { version: 1; summary: string; operations: Operation[] }
const collection: Record<string, keyof EditorDocument> = { shape: "shapes", brush: "brushes", text: "texts", image: "images", blur: "blurs", video: "clips", audio: "audio" };
const EASES: Record<string, unknown> = { linear: [0, 0, 1, 1], smooth: [0.33, 0, 0.67, 1], easeIn: [0.42, 0, 1, 1], easeOut: [0, 0, 0.58, 1], easeInOut: [0.42, 0, 0.58, 1], hold: "hold" };

export function parsePlan(raw: string): EditorPlan {
  if (raw.length > 200000) throw new Error("The model response is too large.");
  let plan: unknown;
  try { plan = JSON.parse(raw); } catch { throw new Error("The model did not return valid JSON. Try again or choose another model."); }
  // Small models sometimes repeat the layer discriminator inside its values,
  // or use familiar text-property names. Translate only unambiguous aliases;
  // unknown fields and conflicting values still fail normal strict validation.
  if (plan && typeof plan === "object" && Array.isArray((plan as EditorPlan).operations)) {
    for (const operation of (plan as EditorPlan).operations) {
      if (!operation || operation.layer !== "text" || !operation.values || typeof operation.values !== "object" || Array.isArray(operation.values)) continue;
      const values = operation.values;
      if (values.kind === "text") delete values.kind;
      const aliases: Record<string, string> = { x: "textX", y: "textY", color: "textColor", bold: "isBold", italic: "isItalic", underline: "isUnderline" };
      for (const [alias, canonical] of Object.entries(aliases)) {
        if (!Object.hasOwn(values, alias)) continue;
        if (Object.hasOwn(values, canonical) && values[canonical] !== values[alias]) throw new Error(`Conflicting text properties: ${alias} and ${canonical}.`);
        values[canonical] = values[alias];
        delete values[alias];
      }
      const colors: Record<string, string> = { red: "#FF0000", green: "#008000", blue: "#0000FF", white: "#FFFFFF", black: "#000000", yellow: "#FFFF00", orange: "#FFA500", purple: "#800080", pink: "#FFC0CB" };
      if (typeof values.textColor === "string" && Object.hasOwn(colors, values.textColor.toLowerCase())) values.textColor = colors[values.textColor.toLowerCase()];
    }
  }
  validateSchema(plan, PLAN_SCHEMA);
  return plan as EditorPlan;
}

function normalizeValues(values: Record<string, unknown>, layer: string) {
  validateSchema(values, obj(FIELD_SCHEMAS[layer]), `${layer} properties`);
  const result = { ...values };
  if (Array.isArray(result.keyframes)) {
    const props = new Set<string>();
    result.keyframes = result.keyframes.map((track: { prop: string; keys: { t: number; value: number; ease?: string }[] }) => {
      if (props.has(track.prop)) throw new Error("Duplicate keyframe tracks.");
      props.add(track.prop);
      if (track.prop === "curve" && layer !== "text") throw new Error("Curve keyframes apply only to text.");
      const keys = [...track.keys].sort((a, b) => a.t - b.t);
      keys.forEach((key, i) => {
        if (i && key.t === keys[i - 1].t) throw new Error("Keyframe times must be unique.");
        if (["scale", "scaleX", "scaleY"].includes(track.prop) && (key.value < 0.01 || key.value > 20)) throw new Error("Scale keyframes must be between 0.01 and 20.");
        if (track.prop === "opacity" && (key.value < 0 || key.value > 1)) throw new Error("Opacity keyframes must be between 0 and 1.");
        if (track.prop === "blur" && (key.value < 0 || key.value > 100)) throw new Error("Blur keyframes must be between 0 and 100.");
        if (track.prop === "curve" && Math.abs(key.value) > 100) throw new Error("Curve keyframes must be between -100 and 100.");
      });
      return { prop: track.prop, keys: keys.map(k => ({ ...k, id: crypto.randomUUID(), ease: EASES[k.ease ?? "linear"] })) };
    });
  }
  return result;
}

// Build a new document first: any invalid operation rejects the ENTIRE plan.
// Media URLs, File objects, asset IDs and source filenames never come from the model.
/** `titleSize`: how big a text with an automatic layout may be, as a part of the shorter side; see `titleStyle.ts`. */
export function applyPlan(doc: EditorDocument, plan: EditorPlan, canvas: { width: number; height: number }, titleSize?: number): EditorDocument {
  validateSchema(plan, PLAN_SCHEMA);
  const next: EditorDocument = { ...doc, clips: [...doc.clips], texts: [...doc.texts], images: [...doc.images], blurs: [...doc.blurs], shapes: [...doc.shapes], brushes: [...doc.brushes], audio: [...doc.audio], effects: [...doc.effects] };
  let z = Math.min(0, ...[...doc.clips, ...doc.texts, ...doc.images, ...doc.blurs, ...doc.shapes, ...doc.brushes].map(l => l.zIndex ?? 0));
  const layouts = new Map<string, { layout: TextLayout; explicit: Record<string, unknown> }>();
  for (const op of plan.operations) {
    if (op.layout && (op.layer !== "text" || !["add", "update"].includes(op.action))) throw new Error("Text layout is only available when adding or updating text.");
    if (!EDIT_ACTIONS[op.action]?.layers.includes(op.layer)) throw new Error(`Unsupported ${op.action} operation for ${op.layer}. No changes were applied.`);
    const field = collection[op.layer];
    // Heterogeneous collections are narrowed and validated by the layer schema above.
    const rows = next[field] as unknown as Record<string, any>[];
    const values = normalizeValues(op.values ?? {}, op.layer);
    const index = rows.findIndex(row => row.id === op.targetId);
    if (op.action === "add") {
      if (!["shape", "text", "brush", "blur"].includes(op.layer)) throw new Error("Import media yourself before asking AI to edit it.");
      if (op.targetId || op.at !== undefined || op.sourceStart !== undefined || op.sourceEnd !== undefined) throw new Error("Unsupported fields for add.");
      const base = { id: crypto.randomUUID(), x: canvas.width * 0.4, y: canvas.height * 0.4, width: canvas.width * 0.2, height: canvas.height * 0.2, startTime: 0, endTime: Math.max(5, doc.totalTime), zIndex: --z };
      let added: Record<string, any>;
      if (op.layer === "shape") added = { ...base, kind: "ellipse", fill: "#FFC531", opacity: 1, animation: "none", ...values };
      else if (op.layer === "brush") {
        if (!values.points) throw new Error("A brush needs at least two points.");
        added = { ...base, color: "#FFFFFF", strokeWidth: 5, opacity: 1, animation: "none", ...values };
      } else if (op.layer === "blur") added = { ...base, blurAmount: 12, ...values };
      else {
        if (typeof values.text !== "string" || !values.text.trim()) throw new Error("A text layer needs text.");
        const { x, y, ...textBase } = base;
        added = { ...textBase, width: canvas.width * 0.6, textX: canvas.width * 0.2, textY: y, fontSize: 64, lineHeight: 1.2, fontFamily: "Inter", textColor: "#FFFFFF", backgroundColor: "transparent", shadowColor: "transparent", shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, isBold: false, isItalic: false, isUnderline: false, opacity: 1, animation: "none", ...values };
      }
      for (const track of added.keyframes ?? []) {
        if (track.keys.length > 1 && track.keys.every((key: { value: number }) => key.value === track.keys[0].value)) {
          throw new Error(`New ${op.layer}: ${track.prop} keyframes are constant. Use the base property for static placement, or distinct values for requested animation.`);
        }
      }
      checkWindow(added, op.layer);
      rows.push(added);
      if (op.layout) layouts.set(added.id, { layout: op.layout, explicit: op.values ?? {} });
    } else {
      if (index === -1) throw new Error(`The ${op.layer} layer no longer exists. Generate again for the current scene.`);
      const original = rows[index];
      if (op.action === "update") {
        if ((!Object.keys(values).length && !op.layout) || op.at !== undefined || op.sourceStart !== undefined || op.sourceEnd !== undefined) throw new Error("An update needs supported properties only.");
        const updated = { ...original, ...values };
        if (Array.isArray(values.keyframes) && values.keyframes.length) {
          const replacements = new Set(values.keyframes.map(track => track.prop));
          updated.keyframes = [...(original.keyframes ?? []).filter((track: { prop: string }) => !replacements.has(track.prop)), ...values.keyframes];
        }
        checkWindow(updated, op.layer);
        rows[index] = updated;
        const pending = layouts.get(original.id);
        if (op.layout || pending) layouts.set(original.id, { layout: op.layout ?? pending!.layout, explicit: { ...pending?.explicit, ...op.values } });
        if (op.layer === "video" && typeof values.muted === "boolean") next.audio = next.audio.map(a => a.clipId === original.id ? { ...a, muted: values.muted as boolean } : a);
      } else {
        if (Object.keys(values).length) throw new Error("Only add/update accept properties.");
        if (op.action === "delete") {
          if (op.at !== undefined || op.sourceStart !== undefined || op.sourceEnd !== undefined) throw new Error("Unsupported fields for delete.");
          rows.splice(index, 1);
          if (op.layer === "video") { next.audio = next.audio.filter(a => a.clipId !== original.id); next.effects = next.effects.filter(e => e.clipId !== original.id); }
        } else if (op.action === "move") {
          if (op.at === undefined || op.sourceStart !== undefined || op.sourceEnd !== undefined) throw new Error("Move needs a timeline time in at.");
          const start = op.layer === "video" ? "startPosition" : "startTime";
          const end = op.layer === "video" ? "endPosition" : "endTime";
          const delta = op.at - original[start];
          const moved = { ...original, [start]: op.at, [end]: original[end] + delta };
          if (original.keyframes) moved.keyframes = original.keyframes.map((t: any) => ({ ...t, keys: t.keys.map((k: any) => ({ ...k, t: k.t + delta })) }));
          checkWindow(moved, op.layer);
          rows[index] = moved;
          if (op.layer === "video") next.audio = next.audio.flatMap(a => {
            if (a.clipId !== original.id) return [a];
            const startTime = Math.max(0, a.startTime + delta), endTime = a.endTime + delta;
            return endTime > startTime ? [{ ...a, startTime, endTime }] : [];
          });
        } else if (op.action === "split" || op.action === "trim") {
          if (op.layer !== "video") throw new Error("Split and trim operate on video clips.");
          if (original.speed && original.speed !== 1) throw new Error("AI cutting currently requires normal-speed clips. Use the timeline for speed-ramped clips.");
          if (next.effects.some(e => e.clipId === original.id)) throw new Error("Use the timeline to cut clips with effects.");
          const sourceStart = original.startTime ?? 0;
          const sourceEnd = original.endTime ?? original.duration;
          if (op.action === "split") {
            if (op.at === undefined || op.sourceStart !== undefined || op.sourceEnd !== undefined || op.at <= original.startPosition + 0.05 || op.at >= original.endPosition - 0.05) throw new Error("Split time must be inside the clip.");
            const at = op.at;
            const cut = sourceStart + at - original.startPosition;
            if (cut >= sourceEnd) throw new Error("Split time exceeds source media.");
            const rightId = crypto.randomUUID();
            rows.splice(index, 1, { ...original, endPosition: at, endTime: cut, transition: "none" }, { ...original, id: rightId, startPosition: at, startTime: cut });
            next.audio = next.audio.flatMap(a => {
              if (a.clipId !== original.id || a.endTime <= at) return [a];
              if (a.startTime >= at) return [{ ...a, clipId: rightId }];
              return [{ ...a, endTime: at }, { ...a, id: crypto.randomUUID(), clipId: rightId, startTime: at }];
            });
          } else {
            const lo = op.sourceStart, hi = op.sourceEnd;
            if (op.at !== undefined || lo === undefined || hi === undefined || lo < sourceStart || hi > sourceEnd || hi - lo < 0.05) throw new Error("Trim must keep a valid range inside the existing source range.");
            const endPosition = original.startPosition + hi - lo;
            rows[index] = { ...original, startTime: lo, endTime: hi, endPosition };
            next.audio = next.audio.flatMap(a => {
              if (a.clipId !== original.id) return [a];
              const startTime = Math.max(a.startTime, original.startPosition), endTime = Math.min(a.endTime, endPosition);
              return endTime > startTime ? [{ ...a, startTime, endTime }] : [];
            });
          }
        }
      }
    }
  }
  const visuals = [...next.texts, ...next.images, ...next.blurs, ...next.shapes, ...next.brushes];
  if (next.clips.length + visuals.length > 500) throw new Error("This would exceed the AI editor's 500-layer limit.");
  next.totalTime = Math.max(doc.totalTime, ...next.clips.map(c => c.endPosition), ...visuals.map(l => l.endTime), ...next.audio.map(a => a.endTime));
  // Resolve against the final transaction's media geometry, regardless of whether
  // a media transform appeared before or after the title in the model's plan.
  next.texts = next.texts.map(text => {
    const pending = layouts.get(text.id);
    if (!pending) return text;
    const laidOut = compileTextLayout(next, canvas, text, pending.layout, pending.explicit, titleSize);
    checkWindow(laidOut, "text");
    return laidOut;
  });
  return next;
}
function checkWindow(row: Record<string, any>, layer: string) {
  if (layer === "brush" && row.closed && row.points?.length < 3) throw new Error("A closed pen path needs at least three points.");
  const start = layer === "video" ? row.startPosition : row.startTime;
  const end = layer === "video" ? row.endPosition : row.endTime;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > 3600) throw new Error("Layer timing must have a positive duration within one hour.");
  for (const track of row.keyframes ?? []) for (const key of track.keys) {
    if (key.t < 0 || key.t > 3600) throw new Error("Moving this layer would put keyframes outside the supported timeline.");
  }
}

/** Removes media URLs, Files and cloud metadata; only edit-relevant data goes to the assistant. */
export function sceneForModel(doc: EditorDocument, canvas?: { width: number; height: number }) {
  const sources = [...new Set(doc.clips.map(c => c.src))];
  return Object.fromEntries(Object.entries(collection).map(([layer, field]) => [layer, (doc[field] as { id: string }[]).map((row, index) => {
    const source = row as Record<string, unknown>;
    const keys = ["id", ...Object.keys(FIELD_SCHEMAS[layer]), "startTime", "endTime", ...(layer === "video" ? ["startPosition", "endPosition", "duration", "sourceDuration", "speed"] : []), ...(layer === "audio" ? ["clipId"] : [])];
    const metadata: Record<string, unknown> = {
      label: `${layer[0].toUpperCase() + layer.slice(1)} ${index + 1}`,
      timelineStart: layer === "video" ? source.startPosition : source.startTime,
      timelineEnd: layer === "video" ? source.endPosition : source.endTime,
    };
    if (layer === "video") Object.assign(metadata, {
      sourceRef: `source-${sources.indexOf(source.src as string) + 1}`,
      sourceStart: source.startTime ?? 0, sourceEnd: source.endTime ?? source.duration,
      mediaAvailable: !!source.src, backgroundRemoved: !!source.bgRemoved,
      linkedAudioIds: doc.audio.filter(a => a.clipId === row.id).map(a => a.id),
      effects: doc.effects.filter(e => e.clipId === row.id).map(e => ({ type: e.type, startTime: e.startTime, endTime: e.endTime })),
    });
    if (source.audioOnly) metadata.soundOnly = true; // music: volume, mute, trim and timing only
    else if (canvas && (layer === "video" || layer === "image")) {
      metadata.fitMode = "stored-box"; // source stretches into the native box; viewport zoom is unrelated
      try { metadata.layoutBounds = layoutReference(doc, canvas, row.id); }
      catch (err) { metadata.layoutUnavailable = (err as Error).message; }
    }
    if (layer === "image") metadata.mediaAvailable = !!source.src;
    return { ...Object.fromEntries(keys.filter(k => source[k] !== undefined).map(k => [k, source[k]])), ...metadata };
  })]));
}

/** Validate and prepare one atomic native transaction. This never changes React
 * state or evaluates model code. The caller commits once via applyAiDocument. */
export function executeEditorPlan(doc: EditorDocument, plan: EditorPlan, canvas: { width: number; height: number }): EditorDocument {
  const next = applyPlan(doc, plan, canvas);
  if (!plan.operations.length) throw new Error(`No edits applied. ${plan.summary || "The assistant did not provide a supported operation. Please specify the target layer and edit."}`);
  if (sameEditorDocument(doc, next)) throw new Error("No edits applied: those settings already match the timeline. The assistant did not change your media.");
  return next;
}

/** Ignore immutable no-op array/object replacements, but never ignore changed
 * values or replaced media objects when checking an in-flight AI transaction. */
export function sameEditorDocument(a: unknown, b: unknown): boolean {
  return editorDocumentDifference(a, b) === null;
}

/** First changed field, without logging document contents or private media URLs.
 * Missing optional properties and explicit undefined have identical editor meaning. */
export function editorDocumentDifference(a: unknown, b: unknown, path = "document"): string | null {
  if (Object.is(a, b)) return null;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return path;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return path + ".length";
    for (let i = 0; i < a.length; i++) {
      const difference = editorDocumentDifference(a[i], b[i], `${path}[${i}]`);
      if (difference) return difference;
    }
    return null;
  }
  // File/Blob replacements remain conflicts even when their metadata matches.
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return path;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const difference = editorDocumentDifference(left[key], right[key], `${path}.${key}`);
    if (difference) return difference;
  }
  return null;
}

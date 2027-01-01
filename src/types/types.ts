import type { EditorDocument } from "../utils/ai/editorPlan";
import React from "react";
import { ChromaKeySettings } from "../utils/chromaKey";

// ── Keyframes ────────────────────────────────────────────────────────────
// User-authored per-property animation, layered ON TOP of the preset
// `animation` string (which stays as the quick entrance/exit). Every value
// is RELATIVE to the layer's resting value so turning a track on never
// teleports anything: x/y are px offsets, scale/scaleX/scaleY multipliers
// (1 = unchanged), rotation degrees added, opacity a 0..1 multiplier, blur
// px added, curve points added to the layer's base curve (text only, same
// "base + offset" convention as rotation — see TextDetails.curve).
// Evaluated by src/utils/keyframes.ts, composited in compositeFrame.ts so
// both the live preview and the WebCodecs export get them (the FFmpeg
// fallback does not — same lim.as clip effects).
export type KfProp = "x" | "y" | "scale" | "scaleX" | "scaleY" | "rotation" | "opacity" | "blur" | "curve";

export interface Keyframe {
  id: string;
  t: number;               // seconds, ABSOLUTE on the master timeline
  value: number;
  // Cubic-bezier control points ([x1,y1,x2,y2], 0..1) for the segment that
  // STARTS at this keyframe. Omitted = linear. "hold" = step (no interp).
  ease?: [number, number, number, number] | "hold";
}

export interface KeyframeTrack {
  prop: KfProp;
  keys: Keyframe[];        // kept sorted by t
}

export interface TextDetails {
  id: string;
  text: string;
  textAlign?: "left" | "center" | "right";
  textX: number;
  textY: number;
  width: number;
  height: number;
  fontSize: number;
  lineHeight: number;
  fontFamily: string;
  textColor: string;
  backgroundColor: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  isBold: boolean;
  isItalic: boolean;
  isUnderline: boolean;
  opacity: number;
  startTime: number;
  endTime: number;
  animation: string;
  // Static rotation (degrees), set via the on-canvas rotate handle. Additive
  // with any animation/keyframe rotation, same "base + offset" pattern as
  // keyframes.ts (0 = unrotated).
  rotation?: number;
  zIndex?: number;
  keyframes?: KeyframeTrack[];
  // ── Stylized text ────────────────────────────────────────────────────
  // Undefined/"solid" = plain `textColor` fill, same as always. "gradient"
  // fills the glyphs with a two-stop linear gradient instead — `textColor`
  // stays as the fallback for any place that doesn't understand gradients
  // (e.g. thumbnails), so it's never cleared when switching modes.
  fillMode?: "solid" | "gradient";
  gradientColorStart?: string;
  gradientColorEnd?: string;
  gradientAngle?: number; // degrees, 0 = left→right
  // Outline, separate from the drop-shadow fields above. 0/undefined width
  // or a "transparent" color = no outline.
  strokeColor?: string;
  strokeWidth?: number;
  // Arcs the whole line along a circle instead of wrapping normally: -100
  // (full smile, bows downward) .. 0 (flat, default) .. 100 (full arch,
  // bows upward). Non-zero disables wrapping — curved text is always drawn
  // as one line.
  curve?: number;
}

export interface ImageDetails {
  id: string;
  src: string;
  image: File;
  imageX: number;
  imageY: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  opacity?: number;
  startTime: number;
  endTime: number;
  animation: string;
  rotation?: number;
  zIndex?: number;
  keyframes?: KeyframeTrack[];
  colorAdjustments?: ColorAdjustments;
  // The real original filename on disk (e.g. "vacation.jpg") — separate
  // from `id`, which is only ever an internal uuid. This is what relinking
  // a project's local media folder actually matches against; without it
  // there's nothing to match a re-picked file to at all.
  sourceFileName?: string;
  // Manual green/blue-screen removal, same as clips — see utils/chromaKey.ts.
  chromaKey?: ChromaKeySettings;
}

/**
 * Color adjustments — manual grading controls, same set every normal video
 * editor has. Applied identically in the live canvas preview, the
 * WebCodecs export path, and the FFmpeg fallback path (see
 * compositeFrame.ts and clientRender.ts) so what you see while editing is
 * what actually renders.
 */
export interface ColorAdjustments {
  brightness: number;  // 1 = unchanged, 0 = black, 2 = double
  contrast: number;    // 1 = unchanged
  saturation: number;  // 1 = unchanged, 0 = grayscale
  temperature: number; // -100 (cool/blue) .. 0 (neutral) .. 100 (warm/orange)
}

export const DEFAULT_COLOR_ADJUSTMENTS: ColorAdjustments = {
  brightness: 1, contrast: 1, saturation: 1, temperature: 0,
};

export interface ClipDetails {
  duration: number;
  startTime: number | null;
  endTime: number | null;
  startPosition: number;
  endPosition: number;
  id: string;
  name?: string;
  src: string;
  video: string;
  transition: string;
  x: number;
  y: number;
  scale: number;
  rotation?: number;
  width: number;
  height: number;
  muted?: boolean;
  // Entrance/exit preset — same engine + field as text/image
  // (computeAnimState), so a clip can fade/slide/zoom in exactly like a
  // text or image layer. Omitted/"none" = no animation.
  animation?: string;
  zIndex?: number;
  keyframes?: KeyframeTrack[];
  colorAdjustments?: ColorAdjustments;
  // Full duration of the underlying source file, independent of how much of
  // it this clip actually uses (startTime..endTime). Only set for clips
  // placed via a template slot, where the slot constrains the clip to a
  // fixed duration that may be shorter than the source asset — this is what
  // lets the template clip range selector know how far it can scrub.
  sourceDuration?: number;
  // Speed multiplier (or ramp) applied on export/preview. See
  // utils/speedRamp.ts for the ramp-curve shape when this is an array.
  speed?: number | SpeedRampPoint[];
  // The real original filename on disk (e.g. "vacation.mp4") — separate
  // from `video`, which is an internal synthetic identifier
  // ("video{timestamp}_{index}") used to group clips that share the same
  // underlying source file (e.g. two halves of a split clip). Relinking a
  // project's local media folder matches against THIS field, not `video` —
  // a picked file's real name can never match a synthetic internal id, and
  // matching against `video` (which earlier code did) meant relinking
  // never actually worked for any project, ever.
  sourceFileName?: string;
  /** Music: a sound file without a picture. Width and height are 0, and nothing is drawn for it. */
  audioOnly?: boolean;
  // Set once AI background removal has been applied to this clip. `src` then
  // points at the transparent WebM (cached locally in bgRemovedStore.ts,
  // synced to Cloudinary at `url`). On reopen, useBgRemovedRestore rebuilds
  // `src` from the local blob (or `url`) instead of the original file.
  bgRemoved?: {
    assetId: string;
    url?: string;      // Cloudinary secure_url (cross-device copy)
    publicId?: string; // Cloudinary public_id — needed to delete the asset
  };
  // Manual green/blue-screen removal — a live per-frame color-distance
  // filter (see utils/chromaKey.ts), distinct from `bgRemoved` above (which
  // is AI segmentation baked into a re-encoded transparent file). No re-encode,
  // instant sliders, works on any solid-color backdrop.
  chromaKey?: ChromaKeySettings;
}

// A single control point in a speed ramp: at `atFraction` (0..1 through the
// clip's own trimmed duration), play back at `speedMultiplier`× — values are
// linearly interpolated between points, so e.g. [ {0,0.3}, {0.5,0.3},
// {0.55,3}, {1,3} ] holds slow-mo then snaps to fast motion.
export interface SpeedRampPoint {
  atFraction: number;
  speedMultiplier: number;
}

// Clip-level visual effects — layered on top of a clip's video during its
// active time range, rendered by compositeFrame.ts (so both live preview
// AND the WebCodecs export path get them automatically; the FFmpeg fallback
// path does NOT support these, since it builds its own separate ffmpeg
// filter graph rather than using the canvas compositor — documented at the
// call site in clientRender.ts).
export type ClipEffectType = "shake" | "wiggle" | "colorBurst" | "particles" | "gradientOverlay";

export interface ClipEffectDetails {
  id: string;
  clipId: string;
  type: ClipEffectType;
  startTime: number; // in the CLIP's own on-timeline window (startPosition..endPosition), seconds from clip start
  endTime: number;
  intensity: number;   // 0..1, meaning depends on type (jitter amount, wiggle angle, burst count, etc.)
  color: string;        // primary color (colorBurst/particles/gradientOverlay)
  secondaryColor?: string; // gradientOverlay's second stop
}

export interface BlurDetails {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  blurAmount: number;
  startTime: number;
  endTime: number;
  zIndex?: number;
  keyframes?: KeyframeTrack[];
}

// ── Shapes ───────────────────────────────────────────────────────────────
// A vector shape layer: rectangle, ellipse, or regular polygon (sides 3..12,
// so "triangle" is just polygon-with-3-sides). "Solid" (an After Effects
// style flat-color layer) is a quick-add PRESET of this — a full-canvas
// rectangle with a fill and no stroke — not a separate type. An "empty"
// (outline-only) shape is just fill:"transparent" plus a set stroke.
export type ShapeKind = "rectangle" | "ellipse" | "polygon";

export interface ShapeDetails {
  id: string;
  kind: ShapeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  fill?: string;         // hex, or "transparent" for a stroke-only shape
  stroke?: string;
  strokeWidth?: number;  // 0/undefined = no stroke
  sides?: number;        // polygon only, 3..12
  opacity?: number;
  startTime: number;
  endTime: number;
  zIndex?: number;
  animation?: string;
  keyframes?: KeyframeTrack[];
}

// ── Generated canvas ─────────────────────────────────────────────────────
// A layer whose pixels come from model-generated Canvas-drawing code (Graphics
// Agent, see app/experiments/graphics-agent and src/utils/ai/generatedCanvasSandbox.ts)
// instead of a user-authored shape/image. Geometrically identical to ShapeDetails — a
// resizable/rotatable bounding box — since compositeFrame.ts just draws whatever frame
// the sandbox last rendered into that box, the same way it draws an ImageDetails'
// <img>. `code` always defines `function draw(ctx, t, w, h)`; `t` is the layer's own
// local animation clock, wrapped every `periodSeconds` (see loopPhase in
// app/experiments/graphics-agent/loop.ts) so the same master-timeline time always
// produces the same frame — required for a scrub/export to be reproducible.
export interface GeneratedCanvasDetails {
  id: string;
  code: string;
  prompt?: string;
  periodSeconds?: number;
  /** Only for a movement that plays once ("// once: 8" in `code`): how many seconds of it are cut off at the beginning. Negative: its first picture is held that long. */
  movementStart?: number;
  /** Canvas size `code` was written for and is always called with, whatever size the
   *  layer is drawn at. Absent on older layers: 640x360 (see generatedCanvasSandbox.ts). */
  authorWidth?: number;
  authorHeight?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  opacity?: number;
  startTime: number;
  endTime: number;
  zIndex?: number;
  animation?: string;
  keyframes?: KeyframeTrack[];
}

// ── Brush ────────────────────────────────────────────────────────────────
// A freehand-drawn stroke. Points are normalized 0..1 within the stroke's
// OWN bounding box (x/y/width/height) — same trick a resizable image uses —
// so resizing/scaling the layer (including via a scale keyframe) just
// scales the box the path is drawn into, instead of needing to re-record
// the stroke geometry.
export interface BrushPoint {
  x: number;
  y: number;
}

export interface BrushDetails {
  /** Duration of progressive path tracing for the drawIn preset. */
  drawDuration?: number;
  id: string;
  points: BrushPoint[];
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  strokeWidth: number;
  smooth?: boolean;
  closed?: boolean;
  fill?: string;
  opacity?: number;
  rotation?: number;
  startTime: number;
  endTime: number;
  zIndex?: number;
  animation?: string;
  keyframes?: KeyframeTrack[];
}

export interface AudioDetails {
  id: string;
  /** which video clip this audio belongs to */
  clipId: string;
  name: string;
  startTime: number;
  endTime: number;
  volume: number;   // 0–1
  muted: boolean;
}

export type TransitionFrame = {
  id: string;
  frame: File;
  frameSrc: string;
};

export type AspectRatio =
  | "original"
  | "16:9"
  | "9:16"
  | "1:1"
  | "4:5"
  | "3:4"
  | "xfeeds"
  | "ytshorts"
  | "instareels"
  | "tiktok";

export type LayerType = "video" | "audio" | "image" | "text" | "blur" | "shape" | "brush" | "generatedCanvas";

export interface LayerOrder {
  type: LayerType;
  zIndex: number;
}



// Template slot — one video clip slot in a CapCut-style template
export interface TemplateSlot {
  slotIndex: number;
  label: string;
  durationSecs: number;
  file?: File;
  objectUrl?: string;
}

export interface ActiveTemplate {
  templateId: string;
  templateName: string;
  accentColor: string;
  coverImage: string | null;
  aspectRatio: string;
  slots: TemplateSlot[];
}

export interface RenderJob {
  jobId: string;
  name: string;          // e.g. "video1.mp4"
  processName: string;
  progress: number;
  logs: string[];
  cancelled: boolean;
  videoUrl?: string;     // set when completed (local blob: URL)
  error?: string;
  /** What the user should know about a finished export. */
  note?: string;
}

export interface AppContextType {
  aiConversation: React.MutableRefObject<import("../utils/ai/conversation").ConversationTurn[]>;
  previewScale: number | null;
  setPreviewScale: React.Dispatch<React.SetStateAction<number | null>>;
  timelineZoom: number;
  setTimelineZoom: React.Dispatch<React.SetStateAction<number>>;
  primaryVideoDimensions: { width: number; height: number };
  setPrimaryVideoDimensions: React.Dispatch<React.SetStateAction<{ width: number; height: number }>>;
  containerDimenions: { width: number; height: number };
  setContainerDimenions: React.Dispatch<React.SetStateAction<{ width: number; height: number }>>;
  selectedAspectRatio: AspectRatio;
  setSelectedAspectRatio: (value: AspectRatio) => void;
  isCompositionSettingsOpen: boolean;
  setIsCompositionSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  clipsDetails: ClipDetails[];
  setClipsDetails: React.Dispatch<React.SetStateAction<ClipDetails[]>>;
  clipEffects: ClipEffectDetails[];
  setClipEffects: React.Dispatch<React.SetStateAction<ClipEffectDetails[]>>;
  textsDetails: TextDetails[];
  blursDetails: BlurDetails[];
  setBlursDetails: React.Dispatch<React.SetStateAction<BlurDetails[]>>;
  selectedClipId: string | null;
  setSelectedClipId: React.Dispatch<React.SetStateAction<string | null>>;
  selectedTextId: string | null;
  setSelectedTextId: React.Dispatch<React.SetStateAction<string | null>>;
  selectedBlurId: string | null;
  setSelectedBlurId: React.Dispatch<React.SetStateAction<string | null>>;
  setTextsDetails: React.Dispatch<React.SetStateAction<TextDetails[]>>;
  imagesDetails: ImageDetails[];
  setImagesDetails: React.Dispatch<React.SetStateAction<ImageDetails[]>>;
  shapesDetails: ShapeDetails[];
  setShapesDetails: React.Dispatch<React.SetStateAction<ShapeDetails[]>>;
  selectedShapeId: string | null;
  setSelectedShapeId: React.Dispatch<React.SetStateAction<string | null>>;
  brushesDetails: BrushDetails[];
  setBrushesDetails: React.Dispatch<React.SetStateAction<BrushDetails[]>>;
  selectedBrushId: string | null;
  setSelectedBrushId: React.Dispatch<React.SetStateAction<string | null>>;
  generatedCanvasesDetails: GeneratedCanvasDetails[];
  setGeneratedCanvasesDetails: React.Dispatch<React.SetStateAction<GeneratedCanvasDetails[]>>;
  selectedGeneratedCanvasId: string | null;
  setSelectedGeneratedCanvasId: React.Dispatch<React.SetStateAction<string | null>>;
  isDrawingBrush: boolean;
  setIsDrawingBrush: React.Dispatch<React.SetStateAction<boolean>>;
  brushDraft: { color: string; strokeWidth: number; smooth: boolean; closed: boolean; fill: string };
  setBrushDraft: React.Dispatch<React.SetStateAction<{ color: string; strokeWidth: number; smooth: boolean; closed: boolean; fill: string }>>;
  audioDetails: AudioDetails[];
  setAudioDetails: React.Dispatch<React.SetStateAction<AudioDetails[]>>;
  layerOrder: LayerOrder[];
  setLayerOrder: React.Dispatch<React.SetStateAction<LayerOrder[]>>;

  canvasEl: React.RefObject<HTMLCanvasElement>;
  canvasElForAnimations: React.RefObject<HTMLCanvasElement>;
  videoRef?: React.RefObject<HTMLVideoElement>; // deprecated - use EngineControls
  animationPlayerRef?: React.RefObject<any>;
  videos: { video: File; name: string }[];
  setVideos: React.Dispatch<React.SetStateAction<{ video: File; name: string }[]>>;
  mediaPath: string;
  setMediaPath: React.Dispatch<React.SetStateAction<string>>;
  imageRefs: Record<string, HTMLImageElement | null>;
  setImageRefs: React.Dispatch<React.SetStateAction<Record<string, HTMLImageElement | null>>>;
  isMediaImporting: boolean;
  setIsMediaImporting: React.Dispatch<React.SetStateAction<boolean>>;
  mediaImportError: string;
  setMediaImportError: React.Dispatch<React.SetStateAction<string>>;
  currentTime: number;
  setCurrentTime: React.Dispatch<React.SetStateAction<number>>;
  totalTime: number;
  setTotalTime: React.Dispatch<React.SetStateAction<number>>;
  fps: number | null;
  setFps: React.Dispatch<React.SetStateAction<number | null>>;
  seekTime: number;
  setSeekTime: React.Dispatch<React.SetStateAction<number>>;
  jumpTo: number;
  setJumpTo: React.Dispatch<React.SetStateAction<number>>;
  isShowProcessedVideo: boolean;
  setIsShowProcessedVideo: React.Dispatch<React.SetStateAction<boolean>>;
  isBlurModalOpen: boolean;
  setIsBlurModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  selectedImageID: string | null;
  setSelectedImageID: React.Dispatch<React.SetStateAction<string | null>>;
  processedVideoLink: string;
  setProcessedVideoLink: React.Dispatch<React.SetStateAction<string>>;
  transitionsFrames: TransitionFrame[];
  setTransitionsFrames: React.Dispatch<React.SetStateAction<TransitionFrame[]>>;
  activeClipIndex: number | null;
  setActiveClipIndex: React.Dispatch<React.SetStateAction<number | null>>;
  renderJobs: RenderJob[];
  setRenderJobs: React.Dispatch<React.SetStateAction<RenderJob[]>>;
  activeTemplate: ActiveTemplate | null;
  setActiveTemplate: React.Dispatch<React.SetStateAction<ActiveTemplate | null>>;
  // Set once when a saved project is reopened whose video/image files
  // aren't found in the currently-linked local media folder — drives
  // MediaRelinkBanner.tsx. Cleared as files are matched by name.
  missingMediaNames: string[];
  setMissingMediaNames: React.Dispatch<React.SetStateAction<string[]>>;
  // Non-null only when the current session started from "Resume project"
  // rather than a new blank/template project — lets useProjectAutosave
  // save back to the same row instead of creating a new one.
  resumedProjectId: string | null;
  setResumedProjectId: React.Dispatch<React.SetStateAction<string | null>>;
  // Lightweight session-only undo/redo — see useAppContext.tsx. Ctrl/Cmd+Z
  // and Ctrl/Cmd+Shift+Z (or Ctrl+Y) are already wired globally; these are
  // exposed too for a future toolbar button.
  /** Returns the number of the change in the undo history. */
  applyAiDocument: (document: EditorDocument) => number;
  /** Numbers of the changes that are undone right now. */
  undoneChanges: ReadonlySet<number>;
  upcomingChange: () => number;
  /** Replaces the code of one drawing without an undo step of its own. */
  mendDrawing: (id: string, from: string, to: string) => void;
  /** Shows a saved project. It is the starting point: undo cannot go behind it. */
  loadDocument: (document: EditorDocument & { generatedCanvases: GeneratedCanvasDetails[] }) => void;
  /** The next change only links media files again, so it is no undo step. */
  skipHistoryStep: () => void;
  projectSaver: React.MutableRefObject<import("../utils/projectSaver").ProjectSaver | null>;
  /** When the opened project was last saved, as the server says it. */
  projectSavedAt: React.MutableRefObject<string | null>;
  undo: () => void;
  redo: () => void;
}

// Engine control functions injected into context from Screen
export interface EngineControls {
  play: () => void;
  pause: () => void;
  seekTo: (t: number) => void;
  isPlaying: () => boolean;
}

"use client";

import type { EditorDocument } from "../utils/ai/editorPlan";
import { mergeAiDocument } from "../utils/ai/applyAiDocument";
import { keepMedia, type KnownMedia } from "../utils/keepMedia";
import type { ProjectSaver } from "../utils/projectSaver";
import React, { createContext, useState, useContext, useRef, useCallback, useEffect } from "react";
import {
  AppContextType, ActiveTemplate, AudioDetails, BlurDetails, BrushDetails, ClipDetails, ClipEffectDetails,
  GeneratedCanvasDetails, ImageDetails, LayerOrder, RenderJob, ShapeDetails, TextDetails, TransitionFrame,
} from "../types/types";

export const EMPTY_PROJECT_SECONDS = 5;
export const AppContext = createContext<AppContextType | null>(null);

export const AppContextProvider = ({ children }: { children: React.ReactNode }) => {
  const [previewScale, setPreviewScale] = useState<number | null>(0.5);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [primaryVideoDimensions, setPrimaryVideoDimensions] = useState({ width: 0, height: 0 });
  const [containerDimenions, setContainerDimenions] = useState({ width: 0, height: 0 });
  const [selectedAspectRatio, setSelectedAspectRatio] = useState<AppContextType["selectedAspectRatio"]>("original");
  const [isCompositionSettingsOpen, setIsCompositionSettingsOpen] = useState(false);
  const [clipsDetails, setClipsDetails] = useState<ClipDetails[]>([]);
  const [clipEffects, setClipEffects] = useState<ClipEffectDetails[]>([]);
  const [textsDetails, setTextsDetails] = useState<TextDetails[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [selectedBlurId, setSelectedBlurId] = useState<string | null>(null);
  const [imagesDetails, setImagesDetails] = useState<ImageDetails[]>([]);
  const [blursDetails, setBlursDetails] = useState<BlurDetails[]>([]);
  const [shapesDetails, setShapesDetails] = useState<ShapeDetails[]>([]);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [brushesDetails, setBrushesDetails] = useState<BrushDetails[]>([]);
  const [selectedBrushId, setSelectedBrushId] = useState<string | null>(null);
  const [generatedCanvasesDetails, setGeneratedCanvasesDetails] = useState<GeneratedCanvasDetails[]>([]);
  const [selectedGeneratedCanvasId, setSelectedGeneratedCanvasId] = useState<string | null>(null);
  const [isDrawingBrush, setIsDrawingBrush] = useState(false);
  const [brushDraft, setBrushDraft] = useState({ color: "#FF4D6D", strokeWidth: 10, smooth: true, closed: false, fill: "transparent" });
  const [audioDetails, setAudioDetails] = useState<AudioDetails[]>([]);
  const aiConversation = useRef<import("../utils/ai/conversation").ConversationTurn[]>([]);
  const [layerOrder, setLayerOrder] = useState<LayerOrder[]>([]);
  const [transitionsFrames, setTransitionsFrames] = useState<TransitionFrame[]>([]);

  // Legacy refs kept so nothing crashes — no longer used for playback
  const canvasEl = useRef<HTMLCanvasElement>(null);
  const canvasElForAnimations = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const animationPlayerRef = useRef<any>(null);

  const [mediaPath, setMediaPath] = useState("");
  const [videos, setVideos] = useState<{ video: File; name: string }[]>([]);
  const [imageRefs, setImageRefs] = useState<Record<string, HTMLImageElement | null>>({});
  const [isMediaImporting, setIsMediaImporting] = useState(false);
  const [mediaImportError, setMediaImportError] = useState("");
  const [isShowProcessedVideo, setIsShowProcessedVideo] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  // A brand-new, completely empty project still gets a real, playable
  // timeline (5s) from the start — matches the "empty layer defaults to 5s"
  // behavior everywhere content gets added (MediaPanel/ShapesPanel/
  // InteractionOverlay), and lets Composition Settings / Play work before
  // anything has been added at all. Loading a saved project or applying a
  // template always overwrites this with the real value right after. The
  // Composition Settings duration field can both raise and lower this
  // (lowering is floored at the current content's own end, if any).
  const [totalTime, setTotalTime] = useState(EMPTY_PROJECT_SECONDS);
  const [seekTime, setSeekTime] = useState(0);
  const [fps, setFps] = useState<number | null>(null);
  const [jumpTo, setJumpTo] = useState(0);
  const [isBlurModalOpen, setIsBlurModalOpen] = useState(false);
  const [selectedImageID, setSelectedImageID] = useState<string | null>(null);
  const [processedVideoLink, setProcessedVideoLink] = useState("");
  const [activeClipIndex, setActiveClipIndex] = useState<number | null>(null);
  const [renderJobs, setRenderJobs] = useState<RenderJob[]>([]);
  const [activeTemplate, setActiveTemplate] = useState<ActiveTemplate | null>(null);
  const [missingMediaNames, setMissingMediaNames] = useState<string[]>([]);
  const [resumedProjectId, setResumedProjectId] = useState<string | null>(null);
  const projectSaver = useRef<ProjectSaver | null>(null), projectSavedAt = useRef<string | null>(null);

  // ── Undo / Redo ──────────────────────────────────────────────────────────
  // Lightweight, session-only undo: not a per-action command stack (that
  // would mean threading a "record this change" call through every single
  // setClipsDetails/setTextsDetails/etc. call site across the whole app —
  // dozens of files). Instead, this watches the same "document" fields
  // useProjectAutosave already tracks and debounce-snapshots them, coalescing
  // a burst of rapid changes (a drag, a slider scrub) into one undo step —
  // same trade-off most editors make for continuous-value edits. Snapshots
  // hold the live array/object references directly (not serialized), which
  // is safe because every mutation in this codebase already replaces arrays
  // immutably (`prev.map/filter/[...prev, x]`), never mutates in place.
  // Widened LOCALLY (not on EditorDocument itself) so the AI Director's own plan-
  // document shape stays completely untouched — see applyAiDocument below, which
  // merges the CURRENT generatedCanvases value back in on every AI-plan apply so the
  // Director (which only ever supplies an EditorDocument, never this field) can
  // never see or clear generated-canvas layers.
  type DocSnapshot = EditorDocument & { generatedCanvases: GeneratedCanvasDetails[] };
  const snapshot = useCallback((): DocSnapshot => ({
    clips: clipsDetails, texts: textsDetails, images: imagesDetails, blurs: blursDetails,
    shapes: shapesDetails, brushes: brushesDetails, audio: audioDetails,
    effects: clipEffects, layerOrder, totalTime, generatedCanvases: generatedCanvasesDetails,
  }), [clipsDetails, textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, audioDetails, clipEffects, layerOrder, totalTime, generatedCanvasesDetails]);

  const applyingDocumentRef = useRef(false);
  // Steps from before a file was linked again hold no media; this remembers it for undo.
  const mediaRef = useRef<KnownMedia>({ clips: new Map(), images: new Map() });
  for (const c of clipsDetails) if (c.src) mediaRef.current.clips.set(c.id, c.src);
  for (const i of imagesDetails) if (i.src) mediaRef.current.images.set(i.id, { src: i.src, image: i.image });
  const applySnapshot = useCallback((doc: DocSnapshot) => {
    const s = keepMedia(doc, mediaRef.current);
    applyingDocumentRef.current = true;
    setClipsDetails(s.clips); setTextsDetails(s.texts); setImagesDetails(s.images);
    setBlursDetails(s.blurs); setShapesDetails(s.shapes); setBrushesDetails(s.brushes);
    setAudioDetails(s.audio); setClipEffects(s.effects); setLayerOrder(s.layerOrder); setTotalTime(s.totalTime);
    setGeneratedCanvasesDetails(s.generatedCanvases);
  }, []);

  /** Every committed state has a number, so that a request can tell whether its own change was undone. */
  type HistoryStep = { doc: DocSnapshot; change: number };
  const historyRef = useRef<{ past: HistoryStep[]; future: HistoryStep[] }>({ past: [], future: [] });
  const lastCommittedRef = useRef<HistoryStep | null>(null);
  const lastChangeRef = useRef(0);
  const [undoneChanges, setUndoneChanges] = useState<ReadonlySet<number>>(() => new Set());
  const restoringRef = useRef(false);
  /** A project that is being opened, until the state shows it. */
  const openedRef = useRef<DocSnapshot | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const HISTORY_LIMIT = 100;
  const newChange = () => (lastChangeRef.current += 1);
  /** The number the next change will get. */
  const upcomingChange = useCallback(() => lastChangeRef.current + 1, []);

  // Debounce-commit a history step whenever the tracked document actually
  // changes — skipped right after an undo/redo applies its own snapshot, so
  // restoring history doesn't get recorded as a NEW change.
  useEffect(() => {
    const prev = lastCommittedRef.current;
    if (prev === null) { lastCommittedRef.current = { doc: snapshot(), change: 0 }; return; }
    if (debounceRef.current) { clearTimeout(debounceRef.current); debounceRef.current = null; }
    if (openedRef.current && textsDetails === openedRef.current.texts) { openedRef.current = null; historyRef.current = { past: [], future: [] }; restoringRef.current = false; lastCommittedRef.current = { doc: snapshot(), change: newChange() }; return; }
    if (restoringRef.current) { restoringRef.current = false; lastCommittedRef.current = { doc: snapshot(), change: prev.change }; return; }
    debounceRef.current = setTimeout(() => {
      historyRef.current.past.push(prev);
      if (historyRef.current.past.length > HISTORY_LIMIT) historyRef.current.past.shift();
      historyRef.current.future = [];
      lastCommittedRef.current = { doc: snapshot(), change: newChange() };
      debounceRef.current = null;
    }, 600);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipsDetails, textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, audioDetails, clipEffects, layerOrder, totalTime, generatedCanvasesDetails]);

  // AI changes are one immediate undo step, independent of slider debounce. The AI
  // Director only ever supplies an EditorDocument — it has no concept of a
  // generated-canvas layer and must never be able to clear one, so the CURRENT
  // generatedCanvasesDetails value is merged straight back in here rather than ever
  // being read from (or defaulted away by) the AI's own plan document.
  const applyAiDocument = useCallback((next: EditorDocument): number => {
    if (debounceRef.current) { clearTimeout(debounceRef.current); debounceRef.current = null; }
    const before = snapshot();
    const committed = lastCommittedRef.current;
    const pending = !!committed && Object.keys(before).some(k => before[k as keyof DocSnapshot] !== committed.doc[k as keyof DocSnapshot]);
    if (pending) historyRef.current.past.push(committed);
    historyRef.current.past.push({ doc: before, change: pending ? newChange() : committed?.change ?? 0 });
    historyRef.current.past = historyRef.current.past.slice(-HISTORY_LIMIT);
    historyRef.current.future = [];
    restoringRef.current = true;
    const full: DocSnapshot = mergeAiDocument(next, generatedCanvasesDetails), change = newChange();
    lastCommittedRef.current = { doc: full, change };
    applySnapshot(full);
    return change;
  }, [snapshot, applySnapshot, generatedCanvasesDetails]);

  const loadDocument = useCallback((doc: DocSnapshot) => {
    openedRef.current = doc;
    applySnapshot(doc);
  }, [applySnapshot]);
  const skipHistoryStep = useCallback(() => { restoringRef.current = true; }, []);

  /** An edit still waiting for the debounce becomes a step of its own. */
  const commitPending = useCallback(() => {
    if (!debounceRef.current) return;
    clearTimeout(debounceRef.current); debounceRef.current = null;
    if (!lastCommittedRef.current) return;
    historyRef.current.past.push(lastCommittedRef.current); historyRef.current.future = [];
    lastCommittedRef.current = { doc: snapshot(), change: newChange() };
  }, [snapshot]);

  const undo = useCallback(() => {
    commitPending();
    const { past, future } = historyRef.current;
    if (past.length === 0) return;
    const prevStep = past.pop()!, change = lastCommittedRef.current?.change ?? 0;
    future.push({ doc: snapshot(), change });
    restoringRef.current = true;
    lastCommittedRef.current = prevStep;
    setUndoneChanges(was => new Set(was).add(change));
    applySnapshot(prevStep.doc);
  }, [commitPending, snapshot, applySnapshot]);

  const redo = useCallback(() => {
    if (debounceRef.current) { clearTimeout(debounceRef.current); debounceRef.current = null; }
    const { past, future } = historyRef.current;
    if (future.length === 0) return;
    const nextStep = future.pop()!;
    past.push({ doc: snapshot(), change: lastCommittedRef.current?.change ?? 0 });
    restoringRef.current = true;
    lastCommittedRef.current = nextStep;
    setUndoneChanges(was => { const now = new Set(was); now.delete(nextStep.change); return now; });
    applySnapshot(nextStep.doc);
  }, [snapshot, applySnapshot]);

  /**
   * A repaired drawing takes the place of the unrepaired one everywhere, also in the undo history: it belongs
   * to the step that added it. Undo and Redo never bring the broken version back.
   */
  const mendDrawing = useCallback((id: string, from: string, to: string) => {
    commitPending();
    const broken = (g: GeneratedCanvasDetails) => g.id === id && g.code === from;
    const mend = (list: GeneratedCanvasDetails[]) => (list.some(broken) ? list.map(g => (broken(g) ? { ...g, code: to } : g)) : list);
    const inStep = (step: HistoryStep): HistoryStep => ({ ...step, doc: { ...step.doc, generatedCanvases: mend(step.doc.generatedCanvases) } });
    historyRef.current = { past: historyRef.current.past.map(inStep), future: historyRef.current.future.map(inStep) };
    if (lastCommittedRef.current) lastCommittedRef.current = inStep(lastCommittedRef.current);
    if (!generatedCanvasesDetails.some(broken)) return;
    restoringRef.current = true;
    setGeneratedCanvasesDetails(mend);
  }, [commitPending, generatedCanvasesDetails]);

  // Ctrl/Cmd+Z to undo, Ctrl/Cmd+Shift+Z (or Ctrl+Y) to redo — ignored while
  // typing in an input/textarea/contentEditable so it doesn't fight a text
  // field's own native undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.key.toLowerCase() !== "z" && e.key.toLowerCase() !== "y") return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable) return;
      const isRedo = (e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y";
      e.preventDefault();
      if (isRedo) redo(); else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // A text/image/blur layer newly added at "the full composition length"
  // (MediaPanel's addText/addImage/addBlur default) keeps following the
  // composition as it grows, the same way an After Effects layer dragged
  // out to the comp's own duration marker keeps up when you lengthen the
  // comp — but only until the user deliberately trims that specific layer
  // to something else, at which point it naturally stops matching this
  // condition and is left alone. Detected structurally (no extra "is
  // following" field needed): a layer whose endTime still exactly equals
  // the PREVIOUS totalTime, at the moment totalTime grows, was clearly
  // still spanning "the whole comp" and gets carried along; anything
  // already trimmed short doesn't match and is untouched.
  const prevTotalTimeRef = useRef(totalTime);
  useEffect(() => {
    const prev = prevTotalTimeRef.current;
    if (applyingDocumentRef.current) { prevTotalTimeRef.current = totalTime; return; }
    if (totalTime > prev + 0.001) {
      const stillFollowing = (end: number) => Math.abs(end - prev) < 0.05;
      setTextsDetails(ts => ts.map(t => stillFollowing(t.endTime) ? { ...t, endTime: totalTime } : t));
      setImagesDetails(is => is.map(i => stillFollowing(i.endTime) ? { ...i, endTime: totalTime } : i));
      setBlursDetails(bs => bs.map(b => stillFollowing(b.endTime) ? { ...b, endTime: totalTime } : b));
    }
    prevTotalTimeRef.current = totalTime;
  }, [totalTime]);

  // A video-less project's duration auto-fits to its content's own latest
  // end — both growing (already true, add-handlers already bump totalTime
  // up) AND shrinking as content is trimmed shorter, so trimming a text/
  // shape/blur/brush's end time is reflected immediately without a trip to
  // Composition Settings. Video-based projects keep the existing
  // grow-only behavior (never auto-shrinks) — trimming a CLIP is a much
  // more deliberate, frequent editing action there, and silently shortening
  // the whole timeline every time would be surprising.
  useEffect(() => {
    if (applyingDocumentRef.current || clipsDetails.length > 0) return;
    const maxEnd = Math.max(
      0,
      ...textsDetails.map(t => t.endTime ?? 0),
      ...imagesDetails.map(i => i.endTime ?? 0),
      ...blursDetails.map(b => b.endTime ?? 0),
      ...shapesDetails.map(s => s.endTime ?? 0),
      ...brushesDetails.map(b => b.endTime ?? 0),
      ...generatedCanvasesDetails.map(g => g.endTime ?? 0),
    );
    if (maxEnd > 0) {
      setTotalTime(prev => (Math.abs(prev - maxEnd) > 0.001 ? maxEnd : prev));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipsDetails.length, textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, generatedCanvasesDetails]);

  // Explicit document restores already include timing. Do not let the normal
  // auto-fit/follow effects rewrite that transaction or add a second undo step.
  useEffect(() => { applyingDocumentRef.current = false; }, [clipsDetails, textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, audioDetails, clipEffects, layerOrder, totalTime, generatedCanvasesDetails]);

  return (
    <AppContext.Provider value={{
      aiConversation,
      previewScale, setPreviewScale,
      timelineZoom, setTimelineZoom,
      primaryVideoDimensions, setPrimaryVideoDimensions,
      containerDimenions, setContainerDimenions,
      selectedAspectRatio, setSelectedAspectRatio,
      isCompositionSettingsOpen, setIsCompositionSettingsOpen,
      clipsDetails, setClipsDetails,
      clipEffects, setClipEffects,
      textsDetails, setTextsDetails,
      selectedClipId, setSelectedClipId,
      selectedTextId, setSelectedTextId,
      selectedBlurId, setSelectedBlurId,
      imagesDetails, setImagesDetails,
      blursDetails, setBlursDetails,
      shapesDetails, setShapesDetails,
      selectedShapeId, setSelectedShapeId,
      brushesDetails, setBrushesDetails,
      selectedBrushId, setSelectedBrushId,
      generatedCanvasesDetails, setGeneratedCanvasesDetails,
      selectedGeneratedCanvasId, setSelectedGeneratedCanvasId,
      isDrawingBrush, setIsDrawingBrush,
      brushDraft, setBrushDraft,
      audioDetails, setAudioDetails,
      layerOrder, setLayerOrder,
      canvasEl, canvasElForAnimations,
      videoRef, animationPlayerRef,
      videos, setVideos,
      mediaPath, setMediaPath,
      imageRefs, setImageRefs,
      isMediaImporting, setIsMediaImporting,
      mediaImportError, setMediaImportError,
      currentTime, setCurrentTime,
      totalTime, setTotalTime,
      fps, setFps,
      seekTime, setSeekTime,
      jumpTo, setJumpTo,
      isBlurModalOpen, setIsBlurModalOpen,
      selectedImageID, setSelectedImageID,
      isShowProcessedVideo, setIsShowProcessedVideo,
      processedVideoLink, setProcessedVideoLink,
      transitionsFrames, setTransitionsFrames,
      activeClipIndex, setActiveClipIndex,
      renderJobs, setRenderJobs,
      activeTemplate, setActiveTemplate,
      missingMediaNames, setMissingMediaNames,
      resumedProjectId, setResumedProjectId,
      undo, redo, undoneChanges, upcomingChange, mendDrawing, applyAiDocument, loadDocument, skipHistoryStep, projectSaver, projectSavedAt,
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useAppDetailsContext = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error("useAppDetailsContext must be used within AppContextProvider");
  return context;
};

// ── Engine controls context ────────────────────────────────────────────────────
// Wires play/pause/seekTo from CanvasEngine into any component via hook
export interface BufferedRange { start: number; end: number; }

interface EngineControls {
  play: () => void;
  pause: () => void;
  seekTo: (t: number) => void;
  isPlaying: boolean;
  // Buffered ranges (master-timeline seconds) + live stall state, driven by
  // CanvasEngine's real video "progress"/"waiting"/"canplay" events — lets
  // any component (the buffered scrub bar, a future mini-map, etc.) show
  // real load state without reaching into the engine itself.
  bufferedRanges: BufferedRange[];
  setBufferedRanges: (r: BufferedRange[]) => void;
  isBuffering: boolean;
  setIsBuffering: (b: boolean) => void;
  notifyEnded: () => void;
  setControls: (c: { play: () => void; pause: () => void; seekTo: (t: number) => void }) => void;
}

export const EngineControlsContext = React.createContext<EngineControls>({
  play: () => {}, pause: () => {}, seekTo: () => {}, isPlaying: false,
  bufferedRanges: [], setBufferedRanges: () => {},
  isBuffering: false, setIsBuffering: () => {},
  notifyEnded: () => {}, setControls: () => {},
});

export function EngineControlsProvider({ children }: { children: React.ReactNode }) {
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [bufferedRanges, setBufferedRanges] = React.useState<BufferedRange[]>([]);
  const [isBuffering, setIsBuffering] = React.useState(false);
  const playRef = React.useRef<() => void>(() => {});
  const pauseRef = React.useRef<() => void>(() => {});
  const seekRef = React.useRef<(t: number) => void>(() => {});

  const setControls = React.useCallback((c: { play: () => void; pause: () => void; seekTo: (t: number) => void }) => {
    playRef.current = () => { c.play(); setIsPlaying(true); };
    pauseRef.current = () => { c.pause(); setIsPlaying(false); };
    // seekTo: always pause isPlaying state — engine handles actual playback resume
    seekRef.current = (t: number) => { c.seekTo(t); };
  }, []);

  return (
    <EngineControlsContext.Provider value={{
      play: () => playRef.current(),
      pause: () => pauseRef.current(),
      seekTo: (t) => seekRef.current(t),
      isPlaying,
      bufferedRanges, setBufferedRanges,
      isBuffering, setIsBuffering,
      notifyEnded: () => setIsPlaying(false),
      setControls,
    }}>
      {children}
    </EngineControlsContext.Provider>
  );
}

export const useEngineControls = () => React.useContext(EngineControlsContext);

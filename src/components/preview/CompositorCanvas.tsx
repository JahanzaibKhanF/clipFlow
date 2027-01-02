"use client";

/**
 * CompositorCanvas — single canvas that draws everything.
 * Video frames (via CanvasEngine) + text + images + blur + transitions + animations.
 * InteractionOverlay sits on top as a plain-DOM interaction layer only (no canvas library).
 */

import { useEffect, useRef } from "react";
import { toast } from "react-toastify";
import { useAppDetailsContext } from "../../context/useAppContext";
import { CanvasEngine } from "../../utils/CanvasEngine";
import { compositeFrame } from "../../utils/compositeFrame";
import { AUTHOR_HEIGHT, AUTHOR_WIDTH, createLayerSandbox, isThreeCode, layerTime, onceSeconds, passSeconds, takeTried, type GeneratedCanvasSandbox, type SandboxResult } from "../../utils/ai/generatedCanvasSandbox";
import { PreviewFrames, type PreviewLayer } from "../../utils/ai/previewFrames";
import { making } from "../../utils/ai/making";
import type { GeneratedCanvasDetails } from "../../types/types";
import { useKeepProjectPicture } from "../../hooks/useProjectPictures";

interface Props {
  width: number;
  height: number;
  onTimeUpdate: (t: number) => void;
  onEngineReady: (engine: CanvasEngine) => void;
  // Fires when a clip finishes playing naturally (not on manual pause).
  // Optional so existing callers that don't care still compile unchanged.
  onEnded?: () => void;
}

export default function CompositorCanvas({ width, height, onTimeUpdate, onEngineReady, onEnded }: Props) {
  const {
    clipsDetails, textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, clipEffects,
    generatedCanvasesDetails, audioDetails, layerOrder, currentTime, fps, imageRefs, totalTime, resumedProjectId,
  } = useAppDetailsContext();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  // Cache last drawn frame per src — prevents black flicker during seek/buffer
  // (reserved for future use; referenced via `void` so strict TS build doesn't flag it as unused)
  const lastFrameCache = useRef<Map<string, ImageBitmap>>(new Map());
  void lastFrameCache;

  // ── Generated-canvas layers (Graphics Agent Milestone 3) ──────────────────
  // compositeFrame() is fully synchronous (same constraint video drawables already
  // have — see getVideoDrawable below), but the sandbox renders a frame
  // asynchronously (it's a postMessage round trip to a Worker inside an opaque-
  // origin iframe). So PreviewFrames draws frames ahead and keeps them, and compositeFrame
  // reads the best one synchronously. Its rules (sizes, memory, pause) are in previewFrames.ts.
  interface GcEntry {
    sandbox: GeneratedCanvasSandbox;
    loadedCode: string | null;
    loading: boolean;
    three: boolean;
    /** Times this code was too slow to load. */ slow: number;
    /** Newer code that is being loaded; the old one goes on until it is ready. */ next?: { code: string; sandbox: GeneratedCanvasSandbox };
  }
  const gcCacheRef = useRef<Map<string, GcEntry>>(new Map());
  const framesRef = useRef<PreviewFrames | null>(null);
  const isPlaying = () => engineRef.current?.getState() === "playing";
  const frameLayer = (now: GeneratedCanvasDetails): PreviewLayer => {
    const entry = gcCacheRef.current.get(now.id), gc = entry?.next && entry.loadedCode ? { ...now, code: entry.loadedCode } : now;
    return { id: gc.id, code: gc.code, width: gc.width, height: gc.height, start: gc.startTime, end: gc.endTime, pass: passSeconds(gc), repeats: !onceSeconds(gc.code),
      local: (t) => layerTime(gc, t), three: !!entry?.three, ready: !!entry && entry.loadedCode === gc.code };
  };
  const getGeneratedFrame = (id: string): ImageBitmap | null => {
    const gc = generatedCanvasesRef.current.find((g) => g.id === id);
    return (gc && framesRef.current?.get(frameLayer(gc), timeRef.current, isPlaying())) ?? null;
  };

  /** A drawing that was tried out just now has this size. */
  const ownSize = (gc: GeneratedCanvasDetails) => (gc.authorWidth || AUTHOR_WIDTH) === AUTHOR_WIDTH && (gc.authorHeight || AUTHOR_HEIGHT) === AUTHOR_HEIGHT;

  /** Loads what the layer has now. Ends only when that is loaded, cannot run, or the layer is gone. */
  const openCode = (id: string, entry: GcEntry) => {
    const gc = generatedCanvasesRef.current.find((g) => g.id === id); if (!gc || gcCacheRef.current.get(id) !== entry) { entry.loading = false; return; }
    const tried = ownSize(gc) && takeTried(gc.code); if (tried) { entry.sandbox.dispose(); Object.assign(entry, { sandbox: tried, loading: false, loadedCode: gc.code, three: isThreeCode(gc.code) }); return; }
    entry.loading = true;
    void entry.sandbox.load(gc.code).then((r) => {
      if (gcCacheRef.current.get(id) !== entry) return;
      entry.loading = false; entry.loadedCode = r.ok ? gc.code : null; entry.three = isThreeCode(gc.code);
      // 3D cannot run in this browser: say so once; the layer keeps its placeholder.
      if (!r.ok && r.unavailable) toast.error(r.error, { toastId: "no-3d", autoClose: 8000 });
      // Changed while the old code was loading.
      if (generatedCanvasesRef.current.find((g) => g.id === id)?.code !== gc.code) { entry.slow = 0; openCode(id, entry); return; }
      // A very busy computer: try again later instead of staying black until the page is reloaded.
      if (!r.ok && r.killed && entry.slow++ < 3) { entry.loading = true; setTimeout(() => openCode(id, entry), 2000 * entry.slow); }
    });
  };

  /** New code for a drawing that is being shown: loaded beside it, so that the picture never stands still. */
  const swapCode = (gc: GeneratedCanvasDetails, entry: GcEntry) => {
    const tried = ownSize(gc) ? takeTried(gc.code) : undefined, next = { code: gc.code, sandbox: tried ?? createLayerSandbox(gc) }; entry.next?.sandbox.dispose(); entry.next = next;
    void (tried ? Promise.resolve<SandboxResult>({ ok: true }) : next.sandbox.load(gc.code)).then((r) => {
      if (entry.next !== next) return; entry.next = undefined;
      if (gcCacheRef.current.get(gc.id) !== entry) { next.sandbox.dispose(); return; }
      if (r.ok) { entry.sandbox.dispose(); Object.assign(entry, { sandbox: next.sandbox, loadedCode: gc.code, three: isThreeCode(gc.code) }); return; }
      next.sandbox.dispose(); openCode(gc.id, entry); // tried again and reported in the usual way
    });
  };
  const closeEntry = (entry: GcEntry) => { entry.sandbox.dispose(); entry.next?.sandbox.dispose(); entry.next = undefined; };

  // Create/dispose one sandbox per generated-canvas layer id as the list changes;
  // reload a sandbox's code if the layer's own `code` field changed (e.g. a refine
  // round applied after the layer was already on the timeline).
  useEffect(() => {
    generatedCanvasesRef.current = generatedCanvasesDetails; // this effect runs before the one that keeps it current
    const cache = gcCacheRef.current;
    const liveIds = new Set(generatedCanvasesDetails.map(g => g.id));
    for (const [id, entry] of cache) {
      if (!liveIds.has(id)) {
        closeEntry(entry);
        cache.delete(id);
      }
    }
    for (const gc of generatedCanvasesDetails) {
      let entry = cache.get(gc.id);
      if (!entry) {
        entry = { sandbox: createLayerSandbox(gc), loadedCode: null, loading: false, three: false, slow: 0 };
        cache.set(gc.id, entry);
      }
      if (entry.loadedCode === gc.code) { entry.next?.sandbox.dispose(); entry.next = undefined; } // for example undo while the new code was loading
      else if (!entry.loading && entry.next?.code !== gc.code) { entry.slow = 0; if (entry.loadedCode) swapCode(gc, entry); else openCode(gc.id, entry); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generatedCanvasesDetails.map(g => `${g.id}:${g.code}:${g.width}:${g.height}`).join("|")]);

  // Frames are asked for when the last one is done (playing) and by a slow clock (everything else). The clock
  // does nothing once the picture of this moment is there and enough frames are ready.
  useEffect(() => {
    let scale = 1, measured = 0;
    const pump = () => {
      if (document.hidden || !framesRef.current) return;
      if (performance.now() - measured > 500) { measured = performance.now(); const shown = canvasRef.current?.getBoundingClientRect().width; if (shown && widthRef.current) scale = (shown * window.devicePixelRatio) / widthRef.current; }
      framesRef.current.pump(generatedCanvasesRef.current.map(frameLayer), timeRef.current, isPlaying(), scale);
    };
    framesRef.current = new PreviewFrames({
      render: (id, t, width, height, quality) => gcCacheRef.current.get(id)?.sandbox.render(t, width, height, quality) ?? Promise.resolve({ ok: false, error: "" }),
      // While playing, the engine paints every frame anyway.
      onPicture: () => { if (!isPlaying()) drawFrame(); },
      onFresh: making.shown,
      onDone: () => { if (isPlaying()) pump(); },
      onUnavailable: (id, error) => { const entry = gcCacheRef.current.get(id); if (entry) entry.loadedCode = null; toast.error(error, { toastId: "no-3d", autoClose: 8000 }); },
    });
    const clock = setInterval(pump, 33);
    return () => {
      clearInterval(clock); framesRef.current?.dispose(); framesRef.current = null;
      // Dispose every sandbox as well: no leaks.
      for (const entry of gcCacheRef.current.values()) closeEntry(entry);
      gcCacheRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── ALL mutable state in refs so drawFrame never goes stale ──────────
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onEngineReadyRef = useRef(onEngineReady);
  const onEndedRef = useRef(onEnded);
  const clipsRef = useRef(clipsDetails);
  const textsRef = useRef(textsDetails);
  const imagesRef = useRef(imagesDetails);
  const blursRef = useRef(blursDetails);
  const shapesRef = useRef(shapesDetails);
  const brushesRef = useRef(brushesDetails);
  const generatedCanvasesRef = useRef(generatedCanvasesDetails);
  const clipEffectsRef = useRef(clipEffects);
  const imageRefsRef = useRef(imageRefs);
  const audioDetailsRef = useRef(audioDetails);
  const layerOrderRef = useRef(layerOrder);
  const fpsRef = useRef(fps ?? 30);
  const totalTimeRef = useRef(totalTime);
  const timeRef = useRef(currentTime);
  const widthRef = useRef(width);
  const heightRef = useRef(height);

  // Keep all refs current
  useEffect(() => { onTimeUpdateRef.current = onTimeUpdate; }, [onTimeUpdate]);
  useEffect(() => { onEngineReadyRef.current = onEngineReady; }, [onEngineReady]);
  useEffect(() => { onEndedRef.current = onEnded; }, [onEnded]);
  useEffect(() => { clipsRef.current = clipsDetails; }, [clipsDetails]);
  useEffect(() => { textsRef.current = textsDetails; }, [textsDetails]);
  useEffect(() => { imagesRef.current = imagesDetails; }, [imagesDetails]);
  useEffect(() => { blursRef.current = blursDetails; }, [blursDetails]);
  useEffect(() => { shapesRef.current = shapesDetails; }, [shapesDetails]);
  useEffect(() => { brushesRef.current = brushesDetails; }, [brushesDetails]);
  useEffect(() => { generatedCanvasesRef.current = generatedCanvasesDetails; }, [generatedCanvasesDetails]);
  useEffect(() => { clipEffectsRef.current = clipEffects; }, [clipEffects]);
  useEffect(() => { imageRefsRef.current = imageRefs; }, [imageRefs]);
  useEffect(() => { audioDetailsRef.current = audioDetails; }, [audioDetails]);
  useEffect(() => { layerOrderRef.current = layerOrder; }, [layerOrder]);
  useEffect(() => { fpsRef.current = fps ?? 30; engineRef.current?.setTargetFps(fps ?? 30); }, [fps]);
  useEffect(() => { totalTimeRef.current = totalTime; engineRef.current?.setTotalDuration(totalTime); }, [totalTime]);
  useEffect(() => { timeRef.current = currentTime; }, [currentTime]);
  useEffect(() => { widthRef.current = width; }, [width]);
  useEffect(() => { heightRef.current = height; }, [height]);

  // ── drawFrame as a stable ref — never recreated, always reads latest data ──
  const drawFrameRef = useRef(() => {});
  drawFrameRef.current = () => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    const w = widthRef.current;
    const h = heightRef.current;
    if (!canvas || !ctx || w === 0 || h === 0) return;

    const engine = engineRef.current;
    compositeFrame({
      ctx, width: w, height: h,
      t: timeRef.current,
      fps: fpsRef.current,
      clips: clipsRef.current,
      texts: textsRef.current,
      images: imagesRef.current,
      blurs: blursRef.current,
      shapes: shapesRef.current,
      brushes: brushesRef.current,
      generatedCanvases: generatedCanvasesRef.current,
      clipEffects: clipEffectsRef.current,
      imageEls: imageRefsRef.current,
      layerOrder: layerOrderRef.current,
      // Keyed by clip.id, not clip.src — see the bug-fix note in
      // CanvasEngine.ts for why (two clips can share the same source file).
      getVideoDrawable: (clipId) => {
        const vid = engine?.getVideoElement(clipId);
        return (vid && vid.readyState >= 2) ? vid : null;
      },
      getGeneratedFrame,
    });
  };

  // Stable wrapper so engine callbacks always call latest drawFrame
  const drawFrame = () => drawFrameRef.current();

  // ── Sync audio window ─────────────────────────────────────────────────
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    for (const track of audioDetails) {
      const clip = clipsDetails.find(c => c.id === track.clipId);
      if (!clip) continue;
      const outsideWindow = currentTime < track.startTime || currentTime > track.endTime;
      // clip.id, not clip.src — the video pool is keyed per clip now (see
      // CanvasEngine.ts), so this must match.
      engine.setClipAudio(clip.id, track.muted || outsideWindow, track.volume ?? 1);
    }
  }, [currentTime, clipsDetails, audioDetails]);

  // ── Initialize canvas + engine ONCE ──────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Size canvas to match composition dimensions
    canvas.width = widthRef.current;
    canvas.height = heightRef.current;
    // alpha:true (not false) is deliberate: a clip's video can genuinely
    // have transparent regions now (background-removed clips, recorded as
    // alpha-preserving WebM — see backgroundRemoval.ts), composited over
    // whatever's on a lower layer. alpha:false unconditionally treats
    // every pixel as fully opaque regardless of what's actually in the
    // source, which is what was silently flattening transparency to solid
    // black — nothing to do with the recording itself, the canvas simply
    // couldn't represent transparency at all with this flag set.
    ctxRef.current = canvas.getContext("2d", { alpha: true })!;

    const engine = new CanvasEngine(canvas);
    engineRef.current = engine;

    // Engine calls drawFrame via stable ref — no stale closures
    engine.onTimeUpdate = (t) => {
      timeRef.current = t;
      onTimeUpdateRef.current(t);
      drawFrame();
    };
    engine.onFrameReady = () => drawFrame();
    engine.onEnded = () => {
      // Reset the visible playhead to 0 on natural end (existing behavior)
      // AND tell the parent playback actually stopped, so the play/pause
      // button's `isPlaying` state doesn't stay stuck on "playing" forever
      // — this callback used to only do the first half, leaving nothing
      // to ever flip `isPlaying` back to false after a clip finished on
      // its own (only an explicit manual pause did).
      // A real jump, not only the clock: otherwise nothing draws 0:00 and the last picture stays under it.
      engine.seekTo(0);
      onEndedRef.current?.();
    };

    if (clipsRef.current.length > 0) engine.load(clipsRef.current);
    engine.setTotalDuration(totalTimeRef.current);
    onEngineReadyRef.current(engine);
    drawFrame();

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // ONLY run once — engine is stable for the lifetime of the component

  // ── Resize canvas when composition dimensions change ──────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width === 0 || height === 0) return;
    canvas.width = width;
    canvas.height = height;
    ctxRef.current = canvas.getContext("2d", { alpha: true })!;
    drawFrame();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height]); // only resize, don't recreate engine

  // ── Reload engine when clips change ──────────────────────────────────
  useEffect(() => {
    if (engineRef.current && clipsDetails.length > 0) {
      engineRef.current.load(clipsDetails);
    }
    drawFrame();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipsDetails]);

  // ── Redraw overlays on content changes (not currentTime — engine owns that) ──
  useEffect(() => {
    drawFrame();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textsDetails, imagesDetails, imageRefs, blursDetails, shapesDetails, brushesDetails, generatedCanvasesDetails]);

  // The picture of the project in "Your projects".
  useKeepProjectPicture(canvasRef, resumedProjectId, [clipsDetails, textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, generatedCanvasesDetails], () => {
    const t = timeRef.current, now = (l: { startTime: number; endTime: number }) => t >= l.startTime && t <= l.endTime;
    return clipsRef.current.filter((c) => !c.audioOnly && t >= c.startPosition && t <= c.endPosition).every((c) => (engineRef.current?.getVideoElement(c.id)?.readyState ?? 0) >= 2)
      && imagesRef.current.filter(now).every((i) => !!i.src && !!imageRefsRef.current[i.id as never]) && generatedCanvasesRef.current.filter(now).every((g) => !!getGeneratedFrame(g.id));
  });

  return (
    <canvas
      ref={canvasRef}
      style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", display: "block" }}
    />
  );
}
"use client";

/**
 * Screen — the main preview area.
 *
 * Layer stack (bottom to top):
 *   1. CompositorCanvas    — draws video frames + text + images + blur + transitions + animations
 *   2. InteractionOverlay  — plain React/DOM interaction layer (select/drag/resize/inline text edit), no canvas library
 *
 * This is exactly how Adobe Express / Figma / Canva work:
 * - One canvas that composites everything
 * - A separate transparent interaction layer, built from real DOM elements, for UI handles
 */

import { useEffect, useRef, useCallback, useState } from "react";
import { useAppDetailsContext } from "../../context/useAppContext";
import { useEngineControls } from "../../context/useAppContext";
import { getFps } from "../../utils/getFps";
import { aspectRatioDimensions } from "../../utils/aspectRatios";
import CompositorCanvas from "./CompositorCanvas";
import InteractionOverlay from "./InteractionOverlay";
import TemplateLoaderBadge from "./TemplateLoaderBadge";
import { CanvasEngine } from "../../utils/CanvasEngine";

/** `plain`: the preview of the Simple view, without zoom and with less empty space around it. */
export default function Screen({ plain = false }: { plain?: boolean }) {
  const {
    previewScale, setPreviewScale,
    primaryVideoDimensions, containerDimenions, setContainerDimenions,
    videos, clipsDetails, isShowProcessedVideo,
    selectedAspectRatio, currentTime, setCurrentTime, setSeekTime,
    setFps, activeTemplate,
    textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, generatedCanvasesDetails,
  } = useAppDetailsContext();

  const { setControls, notifyEnded, setBufferedRanges, setIsBuffering: setIsBufferingCtx } = useEngineControls();
  const engineRef = useRef<CanvasEngine | null>(null);
  const notifyEndedRef = useRef(notifyEnded);
  useEffect(() => { notifyEndedRef.current = notifyEnded; }, [notifyEnded]);
  const parentRef = useRef<HTMLDivElement>(null);
  const [engineReady, setEngineReady] = useState(false);

  // ── Container dimensions from aspect ratio ────────────────────────
  useEffect(() => {
    // Clips without their file (not linked yet) still decide the size, or the layout would change.
    if (videos.length === 0 && !(clipsDetails.length > 0 && primaryVideoDimensions.width > 0)) {
      // No video yet — still honour an explicitly chosen aspect ratio
      // (blank vertical composition, text-only template) instead of always
      // forcing 16:9. "original" has no video to derive from, but a plain
      // image-only project (no video, no template) still has SOMETHING to
      // size the canvas from — fall back to the first imported image's own
      // pixel dimensions before giving up and using a hardcoded 1280×720.
      if (selectedAspectRatio === "original") {
        const firstImage = imagesDetails[0];
        setContainerDimenions(
          firstImage ? { width: firstImage.width, height: firstImage.height } : { width: 1280, height: 720 },
        );
        return;
      }
      setContainerDimenions((([w, h]) => ({ width: w, height: h }))(aspectRatioDimensions(selectedAspectRatio)));
      return;
    }
    const vw = primaryVideoDimensions.width || 1280;
    const vh = primaryVideoDimensions.height || 720;
    let cw = vw, ch = vh;
    switch (selectedAspectRatio) {
      case "16:9": case "xfeeds":    ch = vw / (16 / 9); break;
      case "9:16": case "ytshorts": case "instareels": case "tiktok":
        ch = vw * (16 / 9); break;
      case "1:1":  ch = vw; break;
      case "4:5":  ch = vw * (5 / 4); break;
      case "3:4":  ch = vw * (4 / 3); break;
    }
    setContainerDimenions({ width: Math.round(cw), height: Math.round(ch) });
  }, [selectedAspectRatio, primaryVideoDimensions, videos.length, clipsDetails.length > 0]);

  // ── Auto-fit preview scale ─────────────────────────────────────────
  useEffect(() => {
    const el = parentRef.current;
    if (!el || !containerDimenions.width || !containerDimenions.height) return;

    const recalcFit = () => {
      const pw = el.clientWidth - (plain ? 16 : 40);
      const ph = el.clientHeight - (plain ? 16 : 40);
      const fit = Math.min(1, pw / containerDimenions.width, ph / containerDimenions.height);
      setPreviewScale(parseFloat(fit.toFixed(3)));
    };

    recalcFit();

    // Re-fit whenever the preview container itself resizes — covers window
    // resize, device rotation, and switching between the desktop/mobile
    // layouts (which mount a differently-sized preview pane).
    const ro = new ResizeObserver(() => recalcFit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [containerDimenions, plain]);

  // ── Scroll to zoom ─────────────────────────────────────────────────
  useEffect(() => {
    const el = parentRef.current;
    if (!el || plain) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const d = e.deltaY < 0 ? 0.05 : -0.05;
      setPreviewScale(p => parseFloat(Math.min(1, Math.max(0.05, (p ?? 0.5) + d)).toFixed(3)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [plain]);

  // ── Spacebar ──────────────────────────────────────────────────────
  const { play, pause, isPlaying } = useEngineControls();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isShowProcessedVideo) {
        // Don't intercept spacebar when user is typing in a text box or input
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        e.preventDefault();
        isPlaying ? pause() : play();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isPlaying, isShowProcessedVideo]);

  // ── FPS detection ─────────────────────────────────────────────────
  useEffect(() => {
    if (videos.length === 0) return;
    const t = setTimeout(() => getFps(videos[0].video).then(setFps).catch(() => {}), 800);
    return () => clearTimeout(t);
  }, [videos]);

  // ── Engine ready callback ─────────────────────────────────────────
  const [isBuffering, setIsBuffering] = useState(false);

  // The preview is built anew when the layout changes (Simple or Advanced, phone or desktop): stay at the same moment.
  const startAt = useRef(currentTime);
  const handleEngineReady = useCallback((engine: CanvasEngine) => {
    engineRef.current = engine;
    if (startAt.current > 0) engine.seekTo(startAt.current);
    setEngineReady(true);
    engine.onBufferingChange = (buffering) => { setIsBuffering(buffering); setIsBufferingCtx(buffering); };
    engine.onBufferedRangesChange = (ranges) => setBufferedRanges(ranges);
    setControls({
      play: () => engine.play(),
      pause: () => engine.pause(),
      seekTo: (t: number) => {
        engine.seekTo(t);
        setCurrentTime(t);
        setSeekTime(t);
      },
    });
  }, [setControls, setCurrentTime, setSeekTime, setBufferedRanges, setIsBufferingCtx]);

  // ── Time update from engine ───────────────────────────────────────
  const handleTimeUpdate = useCallback((t: number) => {
    setCurrentTime(t);
    setSeekTime(t);
  }, [setCurrentTime, setSeekTime]);

  const { width, height } = containerDimenions;

  return (
    <div
      ref={parentRef}
      className="preview-stage w-full h-full flex items-center justify-center overflow-hidden relative"
    >
      <div
        style={{
          width,
          height,
          transform: `scale(${previewScale ?? 0.5})`,
          transformOrigin: "center center",
          position: "relative",
          flexShrink: 0,
          background: "#000",
          boxShadow: "0 0 0 1px rgba(0,0,0,.35), 0 30px 70px -10px rgba(0,0,0,.75), 0 0 0 1px rgba(255,255,255,.04) inset",
          borderRadius: 4,
          overflow: "hidden",
        }}
      >
        {width > 0 && height > 0 && (
          <>
            {/* Layer 1: The compositor — draws absolutely everything */}
            <CompositorCanvas
              width={width}
              height={height}
              onTimeUpdate={handleTimeUpdate}
              onEngineReady={handleEngineReady}
              // Wired to the existing (previously-unused) notifyEndedRef —
              // without this, isPlaying stayed stuck "true" after a clip
              // finished playing on its own, since only manual pause ever
              // reset it. See notifyEndedRef above.
              onEnded={() => notifyEndedRef.current()}
            />

            {/* Layer 2: interaction only — plain React/DOM (no canvas library), drag/resize handles + inline text edit */}
            {engineReady && (
              <InteractionOverlay width={width} height={height} />
            )}

            {/* Buffering indicator — real loading UI instead of letting the
                canvas just go black while a clip is seeking/fetching data,
                driven by actual video "waiting"/"canplay" events (see
                CanvasEngine.onBufferingChange), not a guess or a timer. */}
            {isBuffering && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none" style={{ background: "rgba(0,0,0,.25)" }}>
                {activeTemplate ? (
                  <TemplateLoaderBadge color={activeTemplate.accentColor || "#8B5CFF"} />
                ) : (
                  <div className="flex flex-col items-center gap-2.5 px-5 py-4 rounded-xl" style={{ background: "rgba(10,10,19,.75)", backdropFilter: "blur(6px)" }}>
                    <div className="w-7 h-7 rounded-full border-2 border-white/15 border-t-signal animate-spin" />
                    <span className="text-[11px] font-semibold text-white/70 tracking-wide">Loading…</span>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* Only a truly empty project shows this — a text/image-only
            composition (no video clip at all) is a valid, playable project
            on its own, After Effects-style, and must not have this overlay
            sitting on top of it hiding the actual content. */}
        {videos.length === 0 && clipsDetails.length === 0 && textsDetails.length === 0 && imagesDetails.length === 0 && blursDetails.length === 0 && shapesDetails.length === 0 && brushesDetails.length === 0 && generatedCanvasesDetails.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-[rgba(255,255,255,.25)]">
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" opacity=".5">
              <rect x="4" y="8" width="40" height="32" rx="5" stroke="currentColor" strokeWidth="1.5"/>
              <path d="M19 17l14 7-14 7V17z" fill="currentColor" opacity=".6"/>
            </svg>
            <p className="text-[14px] font-semibold">{plain ? "Your video appears here" : "No Media"}</p>
            <p className={plain ? "hidden" : "text-[11px] opacity-60"}>{width}×{height} · {selectedAspectRatio}</p>
          </div>
        )}
      </div>

      {/* Zoom percentage indicator */}
      {!plain && <div className="absolute bottom-3 right-3 bg-studio-surface/90 backdrop-blur-sm border border-studio-border rounded-full px-3 py-1 text-[11px] font-mono font-semibold text-ink-secondary select-none pointer-events-none">
        {Math.round((previewScale ?? 0.5) * 100)}%
      </div>}
    </div>
  );
}
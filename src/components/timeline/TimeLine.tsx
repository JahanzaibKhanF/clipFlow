"use client";

/**
 * TimeLine — CapCut-style layout with synchronized label/track scrolling.
 *
 * Layout:
 *  ┌──────────┬──────────────────────────────────────────────────┐
 *  │  LABELS  │  ruler                                           │ ← fixed header row
 *  ├──────────┼──────────────────────────────────────────────────┤
 *  │  labels  │  clip tracks                                     │ ← both scroll together vertically
 *  │  (fixed  │  (scrollable H + V)                             │
 *  │   col)   │                                                  │
 *  └──────────┴──────────────────────────────────────────────────┘
 *
 * Labels column is in the SAME scroll container but positioned sticky-left,
 * so vertical scroll moves both together. Horizontal scroll only moves tracks.
 */
import React, { useEffect, useRef, useState } from "react";
import { useAppDetailsContext } from "../../context/useAppContext";
import { useEngineControls } from "../../context/useAppContext";
import { formatVideoDuration } from "../../utils/formatVideoDuration";
import { LayerType } from "../../types/types";
import TimeLineZoom from "./TimeLineZoom";
import Layers, { ROW_H, ROW_GAP } from "../layers/Layers";
import TemplateBar from "./TemplateBar";
import { Lock as LockIcon, VolumeX, Volume2 } from "@/utils/icons";
import { buildMergedEntries, groupIntoRuns } from "../../utils/layerStack";

export const LABEL_W = 104;
const RULER_H = 28;

export default function TimeLine({ compact = false }: { compact?: boolean }) {
  void compact; // used by mobile Editor to flag the 80px mini-strip; timeline adapts via its container height
  const {
    clipsDetails, totalTime, timelineZoom, setTimelineZoom,
    setCurrentTime, setSeekTime, seekTime, videos, activeTemplate,
    textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, generatedCanvasesDetails,
  } = useAppDetailsContext();
  const { seekTo } = useEngineControls();

  // Same "no video needed" reasoning as Layers.tsx — a text/shape/image-only
  // composition is a valid, playable project (After Effects-style) and must
  // still show its timeline (ruler, layer rows, playhead), not the "Import a
  // video" empty state.
  const hasAnyLayer = videos.length > 0 || clipsDetails.length > 0 || textsDetails.length > 0 || imagesDetails.length > 0
    || blursDetails.length > 0 || shapesDetails.length > 0 || brushesDetails.length > 0
    || generatedCanvasesDetails.length > 0;

  const scrollRef = useRef<HTMLDivElement>(null);
  const trackRef  = useRef<HTMLDivElement>(null);

  // Seek on click on track area
  const onTrackClick = (e: React.MouseEvent) => {
    const el = scrollRef.current;
    const tr = trackRef.current;
    if (!el || !tr || !totalTime) return;
    const x = e.clientX - el.getBoundingClientRect().left + el.scrollLeft - LABEL_W;
    const t = Math.max(0, Math.min(1, x / (tr.scrollWidth - LABEL_W))) * totalTime;
    setSeekTime(t); setCurrentTime(t); seekTo(t);
  };

  // Drag seekbar needle — Pointer Events cover mouse, touch, and stylus
  // with one code path (the old mouse-only version silently did nothing
  // on touch devices, which is part of why the timeline felt broken on mobile).
  const onNeedleDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const el = scrollRef.current;
    const tr = trackRef.current;
    if (!el || !tr || !totalTime) return;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const move = (me: PointerEvent) => {
      const x = me.clientX - el.getBoundingClientRect().left + el.scrollLeft - LABEL_W;
      const t = Math.max(0, Math.min(1, x / (tr.scrollWidth - LABEL_W))) * totalTime;
      setSeekTime(t); setCurrentTime(t); seekTo(t);
    };
    const up = (ev: PointerEvent) => {
      target.releasePointerCapture(ev.pointerId);
      target.removeEventListener("pointermove", move as EventListener);
      target.removeEventListener("pointerup", up as EventListener);
    };
    target.addEventListener("pointermove", move as EventListener);
    target.addEventListener("pointerup", up as EventListener);
  };

  // Scroll-wheel zoom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const fn = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return; // only zoom with Ctrl
      e.preventDefault();
      const max = Math.max(1, Math.min(totalTime ?? 60, 10 + (totalTime ?? 60) / 10));
      setTimelineZoom(p => Math.max(1, Math.min(max, parseFloat((p - e.deltaY / 200).toFixed(2)))));
    };
    el.addEventListener("wheel", fn, { passive: false });
    return () => el.removeEventListener("wheel", fn);
  }, [totalTime, setTimelineZoom]);

  const needlePct = totalTime ? (seekTime / totalTime) * 100 : 0;

  return (
    <div className="w-full h-full flex flex-col bg-studio-surface" style={{ minHeight: 0 }}>

      {/* ── Top header bar ──────────────────────────────────────── */}
      <div className="flex-shrink-0 h-[34px] flex items-center bg-studio-base border-b border-studio-border">
        <div style={{ width: LABEL_W, minWidth: LABEL_W, flexShrink: 0 }}
          className="h-full flex items-center px-3 border-r border-studio-border">
          <span className="text-3xs font-bold text-ink-muted">Layers</span>
        </div>
        <div className="flex-1 flex items-center px-3 gap-2">
          {clipsDetails.length > 0 && (
            <span className="inline-flex items-center gap-1 text-ink-muted text-[13px] font-semibold">
              {clipsDetails.length} clip{clipsDetails.length !== 1 ? "s" : ""}
            </span>
          )}
          <div className="flex-1" />
          <TimeLineZoom />
        </div>
      </div>

      {/* ── Template bar (only when template active) ─────────────── */}
      <TemplateBar />

      {/* ── Body: single scroll container ────────────────────────── */}
      <div ref={scrollRef}
        className="flex-1 min-h-0 overflow-auto scrollbar-thin"
        style={{ position: "relative" }}
      >
        {hasAnyLayer ? (
          <div ref={trackRef}
            style={{ minWidth: `calc(100% * ${timelineZoom})`, minHeight: "100%", display: "flex", flexDirection: "column" }}
          >
            {/* ── Ruler row (sticky top) ──────────────────────── */}
            <div style={{
              position: "sticky", top: 0, zIndex: 20,
              display: "flex", flexShrink: 0,
              background: "rgb(var(--studio-base))",
            }}
            >
              {/* Corner cell */}
              <div style={{ width: LABEL_W, minWidth: LABEL_W, flexShrink: 0, height: RULER_H,
                borderRight: "1px solid", borderBottom: "1px solid", borderColor: "rgb(var(--studio-border))" }}
                className="bg-studio-base"
              />
              {/* Ruler */}
              <div style={{ flex: 1, position: "relative", cursor: "pointer" }} onClick={onTrackClick}>
                <Ruler totalTime={totalTime} />
                {/* Needle head visible in ruler */}
                <div style={{
                  position: "absolute", top: 0, bottom: 0,
                  left: `${needlePct}%`,
                  width: 2, zIndex: 10, pointerEvents: "none",
                }}>
                  <div onPointerDown={onNeedleDown} style={{
                    position: "absolute", top: 0,
                    left: "50%", transform: "translateX(-50%)",
                    width: 13, height: 17,
                    background: "rgb(var(--playhead))",
                    borderRadius: "3px 3px 5px 5px",
                    cursor: "ew-resize", pointerEvents: "all",
                    touchAction: "none",
                  }} />
                  <div style={{
                    position: "absolute", top: 0, bottom: 0,
                    left: "50%", transform: "translateX(-50%)",
                    width: 2, background: "rgb(var(--playhead))",
                  }} />
                </div>
              </div>
            </div>

            {/* ── Tracks + Labels row ─────────────────────────── */}
            <div style={{ flex: 1, display: "flex", position: "relative" }} onClick={onTrackClick}>

              {/* Sticky label column */}
              <div style={{
                position: "sticky", left: 0, zIndex: 10,
                width: LABEL_W, minWidth: LABEL_W, flexShrink: 0,
              }}
                className="bg-studio-base border-r border-studio-border"
              >
                <LabelColumn />
              </div>

              {/* Tracks */}
              <div style={{ flex: 1, position: "relative", paddingBottom: 4 }}>
                {/* Needle line over tracks */}
                <div style={{
                  position: "absolute", top: 0, bottom: 0, zIndex: 5,
                  left: `${needlePct}%`,
                  width: 1.5, background: "rgb(var(--playhead))",
                  pointerEvents: "none",
                }} />
                <Layers />
                {activeTemplate && (
                  <div className="flex items-center justify-center gap-2 py-6 text-ink-faint">
                    <LockIcon size={13} />
                    <span className="text-[13px] font-medium">
                      Clips are locked to this template — use the slots above to pick ranges or replace footage
                    </span>
                  </div>
                )}
              </div>

            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center w-full h-full text-ink-faint text-meta py-8">
            Import media or add a text/shape layer to get started
          </div>
        )}
      </div>
    </div>
  );
}

// ── Ruler ──────────────────────────────────────────────────────────────────
// The tick grid is always 12 divisions, but the number of *labelled* ticks
// adapts to the ruler's real pixel width — on a phone (or a zoomed-out
// timeline) there isn't room for 13 timecodes, so they'd overprint each
// other. We keep every Nth label such that each has ~54px of clear space,
// and pin the first/last labels to the edges so they don't clip.
function Ruler({ totalTime }: { totalTime: number }) {
  const elRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const divs = 12;

  if (!totalTime) return <div ref={elRef} style={{ height: RULER_H }} />;

  const steps = Array.from({ length: divs + 1 }, (_, i) => (i * totalTime) / divs);
  const micro = Array.from({ length: divs * 5 }, (_, i) => (i * totalTime) / (divs * 5));

  // Label every Nth tick so each timecode keeps ~LABEL_PX of clear space.
  // Falls back to a sane default before the ResizeObserver has measured.
  const LABEL_PX = 54;
  const every = Math.max(1, Math.ceil(((divs + 1) * LABEL_PX) / Math.max(width || 320, 1)));

  return (
    <div ref={elRef} style={{ height: RULER_H, position: "relative", width: "100%", borderBottom: "1px solid rgba(0,0,0,.07)" }}
      className="bg-studio-base select-none">
      {micro.map((t, i) => {
        const nearMain = steps.some(s => Math.abs(s - t) < totalTime / 200);
        return (
          <div key={i} style={{
            position: "absolute", bottom: 0,
            left: `${(t / totalTime) * 100}%`,
            width: nearMain ? 1.5 : 1,
            height: nearMain ? 10 : 5,
            background: "rgb(var(--ink-faint))",
            opacity: nearMain ? 0.8 : 0.45,
          }} />
        );
      })}
      {steps.map((t, i) => {
        const isLast = i === steps.length - 1;
        // Keep every Nth label, always keep the first and last, and drop any
        // regular label that would crowd the pinned last one.
        if (!isLast) {
          if (i % every !== 0) return null;
          if (divs - i < every * 0.75) return null;
        }
        // A short video has several marks in one second: the same time is written once.
        if (!isLast && i > 0 && formatVideoDuration(steps[i - every]) === formatVideoDuration(t)) return null;
        const edge = i === 0 ? "left" : isLast ? "right" : "center";
        return (
          <div key={i} style={{
            position: "absolute", top: 3,
            left: edge === "right" ? undefined : `${(t / totalTime) * 100}%`,
            right: edge === "right" ? 2 : undefined,
            transform: edge === "center" ? "translateX(-50%)" : edge === "left" ? "translateX(2px)" : undefined,
            fontSize: 13, fontWeight: 600, color: "rgb(var(--ink-muted))", whiteSpace: "nowrap",
            fontVariantNumeric: "tabular-nums",
          }}>
            {formatVideoDuration(t)}
          </div>
        );
      })}
    </div>
  );
}

// ── LabelColumn ────────────────────────────────────────────────────────────
// REWRITE: labels used to be positioned by the whole-block `layerOrder`
// state (video/image/text/blur as fixed chunks) with their own ▲▼ buttons
// that reordered ONLY that disconnected state — which had zero effect on
// actual compositing (see compositeFrame.ts / layerStack.ts), so clicking
// them didn't change what was on screen, and the label order didn't
// necessarily match it either. Labels are now built from the exact same
// merged/z-sorted run list Layers.tsx renders tracks from (buildMergedEntries
// + groupIntoRuns), so this column is always in sync with what's actually
// on screen. Reordering happens via the ▲▼ chevrons on a SELECTED clip/
// image/text/blur chip itself (in VideoClipsRangeSlider / ImagesRangeSlider
// / TextRangeSlider / BlurRangeSlider) — those already write into the real
// shared zIndex stack, so there's no separate "block" control here anymore.
function LabelColumn() {
  const {
    blursDetails, textsDetails, imagesDetails, clipsDetails, audioDetails, setAudioDetails,
    shapesDetails, brushesDetails, generatedCanvasesDetails, activeTemplate,
  } = useAppDetailsContext();

  if (activeTemplate) return null;

  const CFG = {
    blur:  { label: "Blur" },
    text:  { label: "Text" },
    image: { label: "Image" },
    audio: { label: "Audio" },
    video: { label: "Video" },
    shape: { label: "Shape" },
    brush: { label: "Brush" },
    generatedCanvas: { label: "Graphic" },
  } as const;

  const entries = buildMergedEntries(clipsDetails, imagesDetails, textsDetails, blursDetails, shapesDetails, brushesDetails, generatedCanvasesDetails);
  const runs = groupIntoRuns(entries);

  const rows: { key: string; type: LayerType; label: string; sub?: string; trackZ?: number }[] = [];
  runs.forEach((run, runIdx) => {
    if (run.kind === "video") {
      run.entries.forEach(entry => {
        const z = entry.trackZ!;
        const trackClips = clipsDetails.filter(c => (c.zIndex ?? 0) === z).sort((a, b) => (a.startPosition ?? 0) - (b.startPosition ?? 0));
        // `sourceFileName` is the real original filename (e.g. "beach.mp4");
        // `name` is often just an internal synthetic id used to group/match
        // clips against the `videos` asset list.
        const label = trackClips.length === 1
          ? (trackClips[0].sourceFileName ?? trackClips[0].name)?.slice(0, 10)
          : `${trackClips.length} clips`;
        rows.push({ key: `run-${runIdx}-track-${z}`, type: "video", label: "Video", sub: label });
        const hasAudio = trackClips.some(c => audioDetails.some(a => a.clipId === c.id));
        if (hasAudio) {
          rows.push({ key: `run-${runIdx}-audio-${z}`, type: "audio", label: "Audio", sub: label, trackZ: z });
        }
      });
    } else if (run.kind === "image") {
      run.entries.forEach(entry => {
        const img = imagesDetails.find(i => i.id === entry.id);
        rows.push({ key: `run-${runIdx}-image-${entry.id}`, type: "image", label: CFG.image.label, sub: img?.sourceFileName });
      });
    } else if (run.kind === "text") {
      run.entries.forEach(entry => {
        const z = entry.trackZ!;
        const trackTexts = textsDetails.filter(t => (t.zIndex ?? 0) === z).sort((a, b) => (a.startTime ?? 0) - (b.startTime ?? 0));
        const sub = trackTexts.length === 1 ? trackTexts[0].text : `${trackTexts.length} captions`;
        rows.push({ key: `run-${runIdx}-text-${z}`, type: "text", label: CFG.text.label, sub });
      });
    } else if (run.kind === "shape") {
      run.entries.forEach(entry => {
        const s = shapesDetails.find(sh => sh.id === entry.id);
        rows.push({ key: `run-${runIdx}-shape-${entry.id}`, type: "shape", label: CFG.shape.label, sub: s?.kind });
      });
    } else if (run.kind === "brush") {
      run.entries.forEach(entry => {
        rows.push({ key: `run-${runIdx}-brush-${entry.id}`, type: "brush", label: CFG.brush.label });
      });
    } else if (run.kind === "generatedCanvas") {
      run.entries.forEach(entry => {
        const g = generatedCanvasesDetails.find(gc => gc.id === entry.id);
        rows.push({ key: `run-${runIdx}-generatedCanvas-${entry.id}`, type: "generatedCanvas", label: CFG.generatedCanvas.label, sub: g?.prompt });
      });
    } else {
      run.entries.forEach(entry => {
        rows.push({ key: `run-${runIdx}-blur-${entry.id}`, type: "blur", label: CFG.blur.label });
      });
    }
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: ROW_GAP, paddingBottom: 4, paddingRight: 4 }}>
      {rows.map((row) => {
        // Per-track audio mute — toggles `muted` on every audio entry whose
        // clip sits on this track (row.trackZ). Mirrors the inspector's
        // single-clip mute, at track scope.
        const trackAudios = row.trackZ != null
          ? audioDetails.filter(a => clipsDetails.some(c => c.id === a.clipId && (c.zIndex ?? 0) === row.trackZ))
          : [];
        const trackMuted = trackAudios.length > 0 && trackAudios.every(a => a.muted);
        return (
          <div key={row.key} style={{
            height: ROW_H, flexShrink: 0,
            display: "flex", alignItems: "center", gap: 6,
            paddingLeft: 12, paddingRight: 4,
          }}>
            <div className="flex min-w-0 flex-1 items-baseline gap-1.5 text-[13px] leading-tight">
              <span className="flex-shrink-0 font-semibold text-ink-primary">{row.label}</span>
              {row.sub && <span className="hidden truncate text-ink-muted sm:inline" title={row.sub}>{row.sub}</span>}
            </div>
            {row.trackZ != null && trackAudios.length > 0 && (
              <button
                title={trackMuted ? "Unmute this track" : "Mute this track"}
                onClick={() => setAudioDetails(prev => prev.map(a =>
                  trackAudios.some(t => t.id === a.id) ? { ...a, muted: !trackMuted } : a
                ))}
                style={{
                  flexShrink: 0, width: 16, height: 16, borderRadius: 4, border: "none",
                  display: "grid", placeItems: "center", cursor: "pointer",
                  background: trackMuted ? "rgb(var(--studio-hover))" : "transparent",
                  color: trackMuted ? "rgb(var(--danger-text))" : "rgb(var(--ink-muted))",
                }}
              >
                {trackMuted ? <VolumeX size={10} /> : <Volume2 size={10} />}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
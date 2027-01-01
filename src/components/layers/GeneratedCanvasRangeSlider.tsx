"use client";

/**
 * GeneratedCanvasRangeSlider — the timeline row for a generated-canvas layer
 * (Graphics Agent Milestone 3). Copied from ShapesRangeSlider.tsx — same
 * bounding-box + start/end time model, same shared z-stack, same drag/resize/
 * reorder gestures — only the field names, accent color, and chip icon differ.
 */
import { ChevronUp, ChevronDown, Sparkles } from "@/utils/icons";
import React, { useEffect, useRef, useState } from "react";
import { useAppDetailsContext } from "../../context/useAppContext";
import { formatVideoDuration } from "../../utils/formatVideoDuration";
import { computeAdjacentZ } from "../../utils/zStack";
import { onceSeconds } from "../../utils/ai/generatedCanvasSandbox";

const MIN_WIDTH_PERCENT = 1;

export default function GeneratedCanvasRangeSlider({ onlyIds }: { onlyIds?: string[] } = {}) {
  const {
    totalTime, generatedCanvasesDetails, setGeneratedCanvasesDetails,
    clipsDetails, imagesDetails, textsDetails, blursDetails, shapesDetails, brushesDetails,
    setSelectedGeneratedCanvasId: setCtxGcSel, setSelectedTextId: setCtxTextSel,
    setSelectedImageID: setCtxImageSel, setSelectedBlurId: setCtxBlurSel,
    setSelectedClipId: setCtxClipSel, setSelectedShapeId: setCtxShapeSel, setSelectedBrushId: setCtxBrushSel,
  } = useAppDetailsContext();
  const timelineRef = useRef<HTMLDivElement>(null);
  const [localGcs, setLocalGcs] = useState(generatedCanvasesDetails);
  const [selectedGcId, setSelectedGcId] = useState<string | null>(null);

  const selectInScreen = (id: string) => {
    setSelectedGcId(id);
    setCtxGcSel(id); setCtxTextSel(null); setCtxImageSel(null); setCtxBlurSel(null);
    setCtxClipSel(null); setCtxShapeSel(null); setCtxBrushSel(null);
  };

  useEffect(() => {
    const handleGlobalClick = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".video-generated-canvas")) setSelectedGcId(null);
    };
    window.addEventListener("pointerdown", handleGlobalClick);
    return () => window.removeEventListener("pointerdown", handleGlobalClick);
  }, []);

  useEffect(() => { setLocalGcs(generatedCanvasesDetails); }, [generatedCanvasesDetails]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Delete" && selectedGcId !== null) {
        const updated = localGcs.filter(g => g.id !== selectedGcId);
        setLocalGcs(updated); setGeneratedCanvasesDetails(updated);
        setSelectedGcId(null); setCtxGcSel(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedGcId, localGcs, setGeneratedCanvasesDetails]);

  const updateGcTime = (id: string, newStart: number, newEnd: number, zIndex?: number, movementStart?: number) => {
    const updated = localGcs.map(g => g.id === id
      ? { ...g, startTime: Math.max(0, Math.min(newStart, totalTime)), endTime: Math.max(0, Math.min(newEnd, totalTime)), ...(zIndex !== undefined ? { zIndex } : {}), ...(movementStart !== undefined ? { movementStart } : {}) }
      : g);
    setLocalGcs(updated); setGeneratedCanvasesDetails(updated);
  };

  const otherZs = () => [
    ...clipsDetails.map(c => c.zIndex ?? 0), ...imagesDetails.map(i => i.zIndex ?? 0),
    ...textsDetails.map(t => t.zIndex ?? 0), ...blursDetails.map(b => b.zIndex ?? 0),
    ...shapesDetails.map(s => s.zIndex ?? 0), ...brushesDetails.map(b => b.zIndex ?? 0),
  ];

  const moveGcStack = (id: string, dir: "up" | "down") => {
    const curZ = localGcs.find(g => g.id === id)?.zIndex ?? 0;
    const others = [...localGcs.filter(g => g.id !== id).map(g => g.zIndex ?? 0), ...otherZs()];
    const newZ = computeAdjacentZ(dir, curZ, others);
    const updated = localGcs.map(g => g.id === id ? { ...g, zIndex: newZ } : g);
    setLocalGcs(updated); setGeneratedCanvasesDetails(updated);
  };

  const handleDrag = (e: React.PointerEvent, gcId: string, dragType: "move" | "resize-left" | "resize-right") => {
    e.preventDefault();
    const startX = e.clientX;
    let startY = e.clientY;
    selectInScreen(gcId);
    const idx = localGcs.findIndex(g => g.id === gcId);
    if (idx === -1 || !timelineRef.current || totalTime === 0) return;
    const timelineWidth = timelineRef.current.offsetWidth;
    const orig = { ...localGcs[idx] };

    const others = [...localGcs.filter(g => g.id !== gcId).map(g => g.zIndex ?? 0), ...otherZs()];
    let curZ = orig.zIndex ?? 0;

    const onMouseMove = (me: PointerEvent) => {
      const dt = ((me.clientX - startX) / timelineWidth) * totalTime;
      let s = orig.startTime ?? 0, end = orig.endTime ?? 0;
      if (dragType === "move") {
        const dur = end - s; s += dt; end = s + dur;
        const dy = me.clientY - startY;
        if (Math.abs(dy) > 14) {
          curZ = computeAdjacentZ(dy > 0 ? "down" : "up", curZ, others);
          const updated = localGcs.map(g => g.id === gcId ? { ...g, zIndex: curZ } : g);
          setLocalGcs(updated); setGeneratedCanvasesDetails(updated);
          startY = me.clientY;
        }
      }
      else if (dragType === "resize-left") { s += dt; if (end - s < (MIN_WIDTH_PERCENT / 100) * totalTime) return; }
      else if (dragType === "resize-right") { end += dt; if (end - s < (MIN_WIDTH_PERCENT / 100) * totalTime) return; }
      if (s < 0 || end > totalTime || end <= s) return;
      // A movement that plays once is cut at its beginning, like a video; what stays visible does not shift.
      updateGcTime(gcId, s, end, curZ, dragType === "resize-left" && onceSeconds(orig.code) ? (orig.movementStart ?? 0) + s - orig.startTime : undefined);
    };
    const onMouseUp = () => { document.removeEventListener("pointermove", onMouseMove); document.removeEventListener("pointerup", onMouseUp); };
    document.addEventListener("pointermove", onMouseMove);
    document.addEventListener("pointerup", onMouseUp);
  };

  return (
    <div ref={timelineRef} style={{ width: "100%", display: "flex", flexDirection: "column", gap: 3 }}>
      {[...localGcs]
        .filter(g => !onlyIds || onlyIds.includes(g.id))
        .reverse() // ties: last added is drawn on top (see layerStack.ts)
        .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0)).map(gc => {
        if (gc.startTime === null || gc.endTime === null) return null;
        const left = `${(gc.startTime / totalTime) * 100}%`;
        const width = `${((gc.endTime - gc.startTime) / totalTime) * 100}%`;
        const isSelected = selectedGcId === gc.id;

        return (
          <div key={gc.id} style={{ position: "relative", width: "100%", height: 28 }}>
            <div
              className="video-generated-canvas"
              style={{
                position: "absolute", top: 0, height: "100%", left, width,
                background: "rgb(var(--chip))", color: "rgb(var(--chip-ink))",
                outline: isSelected ? "2px solid rgb(var(--signal-line))" : "none",
                borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center",
                cursor: "move", gap: 4, overflow: "hidden",
                border: gc.animation && gc.animation !== "none" ? "1.5px solid rgb(var(--chip-ink) / .4)" : "none",
              }}
              onPointerDown={e => handleDrag(e, gc.id, "move")}
              onClick={() => selectInScreen(gc.id)}
            >
              <Sparkles size={10} color="currentColor" style={{ flexShrink: 0 }} />
              {(generatedCanvasesDetails.length > 1 || gc.endTime - gc.startTime < totalTime) && (
                <p style={{ color: "rgb(var(--chip-ink))", fontSize: 13, fontWeight: 600, fontFamily: "inherit", flexShrink: 0 }}>
                  {gc.endTime - gc.startTime < 60
                    ? (gc.endTime - gc.startTime).toFixed(1) + "s"
                    : formatVideoDuration(gc.endTime - gc.startTime)}
                </p>
              )}
              <div className="absolute top-0 left-0 h-full w-1.5 cursor-ew-resize z-20" onPointerDown={e => { e.stopPropagation(); handleDrag(e, gc.id, "resize-left"); }} />
              <div className="absolute top-0 right-0 h-full w-1.5 cursor-ew-resize z-20" onPointerDown={e => { e.stopPropagation(); handleDrag(e, gc.id, "resize-right"); }} />
            </div>
            {isSelected && (
              <div style={{ position: "absolute", right: -18, top: "50%", transform: "translateY(-50%)", display: "flex", flexDirection: "column", gap: 1, zIndex: 15 }}>
                <button title="Bring forward (draw on top)"
                  onPointerDown={e => e.stopPropagation()}
                  onClick={e => { e.stopPropagation(); moveGcStack(gc.id, "up"); }}
                  style={{ background: "rgba(20,20,30,.85)", border: "1px solid rgba(255,255,255,.15)", borderRadius: 3, padding: 1, cursor: "pointer", lineHeight: 0 }}>
                  <ChevronUp size={9} color="white" />
                </button>
                <button title="Send backward"
                  onPointerDown={e => e.stopPropagation()}
                  onClick={e => { e.stopPropagation(); moveGcStack(gc.id, "down"); }}
                  style={{ background: "rgba(20,20,30,.85)", border: "1px solid rgba(255,255,255,.15)", borderRadius: 3, padding: 1, cursor: "pointer", lineHeight: 0 }}>
                  <ChevronDown size={9} color="white" />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

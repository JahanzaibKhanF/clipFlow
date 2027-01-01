"use client";

import { useCallback, useRef } from "react";
import { v4 as uuidv4 } from "uuid";
import { useAppDetailsContext } from "../context/useAppContext";
import type { AnimateDrawing } from "../utils/ai/animateJob";
import { fitToComposition } from "../utils/ai/generatedCanvasHandoff";
import { AUTHOR_HEIGHT, AUTHOR_WIDTH, onceSeconds } from "../utils/ai/generatedCanvasSandbox";
import { LOOP_SECONDS } from "../utils/ai/graphicsLoop";
import { allLayerZs, frontmostZ } from "../utils/zStack";

/** Puts AI drawings on the timeline and changes them there. Always works with the project as it is now. */
export function useGraphicLayers() {
  const app = useAppDetailsContext(), latest = useRef(app); latest.current = app;

  const select = useCallback((id: string) => {
    const a = latest.current;
    a.setSelectedClipId(null); a.setSelectedTextId(null); a.setSelectedImageID(null); a.setSelectedBlurId(null);
    a.setSelectedShapeId(null); a.setSelectedBrushId(null); a.setSelectedGeneratedCanvasId(id);
  }, []);
  /** In front of everything, unless `zIndex` says otherwise. */
  const add = useCallback((d: Pick<AnimateDrawing, "code" | "prompt" | "seconds">, at: number, zIndex?: number) => {
    const a = latest.current, { width, height } = a.containerDimenions, id = uuidv4(), startTime = Math.max(0, at), endTime = startTime + d.seconds;
    a.setGeneratedCanvasesDetails((prev) => [...prev, {
      ...fitToComposition({ id, code: d.code, prompt: d.prompt, periodSeconds: onceSeconds(d.code) ?? LOOP_SECONDS, authorWidth: AUTHOR_WIDTH, authorHeight: AUTHOR_HEIGHT, x: 0, y: 0, width: AUTHOR_WIDTH, height: AUTHOR_HEIGHT, opacity: 1, startTime, endTime, animation: "none" }, width, height),
      zIndex: zIndex ?? frontmostZ(allLayerZs(a)),
    }]);
    a.setTotalTime((prev) => Math.max(prev, endTime));
    select(id); return { id, startTime };
  }, [select]);
  /** `seconds`: also a new length on the timeline. */
  const redraw = useCallback((id: string, code: string, prompt: string, seconds?: number) => {
    const a = latest.current, old = a.generatedCanvasesDetails.find((g) => g.id === id), once = onceSeconds(code);
    a.setGeneratedCanvasesDetails((prev) => prev.map((g) => {
      if (g.id !== id) return g;
      const next = { ...g, code, prompt, ...(seconds ? { endTime: g.startTime + seconds } : {}) };
      // Another length of the movement: nothing is cut off its beginning any more.
      if (once !== onceSeconds(g.code)) { next.periodSeconds = once ?? LOOP_SECONDS; delete next.movementStart; }
      return next;
    }));
    if (old && seconds) a.setTotalTime((prev) => Math.max(prev, old.startTime + seconds));
    select(id);
  }, [select]);
  /** New timing or size (1 stays as it is, around its own middle). */
  const adjust = useCallback((id: string, { start, seconds, size = 1 }: { start?: number; seconds?: number; size?: number }) => {
    const a = latest.current, old = a.generatedCanvasesDetails.find((g) => g.id === id); if (!old) return;
    const startTime = start ?? old.startTime, endTime = startTime + (seconds ?? old.endTime - old.startTime), width = old.width * size, height = old.height * size;
    a.setGeneratedCanvasesDetails((prev) => prev.map((g) => (g.id === id ? { ...g, startTime, endTime, width, height, x: g.x - (width - g.width) / 2, y: g.y - (height - g.height) / 2 } : g)));
    a.setTotalTime((prev) => Math.max(prev, endTime)); select(id);
  }, [select]);
  const remove = useCallback((id: string) => {
    latest.current.setGeneratedCanvasesDetails((prev) => prev.filter((g) => g.id !== id)); latest.current.setSelectedGeneratedCanvasId(null);
  }, []);
  return { add, redraw, adjust, remove, select };
}

"use client";

import { useCallback, useRef } from "react";
import { v4 as uuidv4 } from "uuid";
import { useAppDetailsContext } from "../context/useAppContext";
import type { AnimateDrawing } from "../utils/ai/animateJob";
import { fitToComposition } from "../utils/ai/generatedCanvasHandoff";
import { AUTHOR_HEIGHT, AUTHOR_WIDTH } from "../utils/ai/generatedCanvasSandbox";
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
      ...fitToComposition({ id, code: d.code, prompt: d.prompt, periodSeconds: LOOP_SECONDS, authorWidth: AUTHOR_WIDTH, authorHeight: AUTHOR_HEIGHT, x: 0, y: 0, width: AUTHOR_WIDTH, height: AUTHOR_HEIGHT, opacity: 1, startTime, endTime, animation: "none" }, width, height),
      zIndex: zIndex ?? frontmostZ(allLayerZs(a)),
    }]);
    a.setTotalTime((prev) => Math.max(prev, endTime));
    select(id); return { id, startTime };
  }, [select]);
  const redraw = useCallback((id: string, code: string, prompt: string) => {
    latest.current.setGeneratedCanvasesDetails((prev) => prev.map((g) => (g.id === id ? { ...g, code, prompt } : g)));
    select(id);
  }, [select]);
  return { add, redraw, select };
}

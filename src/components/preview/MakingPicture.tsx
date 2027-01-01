"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { DISSOLVE_MS, LEVELS, fillCells, levelAt, making, rgb } from "../../utils/ai/making";

/** Pictures per second: enough for a slow movement, and hardly any work. The short dissolving at the end is smoother. */
const SLOW_MS = 100, QUICK_MS = 33, LONG_EDGE = 480;

/** Lies exactly over the video in the Simple view while the AI works. `width` and `height`: its size on the screen. */
export default function MakingPicture({ width, height }: { width: number; height: number }) {
  const state = useSyncExternalStore(making.subscribe, making.get, making.get), ref = useRef<HTMLCanvasElement>(null), on = state.phase !== "off";
  const fit = LONG_EDGE / Math.max(width, height, 1), w = Math.max(1, Math.round(width * fit)), h = Math.max(1, Math.round(height * fit));
  useEffect(() => {
    const ctx = on ? ref.current?.getContext("2d") : null; if (!ctx) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches, cells = LEVELS.map(() => null as null | { c: HTMLCanvasElement; x: CanvasRenderingContext2D; d: ImageData }), began = performance.now();
    const grid = (level: number) => { let g = cells[level]; if (!g) { const c = document.createElement("canvas"); c.width = Math.round(LEVELS[level] * Math.min(1, w / h)) || 1; c.height = Math.max(1, Math.round(c.width * h / w)); const x = c.getContext("2d")!; g = cells[level] = { c, x, d: x.createImageData(c.width, c.height) }; } return g; };
    let timer: ReturnType<typeof setTimeout> | undefined, heavy = 0;
    const layer = (level: number, t: number, alpha: number, over: boolean, gone: number, colors: [number, number, number][]) => {
      const g = grid(level); fillCells(g.d.data, g.c.width, g.c.height, t, colors, { over, gone }); g.x.putImageData(g.d, 0, 0);
      // First the glow, then the pixels themselves on it.
      ctx.imageSmoothingEnabled = true; ctx.globalAlpha = alpha; ctx.drawImage(g.c, 0, 0, w, h); ctx.imageSmoothingEnabled = false; ctx.globalAlpha = alpha * 0.38; ctx.drawImage(g.c, 0, 0, w, h);
    };
    const draw = () => {
      timer = undefined; if (document.hidden) return; // goes on with `visibilitychange`
      const s = making.get(), at = performance.now(), t = still ? 20 : (at - began) / 1000, gone = s.phase === "end" && !still ? Math.min(1, (at - s.since) / DISSOLVE_MS) : 0, { level, next } = still ? { level: 2, next: 0 } : levelAt(t), colors = s.colors.map(rgb);
      ctx.clearRect(0, 0, w, h); layer(level, t, 1, s.over, gone, colors); if (next) layer(level + 1, t, next, s.over, gone, colors); ctx.globalAlpha = 1;
      // On a busy computer it steps back: the work is more important.
      const took = performance.now() - at; heavy = heavy * 0.8 + took * 0.2;
      if (!still) timer = setTimeout(draw, s.phase === "end" ? QUICK_MS : Math.max(SLOW_MS, heavy * 12));
    };
    const again = () => { clearTimeout(timer); if (!document.hidden) draw(); };
    draw(); document.addEventListener("visibilitychange", again); const stop = making.subscribe(() => { if (still || making.get().phase === "end") again(); });
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", again); stop(); };
  }, [on, w, h]);
  if (!on) return null;
  return (
    <div aria-hidden="true" data-making={state.phase} className={`pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-end justify-center overflow-hidden rounded ${state.phase === "end" ? "motion-reduce:opacity-0 motion-reduce:transition-opacity motion-reduce:duration-500" : ""}`} style={{ width, height }}>
      <canvas ref={ref} width={w} height={h} className="absolute inset-0 h-full w-full" />
      {/* The box with the steps says the same to screen readers. */}
      <p className={`relative mb-4 rounded-full bg-studio-void/80 px-4 py-1.5 text-[15px] font-medium text-ink-primary transition-opacity duration-300 ${state.phase === "end" ? "opacity-0" : ""}`}>{state.words}</p>
    </div>
  );
}

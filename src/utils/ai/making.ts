/**
 * What the preview shows while the AI makes a picture: soft glowing pixels in the colours of the request, which get
 * finer and then dissolve into the real first picture. This file has the state and the pixels, without React or DOM;
 * `MakingPicture.tsx` shows them.
 */
import type { AnimateState } from "./animateJob";

/** Calm colours until the plan is known, or when the planner gave none. */
export const QUIET = ["#1d2430", "#3b4a63", "#7d8ba6", "#d8c9a8"];
/** 3 to 5 colours from the planner, or undefined when there are not enough good ones. */
export function readColors(v: unknown): string[] | undefined {
  const good = (Array.isArray(v) ? v : []).map((c) => /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(c).trim())?.[1].toLowerCase()).filter((c): c is string => !!c).map((c) => `#${c.length === 3 ? [...c].map((x) => x + x).join("") : c}`);
  const different = [...new Set(good)].slice(0, 5); return different.length >= 3 ? different : undefined;
}

/** Plain words for what happens right now. No percentage: nobody knows how long a free AI takes. */
export function makingWords(s: Pick<AnimateState, "kind" | "step" | "label" | "writing">): string {
  if (s.step === "look") return "Checking the picture";
  if (/^(Repairing|Putting|Adding|Fixing)/.test(s.label)) return "Finishing the details";
  const writes = s.writing[0]?.stage === "writing";
  return s.kind === "change" ? (writes ? "Changing the picture" : "Planning the change") : writes ? "Building the scene" : "Planning the scene";
}

export type MakingState = { /** `end`: it dissolves. */ phase: "off" | "on" | "end"; /** On top of a picture that is there already. */ over: boolean; colors: string[]; words: string; since: number };
/** A picture that does not come must not hold up the video for longer than this. */
export const WAIT_FOR_PICTURE_MS = 8000, DISSOLVE_MS = 1100;
export function createMaking(now: () => number = () => performance.now()) {
  let state: MakingState = { phase: "off", over: false, colors: QUIET, words: "", since: 0 }, waiting: { key: string; then: () => void; timer: ReturnType<typeof setTimeout> } | null = null, off: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>(), set = (next: Partial<MakingState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
  const dissolve = () => { if (state.phase !== "on") return; set({ phase: "end", since: now() }); clearTimeout(off); off = setTimeout(() => set({ phase: "off" }), DISSOLVE_MS); };
  const arrived = () => { const w = waiting; if (!w) return; waiting = null; clearTimeout(w.timer); dissolve(); w.then(); };
  return {
    get: () => state,
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    begin: (over: boolean, words: string, colors?: string[]) => { clearTimeout(off); if (waiting) arrived(); clearTimeout(off); set(state.phase === "on" ? { words, colors: colors ?? state.colors } : { phase: "on", over, words, colors: colors ?? QUIET, since: now() }); },
    say: (words: string) => { if (state.phase === "on" && words !== state.words) set({ words }); },
    /** The finished drawing is in the project. `then` runs when its first picture can be seen. */
    ready: (id: string, code: string, then: () => void) => { if (waiting) arrived(); waiting = { key: `${id} ${code}`, then, timer: setTimeout(arrived, WAIT_FOR_PICTURE_MS) }; },
    /** The preview has the first picture of this code. */
    shown: (id: string, code: string) => { if (waiting?.key === `${id} ${code}`) arrived(); },
    /** Nothing more will come: an error, Cancel, or a request without a picture. */
    end: () => { if (!waiting) dissolve(); },
  };
}
export const making = createMaking();

// ---- The pixels
/** Columns of the grid: coarse at first, finer with every level. */
export const LEVELS = [32, 44, 60, 78, 96] as const, LEVEL_SECONDS = [0, 7, 20, 45, 90];
/** Which two grids are visible and how much of the finer one. */
export function levelAt(seconds: number): { level: number; next: number } {
  let level = 0; while (level < LEVELS.length - 1 && seconds >= LEVEL_SECONDS[level + 1]) level++;
  const left = level < LEVELS.length - 1 ? LEVEL_SECONDS[level + 1] - seconds : Infinity; return { level, next: left < 3 ? 1 - left / 3 : 0 };
}
export const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const fixed = (i: number) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
const soft = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
/**
 * Fills RGBA cells of one grid. Everything follows from `t` (seconds), so nothing has to be kept between pictures.
 * `gone`: 0 to 1, how far the cells have dissolved. `over`: partly see-through, a picture lies below.
 */
export function fillCells(data: Uint8ClampedArray, columns: number, rows: number, t: number, colors: [number, number, number][], { over = false, gone = 0 } = {}): void {
  const last = colors.length - 1, tall = rows / columns;
  for (let y = 0, i = 0; y < rows; y++) for (let x = 0; x < columns; x++, i += 4) {
    const u = (x + 0.5) / columns, v = ((y + 0.5) / rows) * tall, own = fixed(x * 57 + y * 131);
    // Two slow streams that bend each other decide the colour, a third one the light. Now and then a single pixel glints.
    const bend = Math.sin(v * 7.3 - t * 0.31 + Math.sin(u * 5.1 + t * 0.19) * 1.6), flow = Math.sin(u * 8.3 + t * 0.27 + bend * 1.5) * 0.52 + Math.sin(v * 9.7 - t * 0.22 + u * 3.9) * 0.34;
    const at = Math.min(0.999, Math.max(0, 0.52 + flow * 0.66 + (own - 0.5) * 0.1)) * last, k = Math.floor(at), f = soft(at - k), a = colors[k], b = colors[Math.min(last, k + 1)];
    const glow = soft(0.5 + 0.5 * Math.sin(u * 6.1 - t * 0.43 + bend * 1.4)), edge = 1 - Math.hypot(u - 0.5, (v / tall - 0.5) * 0.8) * 0.5, light = (0.66 + glow * 0.5) * edge, glint = Math.max(0, Math.sin(t * (0.5 + own * 0.6) + own * 90)) ** 40 * 0.55 * edge;
    for (let c = 0; c < 3; c++) { const base = (a[c] + (b[c] - a[c]) * f) * light + 12 * edge; data[i + c] = base + (colors[last][c] * 1.1 - base) * glint; }
    const stays = gone ? soft((own * 0.8 + 0.2 - gone) * 5) * (1 - gone * gone) : 1; data[i + 3] = 255 * (over ? 0.3 + glow * 0.42 : 1) * stays;
  }
}

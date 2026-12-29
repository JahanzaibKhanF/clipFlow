/** Honest time estimates for a drawing that is being written, from how long earlier ones took in this browser. */
export type Effort = "low" | "medium";
export type WriteTime = { effort: Effort; seconds: number; lines: number };
export type WriteStage = "waiting" | "thinking" | "writing";
export type WriteProgress = { name: string; /** How long its model may think. */ effort: Effort; stage: WriteStage; lines: number; /** The reply so far, for the rough preview. */ reply: string; startedAt: number; writingSince?: number };

/** First guesses from the few runs of 2026-12-29 (docs/ai-audit/ai-animate/README.md), until this browser has its own. */
export const USUAL: Record<WriteTime["effort"], { seconds: number; lines: number }> = { low: { seconds: 90, lines: 450 }, medium: { seconds: 200, lines: 500 } };
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
export function usual(effort: WriteTime["effort"], times: WriteTime[]) {
  const own = times.filter((t) => t.effort === effort).slice(0, 9);
  return own.length ? { seconds: median(own.map((t) => t.seconds)), lines: median(own.map((t) => t.lines)) } : USUAL[effort];
}
/** Seconds left, or null when it already takes longer than usual and any number would be invented. */
export function secondsLeft(p: WriteProgress, times: WriteTime[], now: number): number | null {
  const typical = usual(p.effort, times), wrote = p.writingSince ? (now - p.writingSince) / 1000 : 0;
  // While it writes, its own speed says more than any average.
  const left = p.lines >= 30 && wrote >= 4 ? ((typical.lines - p.lines) * wrote) / p.lines : typical.seconds - (now - p.startedAt) / 1000;
  return left >= 3 ? left : null;
}
export function sayLeft(seconds: number | null, stage: WriteStage): string {
  if (seconds === null) return stage === "writing" ? "Almost done, longer than usual" : "Taking longer than usual";
  return seconds < 50 ? `About ${Math.max(10, Math.ceil(seconds / 10) * 10)} seconds left` : `About ${Math.round(seconds / 60) || 1} min left`;
}
export const sayUsual = (seconds: number) => (seconds < 100 ? "1 to 2 minutes" : `${Math.max(1, Math.floor(seconds / 60))} to ${Math.ceil(seconds / 60) + 1} minutes`);

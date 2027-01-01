/**
 * What happens when a small AI is busy: wait briefly, ask it once more, then ask a free backup. Used for the
 * planner and for the AI Director. One that was busy a few minutes ago is asked last (resting.ts). The big drawing models are never used for this. No network code here.
 */
import { isFreeModel } from "./graphicsLoop";

export const BUSY_PAUSE_MS = 2500, MAX_BACKUPS = 2;
export const TRYING = "The AI is busy, trying again";

/** "busy": it can help to wait. "daily": today's free calls are used up, so only another model helps. */
export function busyReason(message: string, code?: string): "busy" | "daily" | null {
  if (/daily|per[- ]day/i.test(message)) return "daily";
  return code === "rate_limit" || /HTTP (429|503)\b|\(code (429|503)\)|rate or quota limit|high demand|overloaded/i.test(message) ? "busy" : null;
}

/** Free OpenRouter models from the server's own list. Never Gemini: its free calls belong to the drawings. */
export const backupModels = (names: string[], instead?: string): string[] => names.filter((n) => n.startsWith("openrouter::") && isFreeModel(n) && n !== instead).slice(0, MAX_BACKUPS);

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((done, fail) => {
  const stop = () => { clearTimeout(timer); fail(signal.reason ?? new DOMException("Stopped", "AbortError")); };
  const timer = setTimeout(() => { signal.removeEventListener("abort", stop); done(); }, ms);
  if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
});

/**
 * Asks the first of `models`; only when that one is busy, once more and then the others. `why` reads the error.
 * When nothing helps, the first error is thrown: it says why the usual AI did not answer.
 */
export async function askWithBackup<M, R>(models: M[], ask: (model: M) => Promise<R>, why: (error: unknown) => "busy" | "daily" | null, { signal, onBusy, pauseMs = BUSY_PAUSE_MS, memory }: { signal: AbortSignal; onBusy?: () => void; pauseMs?: number; /** Remembers whether the first of `models` is busy. */ memory?: { rests(): boolean; rest(daily: boolean): void } }): Promise<R> {
  let first: unknown; const backups = models.slice(1), others = async (): Promise<{ answer: R } | null> => {
    for (const model of backups.splice(0)) {
      signal.throwIfAborted();
      try { return { answer: await ask(model) }; } catch (error) { if (signal.aborted) throw error; }
    }
    return null;
  };
  if (backups.length && memory?.rests()) { const found = await others(); if (found) return found.answer; signal.throwIfAborted(); }
  try { return await ask(models[0]); }
  catch (error) {
    const reason = signal.aborted ? null : why(error); if (!reason) throw error;
    first = error; onBusy?.();
    if (reason === "busy") {
      await pause(pauseMs, signal);
      try { return await ask(models[0]); } catch (again) { if (signal.aborted || !why(again)) throw again; if (why(again) === "daily") first = again; }
    }
  }
  memory?.rest(why(first) === "daily");
  const found = await others(); if (found) return found.answer;
  throw first;
}

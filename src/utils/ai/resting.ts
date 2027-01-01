/**
 * Which AI was busy a short while ago. It is asked last until then, so the next request does not wait for it again.
 * The memory survives a reload of the page (`kept`); without storage it lasts as long as the page. No network here.
 */
export const REST_MS = 10 * 60000, DAILY_REST_MS = 60 * 60000;
const KEY = "clipflow:ai-resting";
export type Resting = { /** Busy, silent, or its free calls of today are used up. */ rest(name: string, daily?: boolean): void; rests(name: string): boolean; wake(name: string): void; /** Resting ones last, otherwise in the same order. */ order(names: string[]): string[] };

export function createResting(kept?: Pick<Storage, "getItem" | "setItem">, now: () => number = Date.now): Resting {
  let until: Record<string, number> = {}, stored = true;
  const read = () => { if (!kept || !stored) return; try { const saved = JSON.parse(kept?.getItem(KEY) ?? "null"); until = Object.fromEntries(Object.entries(saved ?? {}).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] < now() + DAILY_REST_MS + 1)); } catch { /* only this page remembers */ } };
  const write = () => { until = Object.fromEntries(Object.entries(until).filter(([, t]) => t > now())); try { kept?.setItem(KEY, JSON.stringify(until)); stored = true; } catch { stored = false; } };
  const rests = (name: string) => { read(); return (until[name] ?? 0) > now(); };
  return {
    rests,
    rest: (name, daily) => { read(); until[name] = Math.max(until[name] ?? 0, now() + (daily ? DAILY_REST_MS : REST_MS)); write(); },
    wake: (name) => { if (rests(name)) { delete until[name]; write(); } },
    order: (names) => [...names.filter((n) => !rests(n)), ...names.filter(rests)],
  };
}
/** The one memory of this browser, shared by drawing, planner and AI Director. */
export const resting: Resting = createResting((() => { try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; } })());

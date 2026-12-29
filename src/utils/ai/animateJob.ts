/**
 * One "AI Animate" job for the editor: make a drawing, or change one that is on the timeline. It
 * lives outside React, so it goes on while the user edits or opens another panel. No network or
 * DOM code here: both are passed in, so the rules can be tested with fake replies.
 */
import { FREE_REVIEWERS, FREE_WRITERS, isFreeModel, runGraphicsLoop, type Blind, type Drawing, type LoopResult, type Problem, type Reply } from "./graphicsLoop";

/** `look`: 8 frames over one repeat of the movement plus one full-size frame. `thumb`: one small picture. `filled`: nothing around the subject is transparent. */
export type AnimateFrames = { look: string[]; thumb: string; filled?: boolean };
/** `none`: only the subject, to lie over the user's own video. */
export type AnimateBackground = "scene" | "none";
export type AnimateDrawing = { id: string; name: string; prompt: string; code: string; thumb: string; seconds: number; said?: string };
export type AnimateMode = "fast" | "best";
export type AnimateStep = "draw" | "look" | "fix";
/** `drawing`: the new version, not used until the user accepts it. */
export type AnimateChange = { layerId: string; oldCode: string; oldThumb: string; text: string; drawing?: AnimateDrawing; verdict?: string };
export type AnimateState = {
  busy: boolean; kind: "make" | "change"; step: AnimateStep; label: string; startedAt: number; seconds: number;
  drawings: AnimateDrawing[]; best?: string; picked?: string; change?: AnimateChange; notice: string; error: string;
};
export type AnimatePorts = {
  post(path: string, body: object, signal: AbortSignal): Promise<{ status: number; data: any }>;
  /** Names of the models this server has a key for. */
  models(): Promise<string[]>;
  render(code: string): Promise<{ frames: AnimateFrames } | { error: string }>;
  load?(): AnimateDrawing[]; save?(drawings: AnimateDrawing[]): void;
  now?: () => number; wait?: (ms: number) => Promise<unknown>; random?: () => number;
};
type Trouble = "key" | "daily" | "busy" | "slow" | "code" | "offline" | "other";
export const ERRORS: Record<Trouble, string> = {
  key: "No AI key is set up. Add GEMINI_API_KEY and GEMINI_MODELS to .env.development.local, then restart the dev server.",
  daily: "Today's free limit is used up. It resets at midnight Pacific time.",
  busy: "The free models are busy right now. Try again in a few minutes.",
  slow: "The AI took too long and was stopped. Try again.",
  code: "The AI wrote code that does not run, and repairing it did not help. Try again or describe it more simply.",
  offline: "Could not reach the app's server. Is it still running?",
  other: "The AI gave no usable answer. Try again.",
};
const MAX_KEPT = 12, short = (model: string) => model.split("::")[1]?.split("/").pop()?.replace(":free", "") ?? model;

export function troubleOf(status: number, data: { error?: string; code?: string; debugUpstream?: { reason?: string } }): Trouble {
  const said = `${data.error ?? ""} ${data.debugUpstream?.reason ?? ""}`;
  if (data.code === "configuration" || /HTTP 40[13]\b/.test(said)) return "key";
  if (/per[- ]day|daily/i.test(said)) return "daily";
  if (data.code === "rate_limit" || /HTTP 503|high demand|overloaded/i.test(said)) return "busy";
  return data.code === "stopped" ? "slow" : "other";
}

export function createAnimateJob(ports: AnimatePorts) {
  const now = ports.now ?? Date.now, listeners = new Set<() => void>();
  let state: AnimateState = { busy: false, kind: "make", step: "draw", label: "", startedAt: 0, seconds: 0, drawings: [], notice: "", error: "" };
  let running: AbortController | null = null, runs = 0;
  const set = (next: Partial<AnimateState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
  const keep = (drawings: AnimateDrawing[]) => { set({ drawings }); try { ports.save?.(drawings); } catch { /* storage full: they stay in memory */ } };
  let loaded = false, chosen = false;

  async function run(kind: "make" | "change", work: (tools: { models: string[]; signal: AbortSignal; ask: Ask; trouble: () => Trouble }) => Promise<void>) {
    if (running) return;
    const controller = running = new AbortController(), signal = controller.signal, startedAt = now();
    let trouble: Trouble = "other", lastFailed = "";
    const ask: Ask = async (path, model, body, pick) => {
      if (lastFailed && lastFailed !== model) set({ notice: `${short(lastFailed)} ${trouble === "daily" ? "reached today's free limit" : trouble === "busy" ? "is busy" : "did not answer"}. Using ${short(model)}.` });
      lastFailed = "";
      let status = 0, data: any = {};
      try { ({ status, data } = await ports.post(path, { ...body, [path === "/review" ? "reviewer" : "model"]: model, maxCalls: 1 }, signal)); }
      catch { trouble = "offline"; return { ok: false, error: ERRORS.offline, calls: 0 }; }
      const calls = typeof data?.apiCalls === "number" ? data.apiCalls : 1;
      if (status === 200) return { ok: true, value: pick(data), calls };
      trouble = troubleOf(status, data ?? {}); lastFailed = model;
      return { ok: false, error: data?.error ?? "", calls, stop: trouble === "daily" || trouble === "key", busy: trouble === "busy", slow: trouble === "slow" };
    };
    set({ busy: true, kind, step: "draw", label: "Planning…", startedAt, seconds: 0, notice: "", error: "", change: undefined, ...(kind === "make" ? { best: undefined, picked: undefined } : {}) });
    try {
      const models = (await ports.models()).filter(isFreeModel);
      if (!FREE_WRITERS.some((m) => models.includes(m))) { set({ error: ERRORS.key }); return; }
      if (!signal.aborted) await work({ models, signal, ask, trouble: () => trouble });
    } catch { set({ error: signal.aborted ? "" : ERRORS.offline }); }
    finally {
      if (signal.aborted) set({ error: "", notice: state.drawings.length ? "Stopped. Finished drawings are kept." : "Stopped." });
      running = null; set({ busy: false, label: "", seconds: Math.round((now() - startedAt) / 1000) });
    }
  }
  /** A failed or cancelled loop must not leave the interface waiting for a step that never answers. */
  const until = <T,>(signal: AbortSignal, work: Promise<T>) => Promise.race([work, new Promise<null>((stop) => signal.addEventListener("abort", () => stop(null), { once: true }))]);
  const options = (models: string[], signal: AbortSignal) => ({
    writers: FREE_WRITERS.filter((m) => models.includes(m)), reviewers: FREE_REVIEWERS.filter((m) => models.includes(m)),
    // Somebody is waiting: one short pause, then the next model.
    busyWaits: [15000], signal, wait: ports.wait, random: ports.random,
  });
  const code = (d: any) => ({ code: d.code as string, changes: d.changes as string[] | undefined });
  const { render } = ports;

  return {
    get: () => {
      if (!loaded) { loaded = true; try { const drawings = ports.load?.() ?? []; if (drawings.length) state = { ...state, drawings, picked: drawings[0].id, best: undefined }; } catch { /* nothing usable was saved */ } }
      return state;
    },
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    pick: (id: string) => { chosen = true; set({ picked: id }); },
    cancel: () => running?.abort(),
    /** Only the new version is dropped from view; it stays in the list of drawings. */
    closeChange: () => set({ change: undefined }),

    make: (prompt: string, mode: AnimateMode, seconds: number, background: AnimateBackground = "scene") => run("make", async ({ models, signal, ask, trouble }) => {
      const id = `${now()}-${++runs}`, before = state.drawings, takes = mode === "best" ? 3 : 1;
      chosen = false;
      // A drawing that paints a backdrop although none was asked for gets one repair; after that it is kept as it is.
      let sentBack = false, stillFilled = false;
      const renderFor = async (source: string) => {
        const shown = await render(source);
        if (background !== "none" || "error" in shown || !shown.frames.filled) return shown;
        if (sentBack) { stillFilled = true; return shown; }
        sentBack = true;
        return { error: "The canvas must stay transparent around the subject, but the code paints a background over all of it. Remove everything that is not the subject." };
      };
      const show = (r: LoopResult<AnimateFrames>) => {
        if (signal.aborted) return;
        const done = [...r.firsts, ...r.rounds.flatMap((f) => (f.drawing ? [f.drawing] : []))].filter((d) => d.frames);
        const toView = (d: Drawing<AnimateFrames>): AnimateDrawing => ({ id: `${id}-${d.name}`, name: d.name.replace("first", "Drawing").replace("fix", "Fix"), prompt, code: d.code, thumb: d.frames!.thumb, seconds, said: d.blind?.subject });
        const best = r.final && `${id}-${r.final.name}`;
        // The user's own choice stays; otherwise the best one is selected.
        keep([...done.map(toView), ...before].slice(0, MAX_KEPT));
        set({ best, picked: chosen ? state.picked : best ?? (done[0] && `${id}-${done[0].name}`) });
      };
      const result = await until(signal, runGraphicsLoop<AnimateFrames>({
        write: ({ take, problems, runError, ...rest }, model) => {
          set(take ? { step: "draw", label: `Planning and drawing${takes > 1 ? ` version ${take} of ${takes}` : ""}…` } : { step: "fix", label: runError ? "Repairing the code…" : "Fixing what looked wrong…" });
          if (take || problems) sentBack = false;
          return take ? ask("", model, { prompt, take, background }, code) : ask("/refine", model, { prompt, code: rest.code, good: rest.good, problems, runError, images: rest.frames?.look }, code);
        },
        render: renderFor,
        blind: (f, model) => { set({ step: "look", label: "Looking at the drawing…" }); return ask("/review", model, { mode: "blind", prompt, background, sets: [f.look] }, (d) => d.blind as Blind); },
        rank: (list, model) => { set({ step: "look", label: "Choosing the best drawing…" }); return ask("/review", model, { mode: "rank", prompt, background, sets: list.map((f) => f.look) }, (d) => ({ order: d.order as number[], why: d.why as string })); },
        review: (f, { blind, tried }, model) => { set({ step: "look", label: "Looking for problems…" }); return ask("/review", model, { mode: "review", prompt, background, sets: [f.look], blind, tried }, (d) => ({ good: d.good as string[], problems: d.problems as Problem[] })); },
        compare: (a, b, model) => { set({ step: "look", label: "Comparing old and new…" }); return ask("/review", model, { mode: "compare", prompt, background, sets: [a.look, b.look] }, (d) => d.verdict as { better: 0 | 1 | null; clearly: boolean; why: string }); },
      }, { ...options(models, signal), takes, maxRounds: mode === "best" ? undefined : 0, onUpdate: show }));
      if (!result || signal.aborted) return;
      show(result);
      if (!result.final) set({ error: result.firsts.length ? ERRORS.code : ERRORS[trouble()] });
      else if (result.stopped) set({ notice: `Stopped early, your drawings are kept. ${ERRORS[trouble()]}` });
      else if (stillFilled) set({ notice: "The AI drew a background although none was asked for. Try again if you need it transparent." });
      else if (mode === "fast" && !result.final.blind) set({ notice: "This drawing could not be checked by the reviewer." });
    }),

    change: (layer: { id: string; code: string; prompt?: string; seconds: number }, text: string) => run("change", async ({ models, signal, ask, trouble }) => {
      const prompt = layer.prompt?.trim() || "an animation", old = await until(signal, ports.render(layer.code));
      if (!old || signal.aborted) return;
      if ("error" in old) { set({ error: "This graphic does not run, so it cannot be changed." }); return; }
      const change: AnimateChange = { layerId: layer.id, oldCode: layer.code, oldThumb: old.frames.thumb, text };
      set({ change });
      let verdict = "";
      const result = await until(signal, runGraphicsLoop<AnimateFrames>({
        write: ({ runError, code: broken }, model) => {
          set({ step: "fix", label: runError ? "Repairing the code…" : "Changing the drawing…" });
          return ask("/refine", model, runError ? { prompt: `${prompt}. ${text}`.slice(0, 1000), code: broken, runError } : { prompt, code: layer.code, change: text, images: old.frames.look }, code);
        },
        render,
        blind: (f, model) => {
          set({ step: "look", label: "Checking the change…" });
          return ask("/review", model, { mode: "change", prompt, change: text, sets: [old.frames.look, f.look] }, (d) => {
            verdict = `${d.change.done ? (d.change.kept ? "The change is visible and the rest is the same." : "The change is visible, but something else changed too.") : "The change is hard to see."} ${d.change.why}`;
            return { subject: verdict, motion: "", unclear: "" };
          });
        },
        rank: async () => ({ ok: false, error: "", calls: 0 }), review: async () => ({ ok: false, error: "", calls: 0 }), compare: async () => ({ ok: false, error: "", calls: 0 }),
      }, { ...options(models, signal), takes: 1, maxRounds: 0, onUpdate: (r) => {
        const made = r.firsts[0]; if (signal.aborted || !made?.frames || state.change?.drawing) return;
        const drawing: AnimateDrawing = { id: `${now()}-${++runs}`, name: "Changed", prompt: `${prompt}. ${text}`.slice(0, 1000), code: made.code, thumb: made.frames.thumb, seconds: layer.seconds };
        keep([drawing, ...state.drawings].slice(0, MAX_KEPT)); set({ change: { ...change, drawing } });
      } }));
      if (!result || signal.aborted) return;
      if (!result.final || !state.change?.drawing) set({ change: undefined, error: result.firsts.length ? ERRORS.code : ERRORS[trouble()] });
      else set({ change: { ...state.change, verdict: verdict || "The change could not be checked. Look at it yourself." } });
    }),
  };
}
type Ask = <T>(path: string, model: string, body: object, pick: (data: any) => T) => Promise<Reply<T>>;
export type AnimateJob = ReturnType<typeof createAnimateJob>;

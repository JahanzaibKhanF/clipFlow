/**
 * One "AI Animate" job for the editor: make a drawing, or change one that is on the timeline. It
 * lives outside React, so it goes on while the user edits or opens another panel. No network or
 * DOM code here: both are passed in, so the rules can be tested with fake replies.
 */
import { isThreeCode, onceSeconds } from "./generatedCanvasSandbox";
import { sayLeft, sayUsual, secondsLeft, usual, type Effort, type WriteProgress, type WriteTime } from "./animateTimes";
import { createResting, type Resting } from "./resting";
import { FREE_REVIEWERS, FREE_WRITERS, isFreeModel, runGraphicsLoop, type Blind, type Drawing, type LoopResult, type Problem, type Reply } from "./graphicsLoop";

/** `look`: 8 frames over one repeat of the movement plus one full-size frame. `thumb`: one small picture. `filled`: nothing around the subject is transparent. */
export type AnimateFrames = { /** Empty until `more` was asked. */ look: string[]; thumb: string; filled?: boolean; /** Length of a movement that plays once. */ once?: number; /** Makes the pictures for the check. Without it they are there already. */ more?: () => Promise<AnimateFrames | undefined> };
/** What still goes on after the first picture is there. `done`: the repaired drawing if it won the comparison, and for a change what the check says. */
export type Behind = { stop(): void; done: Promise<{ better?: AnimateDrawing; note: string }> };
/** `none`: only the subject, to lie over the user's own video. */
export type AnimateBackground = "scene" | "none";
export type AnimateDrawing = { id: string; name: string; prompt: string; code: string; thumb: string; seconds: number; said?: string; createdAt?: number; /** Drawings of one "Best" run belong together. */ run?: string };
/** One line of the small details view: the only place where model names are shown. */
export type AnimateDetail = { what: string; model: string; result: string; queueMs?: number; startMs?: number; thinkMs?: number; writeMs?: number; totalMs: number; lines?: number; thoughtTokens?: number };
export type AnimateMode = "fast" | "best";
export type AnimateStep = "draw" | "look" | "fix";
/** `drawing`: the new version, not used until the user accepts it. */
export type AnimateChange = { layerId: string; oldCode: string; oldThumb: string; text: string; drawing?: AnimateDrawing; verdict?: string };
export type AnimateState = {
  busy: boolean; kind: "make" | "change"; mode?: AnimateMode; step: AnimateStep; label: string; startedAt: number; seconds: number;
  /** `best`: what the AI suggests. The choice is the user's: `picked`. `run`: the drawings of the latest run. */
  /** The drawing being made plays once, for so many seconds. */ once?: number;
  drawings: AnimateDrawing[]; best?: string; picked?: string; run?: string; change?: AnimateChange; notice: string; error: string;
  /** Drawings being written right now, and what was asked of which model. */
  writing: WriteProgress[]; details: AnimateDetail[]; deleted?: AnimateDrawing;
};
export type AnimateEvent = { type: "sent" } | { type: "thinking"; chars: number } | { type: "text"; text: string };
export type AnimatePorts = {
  /** With `onEvent`, progress is reported while the model works. */
  post(path: string, body: object, signal: AbortSignal, onEvent?: (e: AnimateEvent) => void): Promise<{ status: number; data: any }>;
  /** Names of the models this server has a key for. */
  models(): Promise<string[]>;
  /** `unavailable`: 3D cannot run in this browser, whatever the code. */
  /** `quick`: only what is needed to show it; the pictures for the check come later (`more`). */
  render(code: string, quick?: boolean): Promise<{ frames: AnimateFrames; /** Parts of 3D code that do not run and were left out. */ missing?: string[] } | { error: string; unavailable?: boolean }>;
  /** Why 3D cannot be shown here, or "". */ no3d?(): Promise<string>;
  /** Drawings are kept one by one, so that a second tab cannot overwrite them. */
  load?(): Promise<AnimateDrawing[]>; save?(drawing: AnimateDrawing, max: number): Promise<void>; remove?(id: string): Promise<void>;
  loadTimes?(): WriteTime[]; saveTimes?(times: WriteTime[]): void;
  /** Which AI was busy a short while ago. */ resting?: Resting;
  /** Only tests set this. */ limits?: { start: number; silent: number; total?: number };
  now?: () => number; wait?: (ms: number) => Promise<unknown>; random?: () => number;
};
type Trouble = "key" | "daily" | "busy" | "slow" | "code" | "offline" | "other";
export const ERRORS: Record<Trouble, string> = {
  key: "No AI key is set up. Add GEMINI_API_KEY and GEMINI_MODELS to .env.development.local, then restart the dev server.",
  daily: "Today's free limit is used up. It resets at midnight Pacific time.",
  busy: "The free models are busy right now. Try again in a few minutes.",
  slow: "The AI took too long and was stopped. Try again.",
  code: "This drawing did not work out, even after several tries. Try again or describe it more simply.",
  offline: "Could not reach the app's server. Is it still running?",
  other: "The AI gave no usable answer. Try again.",
};
export const MAX_KEPT = 20;
/**
 * A writer that has not begun by then (or falls silent for longer) gets company: the next free model
 * is asked as well and the first finished drawing wins. The silent one is not given up, because it
 * may still deliver, and its call is already spent. Two at once are enough: a third is asked only when one failed
 * or both are silent for long, because each model has only a few free calls a day.
 */
export const START_WITHIN_MS = 15000, SILENT_MS = 60000;
/** One drawing or change that somebody waits for never takes longer than this, all repairs included. */
export const TOTAL_MS = 7 * 60000;
/**
 * Quality before speed: the main AI always thinks as much as it did for the best drawings so far. Only a
 * backup thinks less, and only where somebody has already waited for the main AI (Fast, a change, a repair).
 */
export const effortFor = (model: string, hurry: boolean): Effort => (hurry && model !== FREE_WRITERS[0] ? "low" : "medium");
const FILLED = "The AI drew a background although none was asked for. Try again if you need it transparent.", NO_PICTURES = { ok: false as const, error: "no pictures for the check", calls: 0, slow: true };
/** With the pictures for the check, made only once. */
const asked = new WeakMap<AnimateFrames, Promise<AnimateFrames | undefined>>();
const whole = (f: AnimateFrames) => { if (!f.more) return Promise.resolve<AnimateFrames | undefined>(f); let p = asked.get(f); if (!p) asked.set(f, p = f.more()); return p; };
const short = (model: string) => model.split("::")[1]?.split("/").pop()?.replace(":free", "") ?? model;

export function troubleOf(status: number, data: { error?: string; code?: string; debugUpstream?: { reason?: string } }): Trouble {
  const said = `${data.error ?? ""} ${data.debugUpstream?.reason ?? ""}`;
  if (data.code === "configuration" || /HTTP 40[13]\b/.test(said)) return "key";
  if (/per[- ]day|daily/i.test(said)) return "daily";
  if (data.code === "rate_limit" || /HTTP 503|high demand|overloaded/i.test(said)) return "busy";
  return data.code === "stopped" ? "slow" : "other";
}

export function createAnimateJob(ports: AnimatePorts) {
  const now = ports.now ?? Date.now, limits = { total: TOTAL_MS, ...(ports.limits ?? { start: START_WITHIN_MS, silent: SILENT_MS }) }, resting = ports.resting ?? createResting(undefined, now), listeners = new Set<() => void>();
  let state: AnimateState = { busy: false, kind: "make", step: "draw", label: "", startedAt: 0, seconds: 0, drawings: [], notice: "", error: "", writing: [], details: [] };
  let running: AbortController | null = null, runs = 0;
  const set = (next: Partial<AnimateState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
  let loaded = false, chosen = false, times: WriteTime[] = [];
  const gone = new Set<string>();
  const notSaved = () => set({ notice: "This browser cannot store drawings right now, so they are kept only until you close this tab." });
  /** Shows and stores new or changed drawings, newest first. Deleted ones do not come back. */
  const keep = (fresh: AnimateDrawing[]) => {
    const known = new Map(state.drawings.map((d) => [d.id, d])), list = fresh.filter((d) => !gone.has(d.id)).map((d) => ({ ...d, createdAt: known.get(d.id)?.createdAt ?? now() }));
    const ids = new Set(list.map((d) => d.id));
    set({ drawings: [...list, ...state.drawings.filter((d) => !ids.has(d.id))].slice(0, MAX_KEPT) });
    for (const d of list) { const before = known.get(d.id); if (!before || before.code !== d.code || before.said !== d.said) ports.save?.(d, MAX_KEPT).catch(notSaved); }
  };
  function load() {
    if (loaded) return; loaded = true;
    try { times = ports.loadTimes?.() ?? []; } catch { /* no estimates of our own yet */ }
    ports.load?.().then((saved) => {
      const ids = new Set(state.drawings.map((d) => d.id)), old = saved.filter((d) => !ids.has(d.id) && !gone.has(d.id));
      if (old.length) set({ drawings: [...state.drawings, ...old].slice(0, MAX_KEPT) });
    }).catch(() => { /* nothing usable was saved */ });
  }

  async function run(kind: "make" | "change", work: (tools: { models: string[]; signal: AbortSignal; ask: Ask; trouble: () => Trouble; timeLeft: () => number; tell: typeof set; leave: () => void; found: { better?: AnimateDrawing; note: string } }) => Promise<void>, /** Somebody waits for one drawing. */ waiting = false): Promise<Behind | undefined> {
    if (running) return;
    const controller = running = new AbortController(), signal = controller.signal, startedAt = now();
    // After `leave` the job is over for the user: the rest goes on without a word, and the next job can begin.
    let quiet = false, left: (b: Behind) => void; const early = new Promise<Behind>((done) => { left = done; }), found: { better?: AnimateDrawing; note: string } = { note: "" };
    const tell: typeof set = (next) => { if (!quiet) set(next); };
    const leave = () => { if (quiet || signal.aborted) return; tell({ busy: false, label: "", writing: [], notice: /using a backup\.$/.test(state.notice) ? "" : state.notice, seconds: Math.round((now() - startedAt) / 1000) }); quiet = true; running = null; left({ stop: () => controller.abort(), done: all.then(() => found) }); };
    let trouble: Trouble = "other", late = false; const ends = waiting ? startedAt + limits.total : Infinity, alarm = waiting ? setTimeout(() => { late = true; controller.abort(); }, limits.total) : undefined; const racing = new Map<string, Racer[]>(), lastFailed = new Map<string, { model: string; trouble: Trouble }>();
    const ask: Ask = async (path, model, body, pick, job) => {
      // Several drawings can be written at once, so each one remembers its own trouble.
      const what = job.name, writer = path !== "/review", failed = lastFailed.get(what); lastFailed.delete(what);
      if (failed && failed.model !== model) tell({ notice: `The main AI ${failed.trouble === "daily" ? "has used up today's free limit" : failed.trouble === "busy" ? "is busy" : "did not answer"}, using a backup.` });
      const others = racing.get(what) ?? [], stop = new AbortController(), askedAt = now(), effort = effortFor(model, !!job.hurry);
      const me: Racer = { model, stop, askedAt, heardAt: askedAt, counted: false, progress: { name: what, effort, stage: "waiting", lines: 0, reply: "", startedAt: others[0]?.askedAt ?? askedAt }, result: Promise.resolve(null as never) };
      const racers = [...others, me]; racing.set(what, racers); let shownAt = 0;
      const show = () => {
        // The one that has come furthest is shown.
        const front = [...racers].sort((a, b) => b.progress.lines - a.progress.lines || STAGE.indexOf(b.progress.stage) - STAGE.indexOf(a.progress.stage))[0];
        shownAt = now(); tell({ writing: [...state.writing.filter((w) => w.name !== what), ...(front ? [{ ...front.progress }] : [])].sort((a, b) => a.name.localeCompare(b.name)) });
      };
      me.show = show; const p = me.progress;
      const onEvent = (e: AnimateEvent) => {
        if (stop.signal.aborted) return;
        const before = p.stage; me.heardAt = now();
        if (e.type === "sent") me.askedAt = me.heardAt; // waiting for a free per-minute slot is not the model's fault
        if (e.type === "thinking" && before === "waiting") p.stage = "thinking";
        if (e.type === "text") { p.reply += e.text; p.stage = "writing"; p.writingSince ??= me.heardAt; p.lines = p.reply.split("\n").length; }
        const latest = racing.get(what)?.at(-1);
        if (p.stage !== before || now() - shownAt > 300) (latest?.show ?? show)();
      };
      me.result = ports.post(path, { ...body, ...(writer ? { model, effort } : { reviewer: model }), maxCalls: 1 }, AbortSignal.any([signal, stop.signal]), writer ? onEvent : undefined)
        .then((r) => ({ racer: me, status: r.status, data: r.data ?? {} }), () => ({ racer: me, status: 0, data: { apiCalls: 0 } }));
      const note = (r: Racer, result: string, data: any = {}) => {
        const { queueMs, startMs, thinkMs, writeMs, thoughtTokens } = { ...data, ...data.diagnostics };
        tell({ details: [...state.details, { what, model: short(r.model), result, totalMs: now() - r.askedAt, queueMs, startMs, thinkMs, writeMs, thoughtTokens, ...(r.progress.lines ? { lines: r.progress.lines } : {}) }].slice(-40) });
      };
      const leave = (r: Racer) => { racers.splice(racers.indexOf(r), 1); };
      const finish = (winner?: Racer) => { for (const r of racers) if (r !== winner) r.stop.abort(); racing.delete(what); if (writer) tell({ writing: state.writing.filter((w) => w.name !== what) }); };
      if (writer) show();
      while (true) {
        let timer: ReturnType<typeof setInterval> | undefined;
        const quiet = new Promise<null>((done) => {
          if (!writer || job.last || !racers.includes(me)) return;
          timer = setInterval(() => { if (now() - me.heardAt > (p.stage === "waiting" ? (racers.length > 1 ? limits.silent : limits.start) : limits.silent)) done(null); }, limits.start / 20);
        });
        const first = await Promise.race([...racers.map((r) => r.result), quiet]); clearInterval(timer);
        if (signal.aborted) { finish(); return { ok: false, error: "", calls: 0, stop: true }; }
        if (!first) { // Silent: ask the next model too, and go on listening to this one.
          me.counted = true; resting.rest(model); trouble = "busy"; lastFailed.set(what, { model, trouble });
          note(me, "no answer yet, a backup was asked as well"); return { ok: false, error: "no answer yet", calls: 1, busy: true };
        }
        const { racer: r, status, data } = first, calls = r.counted ? 0 : typeof data.apiCalls === "number" ? data.apiCalls : 1; r.counted = true;
        if (status === 200) {
          note(r, "ok", data);
          if (writer && job.timed && r.progress.lines) { times = [{ effort: r.progress.effort, seconds: Math.round((now() - r.askedAt) / 1000), lines: r.progress.lines }, ...times].slice(0, 20); try { ports.saveTimes?.(times); } catch { /* estimates only */ } }
          finish(r); return { ok: true, value: pick(data), calls, by: r.model };
        }
        leave(r); const why: Trouble = status ? troubleOf(status, data) : "offline";
        note(r, why === "busy" ? "busy" : why === "daily" ? "daily limit" : why === "offline" ? "no connection" : data.error || "failed", data);
        if (writer && (why === "busy" || why === "daily")) resting.rest(r.model, why === "daily");
        // "Busy" is the more useful thing to say when some models are busy and others used up: trying again soon can help.
        if (!(trouble === "busy" && why === "daily")) trouble = why;
        // An older, silent one failed, or there is no other model to ask: go on with those that still run.
        if (racers.length && (r !== me || job.last)) { show(); continue; }
        lastFailed.set(what, { model: r.model, trouble: why });
        if (!racers.length) finish();
        return { ok: false, error: data.error ?? ERRORS[why], calls, stop: why === "daily" || why === "key", busy: why === "busy", slow: why === "slow" };
      }
    };
    tell({ busy: true, kind, step: "draw", label: "Planning…", startedAt, seconds: 0, notice: "", error: "", writing: [], details: [], deleted: undefined, change: undefined, once: undefined, ...(kind === "make" ? { best: undefined, picked: undefined, run: undefined } : {}) });
    const all = (async () => { try {
      const models = (await ports.models()).filter(isFreeModel);
      if (!FREE_WRITERS.some((m) => models.includes(m))) { tell({ error: ERRORS.key }); return; }
      if (!signal.aborted) await work({ models, signal, ask, trouble: () => trouble, timeLeft: () => ends - now(), tell, leave, found });
      if (/using a backup\.$/.test(state.notice)) tell({ notice: "" });
    } catch { tell({ error: signal.aborted ? "" : ERRORS.offline }); }
    finally {
      for (const r of [...racing.values()].flat()) r.stop.abort();
      clearTimeout(alarm);
      // Out of time: what is already there stays, without a word about it.
      if (late) tell({ notice: "", error: (kind === "make" ? state.run && state.drawings.some((d) => d.run === state.run) : state.change?.drawing) ? "" : ERRORS.slow, ...(kind === "change" && !state.change?.drawing ? { change: undefined } : {}) });
      else if (signal.aborted) tell({ error: "", notice: state.drawings.length ? "Stopped. Finished drawings are kept." : "Stopped." });
      if (!quiet) running = null; tell({ busy: false, label: "", writing: [], seconds: Math.round((now() - startedAt) / 1000) });
    } })();
    return Promise.race([all.then(() => undefined), early]);
  }
  /** A failed or cancelled loop must not leave the interface waiting for a step that never answers. */
  const until = <T,>(signal: AbortSignal, work: Promise<T>) => Promise.race([work, new Promise<null>((stop) => signal.addEventListener("abort", () => stop(null), { once: true }))]);
  const options = (models: string[], signal: AbortSignal) => {
    const free = FREE_WRITERS.filter((m) => models.includes(m));
    return {
      writers: free, order: resting.order, reviewers: FREE_REVIEWERS.filter((m) => models.includes(m)),
      // Somebody is waiting: a busy model is left at once. Only the last one is asked again after a pause.
      busyWaits: [], lastBusyWaits: [15000], signal, wait: ports.wait, random: ports.random,
    };
  };
  const code = (d: any) => ({ code: d.code as string, changes: d.changes as string[] | undefined });
  const { render } = ports;

  return {
    get: () => { load(); return state; },
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    pick: (id: string) => { chosen = true; set({ picked: id }); },
    cancel: () => running?.abort(),
    /** Only the new version is dropped from view; it stays in the list of drawings. */
    closeChange: () => set({ change: undefined }),

    /** Removes a drawing from this browser; `restore` brings the last one back. Graphics on the timeline stay. */
    remove: (id: string) => {
      const d = state.drawings.find((x) => x.id === id); if (!d) return;
      gone.add(id); set({ drawings: state.drawings.filter((x) => x.id !== id), deleted: d, ...(state.picked === id ? { picked: undefined } : {}), ...(state.best === id ? { best: undefined } : {}) });
      ports.remove?.(id).catch(() => { /* it stays hidden in this tab */ });
    },
    restore: () => {
      const d = state.deleted; if (!d) return;
      gone.delete(d.id); set({ deleted: undefined, drawings: [...state.drawings, d].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, MAX_KEPT) });
      ports.save?.(d, MAX_KEPT).catch(notSaved);
    },
    /** What to tell somebody who is about to press the button, and somebody who waits. */
    usual: () => `${times.some((t) => t.effort === "medium") ? "usually" : "about"} ${sayUsual(usual("medium", times).seconds)}, longer when the free AI is busy`,
    left: (p: WriteProgress, at: number) => sayLeft(secondsLeft(p, times, at), p.stage),

    make: (prompt: string, mode: AnimateMode, seconds: number, background: AnimateBackground = "scene", dimension?: "3d", /** Plays once, over so many seconds, instead of repeating. */ once?: number, { behind = false, library }: { /** Ends at the first picture; check and repair go on behind it (only Fast). */ behind?: boolean; /** Ready-made models that could matter. */ library?: string[] } = {}) => run("make", async ({ models, signal, ask, trouble, timeLeft, tell, leave, found }) => {
      const kind = { ...(dimension ? { dimension } : {}), ...(once ? { once } : {}) }, missing = dimension && await until(signal, ports.no3d?.() ?? Promise.resolve(""));
      if (missing) { tell({ error: missing }); return; }
      if (signal.aborted) return;
      const id = `${now()}-${++runs}`, takes = mode === "best" ? 3 : 1, setup = options(models, signal);
      const as = (name = "", last = false) => ({ name: name.replace("first", "Drawing").replace("fix", "Fix"), last, hurry: mode === "fast" });
      chosen = false; tell({ mode, run: id, once });
      // A drawing that paints a backdrop although none was asked for gets one repair; after that it is kept as it is.
      const sentBack = new Set<string>(), stillFilled = new Set<string>();
      const renderFor = async (source: string, name: string) => {
        const shown = await render(source, behind);
        if (background !== "none" || "error" in shown || !shown.frames.filled) return shown;
        if (sentBack.has(name)) { stillFilled.add(name); return shown; }
        sentBack.add(name);
        return { error: "The canvas must stay transparent around the subject, but the code paints a background over all of it. Remove everything that is not the subject." };
      };
      const show = (r: LoopResult<AnimateFrames>) => {
        if (signal.aborted) return;
        // In Fast the user did not ask for versions: a repair appears only once it has won the comparison.
        const done = [...r.firsts, ...r.rounds.flatMap((f) => (f.drawing && (mode === "best" || f.result === "accepted") ? [f.drawing] : []))].filter((d) => d.frames);
        const toView = (d: Drawing<AnimateFrames>): AnimateDrawing => ({ id: `${id}-${d.name}`, name: d.name.replace("first", "Drawing").replace("fix", "Fix"), prompt, code: d.code, thumb: d.frames!.thumb, seconds, said: d.blind?.subject, run: id });
        const best = r.final && `${id}-${r.final.name}`;
        // The AI's favourite is only a suggestion; what is selected is up to the user.
        keep(done.map(toView));
        if (behind && r.final && r.rounds.some((f) => f.result === "accepted")) found.better = toView(r.final);
        tell({ best: r.ranking.length > 1 && best && !gone.has(best) ? best : undefined, picked: chosen ? state.picked : mode === "fast" && r.final ? best : done[0] && `${id}-${done[0].name}` });
        if (behind && done.length) { if (stillFilled.has(done[0].name)) tell({ notice: FILLED }); leave(); }
      };
      const result = await until(signal, runGraphicsLoop<AnimateFrames>({
        write: async ({ name, take, problems, runError, ...rest }, model, last) => {
          tell(take ? { step: "draw", label: takes > 1 ? "Drawing three versions…" : "Drawing…" } : { step: "fix", label: runError ? "Repairing the code…" : mode === "fast" ? (problems?.[0]?.part.startsWith("a part whose code") ? "Adding a missing part…" : problems?.[0]?.look ? "Making everything look right…" : "Putting a loose part in its place…") : "Fixing what looked wrong…" });
          return take ? ask("", model, { prompt, take, background, ...kind, ...(dimension && library ? { library } : {}) }, code, { ...as(name, last), timed: true }) : ask("/refine", model, { prompt, code: rest.code, good: rest.good, problems, runError, images: rest.frames && (await whole(rest.frames))?.look, ...kind }, code, as(name, last));
        },
        render: renderFor,
        blind: async (first, model) => { tell({ step: "look", label: "Looking at the drawing…" }); const f = await whole(first); return f ? ask("/review", model, { mode: "blind", prompt, background, ...kind, sets: [f.look] }, (d) => d.blind as Blind, as("AI check")) : NO_PICTURES; },
        rank: (list, model) => { tell({ step: "look", label: "Comparing the drawings…" }); return ask("/review", model, { mode: "rank", prompt, background, ...kind, sets: list.map((f) => f.look) }, (d) => ({ order: d.order as number[], why: d.why as string }), as("AI ranking")); },
        review: (f, { blind, tried }, model) => { tell({ step: "look", label: "Looking for problems…" }); return ask("/review", model, { mode: "review", prompt, background, ...kind, sets: [f.look], blind, tried }, (d) => ({ good: d.good as string[], problems: d.problems as Problem[] }), as("AI review")); },
        compare: async (one, two, model) => { tell({ step: "look", label: "Comparing old and new…" }); const a = await whole(one), b = a && await whole(two); return a && b ? ask("/review", model, { mode: "compare", prompt, background, ...kind, sets: [a.look, b.look] }, (d) => d.verdict as { better: 0 | 1 | null; clearly: boolean; why: string }, as("AI comparison")) : NO_PICTURES; },
      }, { ...setup, takes, parallel: true, persist: mode === "fast", timeLeft, maxRounds: mode === "best" ? undefined : 0, onUpdate: show }));
      if (!result || signal.aborted) return;
      show(result);
      const mended = mode === "fast" ? result.rounds[0] : undefined, look = mended?.problems[0]?.look;
      if (!result.final) tell({ error: result.firsts.length ? ERRORS.code : ERRORS[trouble()] });
      else if (mended?.missing) tell({ notice: mended.result === "accepted" ? "" : "One small part could not be drawn. If you miss something, ask for it." });
      else if (mended) tell({ notice: mended.result === "accepted" ? look ? "The check found something that did not look right, and it was repaired." : "The check found a part in the wrong place, and it was repaired."
        : `The check found ${look ? "something that may not look right" : "a part that may be in the wrong place"}. ${mended.result === "rejected" || mended.result === "broken" ? "A repair did not make it better" : "It could not be repaired just now"}, so the first drawing is kept.` });
      else if (result.stopped) tell({ notice: `Stopped early, your drawings are kept. ${ERRORS[trouble()]}` });
      else if (stillFilled.has(result.final.name)) tell({ notice: FILLED });
      else if (mode === "fast" && !result.final.blind) tell({ notice: "The AI could not check this drawing. Look at it yourself." });
    }, mode === "fast"),

    change: (layer: { id: string; code: string; prompt?: string; seconds: number }, text: string, /** Another style: real 3D or a flat drawing. */ dimension?: "2d" | "3d", /** A new length for a movement that plays once; 0: it shall repeat. */ once?: number, /** See `make`. */ behind = false) => run("change", async ({ models, signal, ask, trouble, timeLeft, tell, leave, found }) => {
      const prompt = layer.prompt?.trim() || "an animation", solid = dimension ? dimension === "3d" : isThreeCode(layer.code), restyled = solid !== isThreeCode(layer.code), kind = solid ? { dimension: "3d" as const } : {}, style = restyled && !solid ? { dimension: "2d" as const } : {}, length = once === undefined ? {} : { once }, old = await until(signal, ports.render(layer.code));
      tell({ once: (once ?? onceSeconds(layer.code)) || undefined });
      if (!old || signal.aborted) return;
      if ("error" in old) { tell({ error: old.unavailable ? old.error : "This graphic does not run, so it cannot be changed." }); return; }
      const missing = kind.dimension && !isThreeCode(layer.code) && await until(signal, ports.no3d?.() ?? Promise.resolve(""));
      if (missing) { tell({ error: missing }); return; }
      const setup = options(models, signal), job = { name: "New version", hurry: true };
      const change: AnimateChange = { layerId: layer.id, oldCode: layer.code, oldThumb: old.frames.thumb, text };
      tell({ change });
      let verdict = "";
      const result = await until(signal, runGraphicsLoop<AnimateFrames>({
        write: ({ runError, code: broken }, model, last) => {
          tell({ step: "fix", label: runError ? "Repairing the code…" : "Changing the drawing…" });
          return ask("/refine", model, runError ? { prompt: `${prompt}. ${text}`.slice(0, 1000), code: broken, runError, ...kind } : { prompt, code: layer.code, change: text, images: old.frames.look, ...kind, ...style, ...length }, code, { ...job, last });
        },
        render: (code) => render(code, behind),
        blind: async (first, model) => {
          tell({ step: "look", label: "Checking the change…" }); const f = await whole(first); if (!f) return NO_PICTURES;
          return ask("/review", model, { mode: "change", prompt, change: text, ...kind, ...(restyled ? { restyled } : {}), ...(f.once ? { once: f.once } : {}), sets: [old.frames.look, f.look] }, (d) => {
            if (!d.change.done || !d.change.kept) found.note = `${d.change.done ? "The change is visible, but something else changed too." : "The change is hard to see."} ${d.change.why}`;
            verdict = `${d.change.done ? (d.change.kept ? "The change is visible and the rest is the same." : "The change is visible, but something else changed too.") : "The change is hard to see."} ${d.change.why}`;
            return { subject: verdict, motion: "", unclear: "" };
          }, { ...job, name: "AI check" });
        },
        rank: async () => ({ ok: false, error: "", calls: 0 }), review: async () => ({ ok: false, error: "", calls: 0 }), compare: async () => ({ ok: false, error: "", calls: 0 }),
      }, { ...setup, takes: 1, maxRounds: 0, persist: true, timeLeft, fixLoose: false, onUpdate: (r) => {
        const made = r.firsts[0]; if (signal.aborted || !made?.frames || state.change?.drawing) return;
        const drawing: AnimateDrawing = { id: `${now()}-${++runs}`, name: "Changed", prompt: `${prompt}. ${text}`.slice(0, 1000), code: made.code, thumb: made.frames.thumb, seconds: layer.seconds };
        keep([drawing]); tell({ change: { ...change, drawing } }); if (behind) leave();
      } }));
      if (!result || signal.aborted) return;
      if (!result.final || !state.change?.drawing) tell({ change: undefined, error: result.firsts.length ? ERRORS.code : ERRORS[trouble()] });
      else tell({ change: { ...state.change, verdict: verdict || "The change could not be checked. Look at it yourself." } });
    }, true),
  };
}
/** `last`: there is no other writer after this one. `timed`: this call counts for the time estimates. `hurry`: see `effortFor`. */
type Racer = { model: string; stop: AbortController; askedAt: number; heardAt: number; counted: boolean; progress: WriteProgress; show?: () => void; result: Promise<{ racer: Racer; status: number; data: any }> };
const STAGE = ["waiting", "thinking", "writing"];
type Asked = { name: string; hurry?: boolean; last?: boolean; timed?: boolean };
type Ask = <T>(path: string, model: string, body: object, pick: (data: any) => T, job: Asked) => Promise<Reply<T>>;
export type AnimateJob = ReturnType<typeof createAnimateJob>;

/**
 * The work behind the one prompt box: plan, then one step after the other. It lives outside React, so it goes
 * on when the view changes. What a step does is passed in (AI Animate, AI Director, the page itself), so the
 * rules here can be tested with fake replies.
 */
import { ERRORS, troubleOf } from "./animateJob";
import { askWithBackup, busyReason, MAX_BACKUPS, TRYING } from "./busyRetry";
import type { Resting } from "./resting";
import { COVERED } from "./placeBeside";
import { PLAN_TIMEOUT_MS, WHICH, forLayer, isQuestion, readPlan, readable, stepWords, type AssistantLayer, type AssistantStep, type PlanHistory, type PlanRequest } from "./assistantPlan";

export type StepState = "waiting" | "working" | "done" | "failed" | "stopped";
export type WorkStep = { step: AssistantStep; state: StepState; error?: string; /** Something worth knowing about a finished step. */ note?: string; /** Layers it made or changed. */ layers: string[];
  /** `error` is a question of the AI: the user answers it in the box. */ asks?: boolean;
  /** Its number in the undo history, only in this tab. */ change?: number; undone?: boolean };
export type AssistantEntry = { id: number; said: string; steps: WorkStep[]; say?: string; question?: { text: string; options: { id: string; name: string }[] } };
export type AssistantState = { entries: AssistantEntry[]; busy: boolean; label: string; startedAt: number; error: string };
/** A step ends with the layers it touched, or throws an Error whose message is shown (see `plainError`). */
export type StepResult = { layers: string[]; note?: string; change?: number };
export type AssistantPorts = {
  plan(request: PlanRequest, signal: AbortSignal): Promise<{ status: number; data: any }>;
  layers(): AssistantLayer[];
  time(): { playhead: number; total: number };
  /** `said`: the user's whole request, as background for the step. `onBusy`: the AI is busy and is asked again. */
  run(step: AssistantStep, signal: AbortSignal, said: string, onBusy: () => void): Promise<StepResult>;
  now?: () => number; /** Remembers a busy planner. */ resting?: Resting;
  /** The short wait before a busy AI is asked again. */ pauseMs?: number;
};
export const BAD_PLAN = "I did not understand that well enough. Try it in other words, or ask for one thing at a time.";
const GONE = "This layer is no longer in the video.", NOTHING = "There is no drawing to change yet. Describe a new one first.";

const UNSURE = "I am not sure what you mean here. Say it again with a little more detail: which thing, and what should happen to it.";
/** What the AI Director said instead of editing. It is often a label like "Clarification request", so it is never shown as it is. */
const askedBack = (message: string) => /^No edits applied\. ([\s\S]+)$/.exec(message)?.[1];
/** Errors in simple words, without model names or technical details. */
export function plainError(message: string): string {
  if (Object.values(ERRORS).includes(message) || message === GONE || message === COVERED || message === NOTHING || /^(3D drawings cannot|The 3D part)/.test(message)) return message;
  if (/scene changed/i.test(message)) return "You changed the video while the AI was working, so this step was not used. Try again.";
  if (/daily|per[- ]day/i.test(message)) return ERRORS.daily;
  if (/429|rate limit|quota|busy|overloaded|high demand|HTTP 503/i.test(message)) return ERRORS.busy;
  if (/not configured|HTTP 40[13]\b|needs an AI model|reach Ollama/i.test(message)) return ERRORS.key;
  if (/3-minute limit|timed out|too long|cancelled/i.test(message)) return ERRORS.slow;
  if (/failed to fetch|network/i.test(message)) return ERRORS.offline;
  // The AI Director asks back or explains instead of editing.
  const back = askedBack(message);
  if (back !== undefined) return readable(back) || UNSURE;
  if (/^(Finish placing|A drawing is already|Another AI edit|The drawing was stopped)/.test(message)) return message;
  if (/^No edits applied/.test(message)) return "Nothing had to be changed. If you meant something else, say it in other words.";
  return "This step did not work, and nothing was changed by it. Try again or say it in other words.";
}

export const MAX_SAVED = 20;
/** The list as it is kept in the browser: the latest requests, with nothing in it still running. */
export const entriesToSave = (entries: AssistantEntry[]): AssistantEntry[] => entries.slice(-MAX_SAVED).map((e) => ({
  ...e, steps: e.steps.map(({ change: _change, ...s }) => (s.state === "working" || (s.state === "waiting" && !e.question) ? { ...s, state: "stopped" as const } : s)),
}));
const STATES: StepState[] = ["waiting", "working", "done", "failed", "stopped"], KINDS = ["draw", "change", "edit", "adjust"];
/** Only entries this version can show. */
export const readEntries = (saved: unknown): AssistantEntry[] => entriesToSave((Array.isArray(saved) ? saved : []).filter((e) => e && typeof e.said === "string" && Array.isArray(e.steps) && e.steps.length > 0
  && (!e.question || (typeof e.question.text === "string" && Array.isArray(e.question.options)))
  && e.steps.every((s: any) => STATES.includes(s?.state) && KINDS.includes(s.step?.kind) && typeof s.step.what === "string" && Array.isArray(s.layers))));

export function createAssistant(ports: AssistantPorts) {
  const now = ports.now ?? Date.now, listeners = new Set<() => void>();
  let state: AssistantState = { entries: [], busy: false, label: "", startedAt: 0, error: "" }, running: AbortController | null = null, count = 0;
  const set = (next: Partial<AssistantState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
  const entry = (id: number) => state.entries.find((e) => e.id === id)!;
  const edit = (id: number, change: (e: AssistantEntry) => AssistantEntry) => set({ entries: state.entries.map((e) => (e.id === id ? change(e) : e)) });
  const editStep = (id: number, i: number, change: Partial<WorkStep>) => edit(id, (e) => ({ ...e, steps: e.steps.map((s, k) => (k === i ? { ...s, ...change } : s)) }));

  /** Which layer a step is about: known, found, to be asked, or gone. */
  function target(step: AssistantStep): { step: AssistantStep } | { ask: AssistantEntry["question"] } | { error: string } {
    if (step.kind === "draw") return { step };
    const layers = ports.layers();
    if (step.layerId) { const layer = layers.find((l) => l.id === step.layerId); return layer ? { step: forLayer(step, layer) } : { error: GONE }; }
    const maybe = step.ask ? layers.filter((l) => step.ask!.ids.includes(l.id)) : step.kind === "edit" ? [] : layers.filter((l) => l.kind === "drawing");
    if (maybe.length === 1) return { step: forLayer(step, maybe[0]) };
    if (maybe.length > 1) return { ask: { text: step.ask?.text ?? WHICH, options: maybe.slice(0, 6).map(({ id, name }) => ({ id, name })) } };
    return step.ask ? { error: GONE } : step.kind === "edit" ? { step } : { error: NOTHING };
  }

  /** Goes on with the first step that is not done. Finished steps are never touched again. */
  async function work(id: number, controller: AbortController) {
    const { signal } = controller;
    while (!signal.aborted) {
      const { steps } = entry(id), i = steps.findIndex((s) => s.state !== "done");
      if (i < 0) return;
      const found = target(steps[i].step);
      if ("ask" in found) { editStep(id, i, { state: "waiting", error: undefined }); edit(id, (e) => ({ ...e, question: found.ask })); return; }
      if ("error" in found) { editStep(id, i, { state: "failed", error: found.error }); return; }
      editStep(id, i, { state: "working", error: undefined, asks: undefined, step: found.step });
      set({ label: `${stepWords(found.step, false)}${steps.length > 1 ? `, step ${i + 1} of ${steps.length}` : ""}`, startedAt: now() });
      try {
        const { layers, note, change } = await ports.run(found.step, signal, entry(id).said, () => { if (!signal.aborted) set({ label: TRYING }); });
        editStep(id, i, { state: "done", layers, note, change, undone: false });
      } catch (e) {
        if (signal.aborted) return;
        const message = e instanceof Error ? e.message : String(e), error = plainError(message);
        editStep(id, i, { state: "failed", error, asks: askedBack(message) !== undefined && isQuestion(error) }); return;
      }
    }
  }
  async function busy(label: string, task: (c: AbortController) => Promise<void>) {
    if (running) return;
    const controller = running = new AbortController();
    set({ busy: true, label, startedAt: now(), error: "" });
    try { await task(controller); }
    finally {
      running = null;
      // Cancelled: the step that would go on is stopped, everything before it stays.
      const next = (e: AssistantEntry) => (controller.signal.aborted && !e.question && e.steps.some((s) => s.state === "done") ? e.steps.findIndex((s) => s.state !== "done") : -1);
      set({ busy: false, label: "", entries: state.entries.map((e) => ({ ...e, steps: e.steps.map((s, i) => (s.state === "working" || (s.state === "waiting" && i === next(e)) ? { ...s, state: "stopped" as const } : s)) })) });
    }
  }

  return {
    ports,
    get: () => state,
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    cancel: () => running?.abort(),
    /** After Undo or Redo: which changes are taken back right now. Steps from before a reload keep their mark. */
    markUndone: (undone: ReadonlySet<number>) => {
      const wrong = (s: WorkStep) => s.change !== undefined && !!s.undone !== undone.has(s.change);
      if (state.entries.some((e) => e.steps.some(wrong))) set({ entries: state.entries.map((e) => ({ ...e, steps: e.steps.map((s) => (wrong(s) ? { ...s, undone: !s.undone } : s)) })) });
    },
    /** Requests kept from an earlier visit go before those made since. */
    restore: (saved: AssistantEntry[]) => { if (saved.length) set({ entries: [...saved.map((e) => ({ ...e, id: ++count })), ...state.entries].slice(-30) }); },
    /** Something the quiet check found out after the step was done. */
    addNote: (layerId: string, change: number, note: string) => {
      const of = (s: WorkStep) => s.state === "done" && s.change === change && s.layers.includes(layerId);
      if (note && state.entries.some((e) => e.steps.some(of))) set({ entries: state.entries.map((e) => ({ ...e, steps: e.steps.map((s) => (of(s) ? { ...s, note: [s.note, note].filter(Boolean).join(" ") } : s)) })) });
    },
    clearError: () => { if (state.error) set({ error: "" }); },

    /** `onPlanned`: the request became a plan, so the box can be emptied. Until then the user's words stay in it. */
    async send(text: string, onPlanned?: () => void): Promise<void> {
      const said = text.trim();
      if (!said || running) return;
      await busy("Reading your request", async (controller) => {
        const layers = ports.layers(), refs = new Map(layers.map((l) => [l.id, l.ref]));
        const history = state.entries.slice(-6).map((e): PlanHistory => {
          const there = (s: WorkStep) => s.state === "done" && !s.undone, notDone = e.steps.filter((s) => !there(s)).map((s) => s.step.what), asked = e.steps.find((s) => s.asks)?.error;
          return { said: e.said, layers: [...new Set(e.steps.filter(there).flatMap((s) => s.layers))].flatMap((id) => refs.get(id) ?? []), ...(notDone.length ? { notDone } : {}), ...(asked ? { asked } : {}) };
        });
        let reply: { status: number; data: any };
        const stopped = new Promise<null>((done) => controller.signal.addEventListener("abort", () => done(null), { once: true }));
        try {
          const began = now(), request = { said, layers: layers.map(({ id: _id, ...l }) => l), history, ...ports.time() };
          // A busy planner is asked once more, then free backups; all of it shares the time of one request.
          const ask = async (backup: number) => {
            const answer = await ports.plan({ ...request, ...(backup ? { backup } : {}), timeoutMs: Math.max(1, PLAN_TIMEOUT_MS - (now() - began)) }, controller.signal);
            const said = `${answer.data?.error ?? ""} ${answer.data?.debugUpstream?.reason ?? ""}`;
            if (answer.status !== 200 && (backup || busyReason(said, answer.data?.code))) throw answer;
            return answer;
          };
          const why = (answer: any) => (answer?.data ? busyReason(`${answer.data.error ?? ""} ${answer.data.debugUpstream?.reason ?? ""}`, answer.data.code) : null);
          const planned = askWithBackup([0, ...Array.from({ length: MAX_BACKUPS }, (_, i) => i + 1)], ask, why, { signal: controller.signal, onBusy: () => set({ label: TRYING }), pauseMs: ports.pauseMs, ...(ports.resting ? { memory: { rests: () => ports.resting!.rests("planner"), rest: (daily: boolean) => ports.resting!.rest("planner", daily) } } : {}) })
            .catch((failed) => { if (failed?.data) return failed as typeof reply; throw failed; });
          const first = await Promise.race([planned, stopped]);
          if (!first || controller.signal.aborted) return;
          reply = first;
        } catch { if (!controller.signal.aborted) set({ error: ERRORS.offline }); return; }
        const plan = reply.status === 200 ? readPlan(reply.data?.plan, layers) : null;
        if (!plan) { set({ error: reply.status === 200 || reply.data?.code === "invalid_response" ? BAD_PLAN : ERRORS[troubleOf(reply.status, reply.data ?? {})] }); return; }
        if (!plan.steps.length) { set({ error: plan.say! }); return; }
        onPlanned?.();
        const id = ++count;
        // A question nobody answered is over when something new is asked.
        set({ entries: [...state.entries.map((e) => (e.question ? { ...e, question: undefined, steps: e.steps.map((s) => (s.state === "waiting" ? { ...s, state: "stopped" as const } : s)) } : e)), { id, said, steps: plan.steps.map((step) => ({ step, state: "waiting" as const, layers: [] })) }].slice(-30) });
        await work(id, controller);
      });
    },
    /** The button under a question. */
    answer: (id: number, layerId: string) => busy("", async (c) => {
      const i = entry(id).steps.findIndex((s) => s.state !== "done"), { step } = entry(id).steps[i];
      edit(id, (e) => ({ ...e, question: undefined })); editStep(id, i, { step: { ...step, layerId, ask: undefined } as AssistantStep });
      await work(id, c);
    }),
    /** Goes on where it failed or was stopped. */
    retry: (id: number) => busy("", (c) => work(id, c)),
  };
}
export type Assistant = ReturnType<typeof createAssistant>;

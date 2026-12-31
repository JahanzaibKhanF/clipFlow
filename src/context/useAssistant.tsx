"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAppDetailsContext, useEngineControls } from "./useAppContext";
import { useAuth } from "./useAuthContext";
import { useDirector } from "./useDirector";
import { useGraphicLayers } from "../hooks/useGraphicLayers";
import type { AppContextType } from "../types/types";
import { animateJob } from "../utils/ai/animateBrowser";
import { createAssistant, entriesToSave, readEntries, type Assistant, type StepResult } from "../utils/ai/assistantJob";
import { MAX_PLAN_LAYERS, instructionFor, type AssistantLayer, type AssistantStep, type LayerKind } from "../utils/ai/assistantPlan";
import { loadRequests, saveRequests } from "../utils/projectLocalStore";
import { behindTitlesZ } from "../utils/zStack";

/** Time for the page to show a step. Longer than the history's debounce, so that every step is an undo step of its own. */
const OWN_UNDO_STEP_MS = 700;
const short = (s: string) => { const line = s.replace(/\s+/g, " ").trim(); return line.length > 40 ? `${line.slice(0, 39)}…` : line; };

/** The layers of the project with names a user recognises. */
function layersOf(app: AppContextType): AssistantLayer[] {
  const rows = (kind: LayerKind, list: { id: string }[], selected: string | null, name: (l: any, n: number) => string, from = "startTime", to = "endTime"): AssistantLayer[] =>
    list.map((l, i) => ({ ref: `${kind}${i + 1}`, id: l.id, kind, name: short(name(l, i + 1)), start: (l as any)[from] ?? 0, end: (l as any)[to] ?? 0, ...(l.id === selected ? { selected: true } : {}) }));
  const clips = new Set(app.clipsDetails.map((c) => c.id));
  return [
    // What was asked first names a drawing best; later changes are added behind it.
    ...rows("drawing", app.generatedCanvasesDetails, app.selectedGeneratedCanvasId, (g, n) => g.prompt?.split(". ")[0] || `Drawing ${n}`),
    ...rows("text", app.textsDetails, app.selectedTextId, (t, n) => t.text || `Text ${n}`),
    ...rows("video", app.clipsDetails, app.selectedClipId, (c, n) => c.sourceFileName || `Video ${n}`, "startPosition", "endPosition"),
    ...rows("image", app.imagesDetails, app.selectedImageID, (i, n) => i.sourceFileName || `Picture ${n}`),
    // The sound of a clip belongs to the clip.
    ...rows("audio", app.audioDetails.filter((a) => !clips.has(a.clipId)), null, (_, n) => `Sound ${n}`),
    ...rows("shape", app.shapesDetails, app.selectedShapeId, (_, n) => `Shape ${n}`),
    ...rows("brush", app.brushesDetails, app.selectedBrushId, (_, n) => `Brush line ${n}`),
    ...rows("blur", app.blursDetails, app.selectedBlurId, (_, n) => `Blur ${n}`),
  ].slice(0, MAX_PLAN_LAYERS);
}

/** The one prompt box of the Simple view. It lives above the views, so its work goes on when the view changes. */
function useAssistantJob(initialPrompt?: string) {
  const app = useAppDetailsContext(), appRef = useRef(app); appRef.current = app;
  const engine = useEngineControls(), engineRef = useRef(engine); engineRef.current = engine;
  const director = useDirector(), layers = useGraphicLayers(), [text, setText] = useState("");

  const run = async (step: AssistantStep, signal: AbortSignal, said: string): Promise<StepResult> => {
    if (appRef.current.activeTemplate) throw new Error("Finish placing your template's media first. Press Advanced to do that.");
    const settled = async (result: StepResult) => { await new Promise((done) => setTimeout(done, OWN_UNDO_STEP_MS)); return result; };
    if (step.kind === "edit") {
      const layer = layersOf(appRef.current).find((l) => l.id === step.layerId);
      return settled(await director.edit(instructionFor(step, layer), layer ? [layer.id] : [], signal, { fullRequest: said, sentence: step.text }));
    }
    const show = (at: number) => { engineRef.current.seekTo(at); engineRef.current.play(); };
    if (step.kind === "adjust") {
      const id = step.layerId!, change = appRef.current.upcomingChange();
      if (step.doing === "remove") layers.remove(id); else layers.adjust(id, step);
      return settled({ layers: [id], change });
    }
    if (animateJob.get().busy) throw new Error("A drawing is already being made. Wait until it is ready, then press Try again.");
    signal.addEventListener("abort", animateJob.cancel, { once: true });
    try {
      if (step.kind === "draw") {
        const shown = () => { const { drawings, picked, run } = animateJob.get(); return drawings.find((d) => d.run === run && d.id === picked); };
        let added: { id: string; startTime: number; code: string; change: number } | undefined;
        // The first drawing is shown at once; the check and a small repair go on behind it.
        const add = () => {
          const drawing = shown(); if (added || signal.aborted || !drawing) return;
          const a = appRef.current, others = [a.clipsDetails, a.imagesDetails, a.blursDetails, a.shapesDetails, a.brushesDetails, a.generatedCanvasesDetails].flat(), change = a.upcomingChange();
          added = { ...layers.add(drawing, step.start, behindTitlesZ(a.textsDetails.map((t) => t.zIndex ?? 0), others.map((l) => l.zIndex ?? 0))), code: drawing.code, change };
          show(added.startTime);
        };
        const stop = animateJob.subscribe(() => { if (animateJob.get().busy && animateJob.get().run) add(); });
        try { await animateJob.make(step.prompt, "fast", step.seconds, step.background); } finally { stop(); }
        const { error, notice } = animateJob.get(), final = shown(); add();
        if (!added) throw new Error(error || "The drawing was stopped.");
        // Stopped during the repair: the drawing is there, so the step is done.
        if (!signal.aborted && final && final.code !== added.code) appRef.current.mendDrawing(added.id, added.code, final.code);
        return await settled({ layers: [added.id], note: signal.aborted ? "" : notice, change: added.change });
      }
      const layer = appRef.current.generatedCanvasesDetails.find((g) => g.id === step.layerId)!;
      await animateJob.change({ id: layer.id, code: layer.code, prompt: layer.prompt, seconds: layer.endTime - layer.startTime }, step.text);
      const { change, error } = animateJob.get();
      if (signal.aborted || !change?.drawing) throw new Error(error || "The drawing was stopped.");
      animateJob.closeChange();
      if (!appRef.current.generatedCanvasesDetails.some((g) => g.id === layer.id)) throw new Error("The drawing was stopped. It is no longer in the video.");
      const number = appRef.current.upcomingChange(); layers.redraw(layer.id, change.drawing.code, change.drawing.prompt); show(layer.startTime);
      // The check says so when the change is hard to see or when something else changed too.
      return await settled({ layers: [layer.id], change: number, note: change.verdict?.startsWith("The change is visible and the rest is the same") ? "" : change.verdict });
    } finally { signal.removeEventListener("abort", animateJob.cancel); }
  };

  const made = useRef<Assistant | null>(null);
  const ports = {
    run,
    layers: () => layersOf(appRef.current),
    time: () => ({ playhead: appRef.current.currentTime, total: appRef.current.totalTime }),
    plan: async (request: object, signal: AbortSignal) => {
      const response = await fetch("/api/ai/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request), signal });
      return { status: response.status, data: await response.json().catch(() => ({})) };
    },
  };
  // The job outlives many renders; it always works with what the latest one shows.
  const assistant = (made.current ??= createAssistant(ports)); Object.assign(assistant.ports, ports);
  useEffect(() => () => assistant.cancel(), [assistant]);
  const state = useSyncExternalStore(assistant.subscribe, assistant.get, assistant.get);

  const { undoneChanges } = app;
  useEffect(() => { assistant.markUndone(undoneChanges); }, [assistant, undoneChanges, state.entries]);

  // The list belongs to a saved project and an account, and stays in this browser.
  const owner = useAuth().user?.id, project = app.resumedProjectId, place = owner && project ? `${owner} ${project}` : "", [loaded, setLoaded] = useState("");
  useEffect(() => {
    if (!owner || !project) return;
    let current = true;
    void loadRequests(owner, project).then((saved) => { if (current) { assistant.restore(readEntries(saved)); setLoaded(`${owner} ${project}`); } });
    return () => { current = false; };
  }, [assistant, owner, project]);
  useEffect(() => { if (owner && project && loaded === place && state.entries.length) void saveRequests(owner, project, entriesToSave(state.entries)); }, [owner, project, place, loaded, state.entries]);

  const send = () => { const said = text.trim(); return assistant.send(said, () => setText((now) => (now.trim() === said ? "" : now))); };
  // What was typed on the start page, sent once, as soon as the size of the video is known.
  const started = useRef(false), ready = app.containerDimenions.width > 0;
  useEffect(() => { if (initialPrompt && ready && !started.current) { started.current = true; void assistant.send(initialPrompt); } }, [initialPrompt, ready, assistant]);
  const { cancel, answer, retry } = assistant;
  return { ...state, text, setText, send, cancel, answer, retry };
}

const AssistantContext = createContext<ReturnType<typeof useAssistantJob> | null>(null);
export function AssistantProvider({ children, initialPrompt }: { children: React.ReactNode; initialPrompt?: string }) {
  return <AssistantContext.Provider value={useAssistantJob(initialPrompt)}>{children}</AssistantContext.Provider>;
}
export const useAssistant = () => {
  const assistant = useContext(AssistantContext);
  if (!assistant) throw new Error("useAssistant must be used within AssistantProvider");
  return assistant;
};

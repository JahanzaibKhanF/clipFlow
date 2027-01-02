"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useAppDetailsContext, useEngineControls } from "./useAppContext";
import { applyPlan, executeEditorPlan, sameEditorDocument, sceneForModel, editorDocumentDifference, type EditorDocument, type EditorPlan } from "../utils/ai/editorPlan";
import { LocalDirector, recordDirectorMetric, type LocalProgress } from "../utils/ai/localDirector";
import { rememberEdit, assertRequestedOutcomes } from "../utils/ai/conversation";
import { simpleSatisfied, assertSimpleResult } from "../utils/ai/simpleCommands";
import { dispatchCommand } from "../utils/ai/commandDispatch";
import { raiseNewLayers } from "../utils/ai/applyAiDocument";
import { applyWithTitles, closestNote, loadTitleFonts } from "../utils/ai/titleStyle";
import { placeBeside, type Beside } from "../utils/ai/placeBeside";
import { placeCalmly, type Look } from "../utils/ai/calmPlace";
import { backupModels } from "../utils/ai/busyRetry";
import { editModel } from "../utils/ai/assistantPlan";
import type { DirectorInput } from "../utils/ai/editorProtocol";

/** `fullRequest`: what the user wrote. `sentence`: this step in the planner's words, without the details added to it. */
export type DirectorStep = { fullRequest: string; sentence: string; /** The new part goes behind or in front of this layer. */ beside?: Beside; /** Nobody said where the new title goes: how busy the picture is, so that it gets a calm place. */ calm?: Promise<Look[]>; /** The AI is busy; it or a backup is asked again. */ onBusy?: () => void };
function useDirectorJob() {
  const app = useAppDetailsContext();
  // The work outlives many renders, so it always reads and changes the project as it is now.
  const appRef = useRef(app); appRef.current = app;
  const engine = useEngineControls();
  const engineRef = useRef(engine); engineRef.current = engine;
  const doc: EditorDocument = {
    clips: app.clipsDetails, texts: app.textsDetails, images: app.imagesDetails, blurs: app.blursDetails,
    shapes: app.shapesDetails, brushes: app.brushesDetails, audio: app.audioDetails,
    effects: app.clipEffects, layerOrder: app.layerOrder, totalTime: app.totalTime,
  };
  const scene = sceneForModel(doc);
  const selectedIds = [app.selectedClipId, app.selectedImageID, app.selectedTextId, app.selectedBlurId, app.selectedShapeId, app.selectedBrushId].filter((id): id is string => !!id);
  const timelineLayers = Object.values(scene).flat();
  const current = useRef({ doc, canvas: app.containerDimenions, activeTemplate: app.activeTemplate });
  current.current = { doc, canvas: app.containerDimenions, activeTemplate: app.activeTemplate };
  const [models, setModels] = useState<{ name: string; size: number }[]>([]);
  const [model, setModel] = useState("");
  const [modelError, setModelError] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  /** Asked when the panel opens; the returned function stops it. */
  const refreshModels = useCallback(() => {
    const controller = new AbortController();
    setLoadingModels(true); setModelError("");
    fetch("/api/ai/director", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(await response.text());
      const data = await response.json() as { models: { name: string; size: number }[] };
      if (controller.signal.aborted) return;
      setModels(data.models);
      setModel(previous => data.models.some(m => m.name === previous) ? previous : data.models.find(m => m.name === "qwen2.5:7b")?.name ?? data.models[0]?.name ?? "");
      if (!data.models.length) setModelError("No local models found. Install one with ollama pull qwen2.5:7b, then refresh this list.");
    }).catch(error => { if (!controller.signal.aborted) { setModels([]); setModel(""); setModelError(error.message); } })
      .finally(() => { if (!controller.signal.aborted) setLoadingModels(false); });
    return () => controller.abort();
  }, []);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState<"generating" | null>(null);
  const director = useRef<LocalDirector | null>(null);
  const [progress, setProgress] = useState<LocalProgress>({ label: "Preparing your creative assistant…" });
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [autoApply, setAutoApply] = useState(true);
  const [shortcuts, setShortcuts] = useState(false);
  const [result, setResult] = useState<{ plan: EditorPlan; before: typeof current.current; applied: boolean; input: DirectorInput } | null>(null);
  const [playRequest, setPlayRequest] = useState(0);
  const request = useRef<AbortController | null>(null);
  /** The latest applied edit in the undo history. */
  const lastChange = useRef<number | undefined>(undefined);

  useEffect(() => () => { request.current?.abort(); director.current?.dispose(); }, []);
  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  useEffect(() => {
    if (!playRequest) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => { engineRef.current.seekTo(0); engineRef.current.play(); });
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [playRequest]);

  /** For the request that runs now. */
  const calm = useRef<Look[]>([]);
  const execute = (at: typeof current.current, plan: EditorPlan, input: DirectorInput) => {
    // Only steps of the prompt box carry the full request. The AI Director panel applies its plans as they are.
    const next = input.fullRequest && plan.operations.length ? applyWithTitles(at.doc, plan, at.canvas, input.prompt).doc : executeEditorPlan(at.doc, plan, at.canvas);
    if (sameEditorDocument(at.doc, next)) throw new Error("No edits applied: those settings already match the timeline. The assistant did not change your media.");
    return input.beside ? placeBeside(at.doc, next, input.beside, appRef.current.generatedCanvasesDetails, at.canvas) : calm.current.length ? placeCalmly(at.doc, next, calm.current, at.canvas) : next;
  };
  const commit = (plan: EditorPlan, before: typeof current.current, input: DirectorInput) => {
    const latest = current.current;
    if (latest.activeTemplate) throw new Error("Finish placing your template's media before applying AI edits.");
    const changedField = editorDocumentDifference(before.doc, latest.doc)
      ?? editorDocumentDifference(before.canvas, latest.canvas, "canvas");
    if (changedField) {
      recordDirectorMetric({ stage: "conflict", changedField });
      throw new Error("Your scene changed while AI was working. Nothing was applied. Generate again using the current scene.");
    }
    const applyStarted = performance.now();
    const next = execute(latest, plan, input);
    assertRequestedOutcomes(input, plan, latest.doc, next);
    engineRef.current.pause();
    const change = lastChange.current = appRef.current.applyAiDocument(input.beside ? next : raiseNewLayers(latest.doc, next, appRef.current.generatedCanvasesDetails));
    appRef.current.aiConversation.current = rememberEdit(appRef.current.aiConversation.current, input.prompt, latest.doc, next).map((turn, i, all) => (i === all.length - 1 ? { ...turn, change } : turn));
    if (process.env.NODE_ENV === "development") {
      recordDirectorMetric({ stage: "commit", executeAndDispatchMs: performance.now() - applyStarted });
      requestAnimationFrame(() => requestAnimationFrame(() => recordDirectorMetric({ stage: "paint", elapsedMs: performance.now() - applyStarted })));
    }
    setResult({ plan, before, applied: true, input });
    setNotice(`Applied ${plan.operations.length} edits. Every layer is editable; Undo restores your scene.`);
    setPlayRequest(n => n + 1);
  };

  /** One request from words to applied edits. Throws when nothing was applied; a cancelled request returns quietly. */
  const work = async ({ prompt, model, ids, shortcuts, autoApply, step, backups }: { prompt: string; model: string; /** Free models to ask when `model` is busy. */ backups?: string[]; ids: string[]; shortcuts: boolean; autoApply: boolean; /** One step of a larger request, see `edit`. */ step?: DirectorStep }, controller: AbortController) => {
    const before = current.current; calm.current = [];
    const started = performance.now();
    const dispatch = dispatchCommand({ prompt, scene: sceneForModel(before.doc, before.canvas), canvas: before.canvas,
      totalTime: before.doc.totalTime, playhead: appRef.current.currentTime, selectedIds: ids, ...(step ? { fullRequest: step.fullRequest, ...(step.beside ? { beside: step.beside } : {}) } : {}) }, before.doc,
      // What was undone did not happen.
      appRef.current.aiConversation.current.filter((turn) => turn.change === undefined || !appRef.current.undoneChanges.has(turn.change)), shortcuts);
    const input = dispatch.input;
    recordDirectorMetric({ stage: "dispatch", mode: dispatch.mode, reason: dispatch.reason,
      historyTurns: input.conversation?.length ?? 0, routingMs: performance.now() - started });
    let plan: EditorPlan;
    if (dispatch.mode === "shortcut") {
      const direct = dispatch.direct;
      const satisfied = simpleSatisfied(direct, before.doc);
      recordDirectorMetric({ stage: "deterministic", command: direct.command.kind, route: direct.route,
        compileMs: performance.now() - started, inferenceCalls: 0, inferenceCallsAvoided: 1,
        outcome: satisfied ? "already-satisfied" : "validated" });
      if (satisfied) {
        appRef.current.aiConversation.current = rememberEdit(appRef.current.aiConversation.current, input.prompt, before.doc, before.doc,
          direct.plan.operations.flatMap(op => op.targetId ? [{ id: op.targetId, layer: op.layer }] : []));
        setNotice("Already set as requested. No changes were needed."); return;
      }
      plan = direct.plan;
      assertSimpleResult(direct, applyPlan(before.doc, plan, before.canvas));
    } else {
      recordDirectorMetric({ stage: "deterministic-fallback", reason: dispatch.reason, routingMs: performance.now() - started });
      if (!model) throw new Error("This request needs an AI model. Choose an available model. Instant shortcuts can optionally handle some simple edits.");
      director.current ??= new LocalDirector();
      if (step) await loadTitleFonts(`${prompt} ${before.doc.texts.map((t) => t.text).join(" ")}`);
      plan = await director.current.generate({ ...input, model }, controller.signal, setProgress, plan => {
        if (!step) { applyPlan(before.doc, plan, before.canvas); return; }
        const next = applyWithTitles(before.doc, plan, before.canvas, input.prompt).doc;
        // An edit that leaves out what was asked for is corrected like any other refused answer. No edit at all is a question.
        if (plan.operations.length) for (const words of [input.prompt, step.sentence]) assertRequestedOutcomes({ ...input, prompt: words }, plan, before.doc, next);
      }, undefined, { models: backups, onBusy: step?.onBusy, again: !!step });
    }
    if (step?.calm) calm.current = await step.calm;
    if (controller.signal.aborted) return;
    const proposed = execute(before, plan, input);
    assertRequestedOutcomes(input, plan, before.doc, proposed);
    // The plain sentence of the step is checked as well: simple commands are only recognised without the added details.
    if (step) assertRequestedOutcomes({ ...input, prompt: step.sentence }, plan, before.doc, proposed);
    if (autoApply) { setProgress({ label: "Applying validated edits…" }); commit(plan, before, input); if (step) return applyWithTitles(before.doc, plan, before.canvas, input.prompt).note ?? closestNote(plan.summary); }
    else { setResult({ plan, before, applied: false, input }); setNotice("Validated proposal — not applied. Apply it to preview."); }
  };

  const generate = async () => {
    if (request.current || !prompt.trim()) return;
    const controller = new AbortController(); request.current = controller;
    setBusy("generating"); setError(null); setNotice(""); setResult(null);
    setProgress({ label: "Preparing your creative assistant…" });
    try { await work({ prompt, model, ids: selectedIds, shortcuts, autoApply }, controller); }
    catch (err) {
      setError(controller.signal.aborted ? "Generation stopped. Your project was not changed." : (err as Error).message);
    } finally { request.current = null; setBusy(null); }
  };

  /** The same work for the one prompt box: own words, own free model, applied at once. Returns the layers it touched. */
  const edit = async (prompt: string, ids: string[], signal: AbortSignal, step?: DirectorStep): Promise<{ layers: string[]; change?: number; note?: string }> => {
    if (request.current) throw new Error("Another AI edit is still running. Wait until it is ready.");
    const controller = new AbortController(); request.current = controller;
    const stop = () => controller.abort(); signal.addEventListener("abort", stop, { once: true }); if (signal.aborted) stop();
    setBusy("generating"); setError(null); setNotice(""); setResult(null);
    try {
      const response = await fetch("/api/ai/director", { signal: controller.signal });
      const names = response.ok ? ((await response.json()) as { models: { name: string }[] }).models.map((m) => m.name) : [], model = editModel(names);
      if (!model) throw new Error("This request needs an AI model.");
      const note = await work({ prompt, model, ids, shortcuts: false, autoApply: true, step, backups: backupModels(names, model) }, controller);
      if (controller.signal.aborted) throw new Error("The request was cancelled.");
      return { layers: appRef.current.aiConversation.current.at(-1)?.refs.map((r) => r.id) ?? [], change: lastChange.current, ...(note ? { note } : {}) };
    } finally { signal.removeEventListener("abort", stop); request.current = null; setBusy(null); }
  };

  return {
    timelineLayers, selectedIds, activeTemplate: app.activeTemplate, models, model, setModel, modelError, loadingModels, refreshModels,
    prompt, setPrompt, busy, progress, elapsed, error, setError, notice, setNotice, autoApply, setAutoApply, shortcuts, setShortcuts, result, commit, generate, edit,
    cancel: () => request.current?.abort(),
    replay: () => setPlayRequest((n) => n + 1),
    undo: () => { engineRef.current.pause(); appRef.current.undo(); setResult(null); setNotice("Undid the latest edit."); },
    clearConversation: () => { appRef.current.aiConversation.current = []; setNotice("Conversation cleared. Your scene is unchanged."); },
  };
}

const DirectorContext = createContext<ReturnType<typeof useDirectorJob> | null>(null);
/** AI Director edits belong to the open project, not to a panel: they go on when a panel closes or the view changes. */
export function DirectorProvider({ children }: { children: React.ReactNode }) {
  return <DirectorContext.Provider value={useDirectorJob()}>{children}</DirectorContext.Provider>;
}
export const useDirector = () => {
  const director = useContext(DirectorContext);
  if (!director) throw new Error("useDirector must be used within DirectorProvider");
  return director;
};

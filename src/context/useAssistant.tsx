"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAppDetailsContext, useEngineControls } from "./useAppContext";
import { useAuth } from "./useAuthContext";
import { useDirector } from "./useDirector";
import { useGraphicLayers } from "../hooks/useGraphicLayers";
import { useRoomForWork } from "../hooks/useProjectRoom";
import { useMediaImport } from "../hooks/useMediaImport";
import type { PickedMediaFile } from "../utils/pickMediaFiles";
import type { AppContextType } from "../types/types";
import { animateJob, no3d } from "../utils/ai/animateBrowser";
import type { Behind } from "../utils/ai/animateJob";
import { onExportStart } from "../utils/renderJobRegistry";
import { createAssistant, entriesToSave, readEntries, type Assistant, type StepResult } from "../utils/ai/assistantJob";
import { MAX_PLAN_LAYERS, instructionFor, type AssistantLayer, type AssistantStep, type LayerKind } from "../utils/ai/assistantPlan";
import { loadRequests, saveRequests } from "../utils/projectLocalStore";
import { onceLength, onceSeconds } from "../utils/ai/generatedCanvasSandbox";
import { dropStart, retypeStart } from "../utils/startDraft";
import { resting } from "../utils/ai/resting";
import { making, makingWords } from "../utils/ai/making";
import { calmLook } from "../utils/ai/calmLook";
import { namesPlace } from "../utils/ai/calmPlace";
import { besideLayer } from "../utils/ai/layerBox";
import { behindTitlesZ } from "../utils/zStack";

/** Time for the page to show a step. Longer than the history's debounce, so that every step is an undo step of its own. */
const OWN_UNDO_STEP_MS = 700;
const short = (s: string) => { const line = s.replace(/\s+/g, " ").trim(); return line.length > 40 ? `${line.slice(0, 39)}…` : line; };

/** What to know when a movement that plays once does not fill its layer exactly. */
const fits = (code: string, seconds: number, cut = 0) => {
  const once = onceSeconds(code); if (!once || Math.abs(seconds - (once - cut)) < 0.15) return "";
  return seconds > once - cut ? `The movement takes ${+(once - cut).toFixed(1)} seconds. After that its last picture stays.` : "The end of the movement is cut off. Ask for a faster movement to see all of it.";
};
/** The layers of the project with names a user recognises. */
function layersOf(app: AppContextType): AssistantLayer[] {
  const rows = (kind: LayerKind, list: { id: string }[], selected: string | null, name: (l: any, n: number) => string, from = "startTime", to = "endTime"): AssistantLayer[] =>
    list.map((l, i) => ({ ref: `${kind}${i + 1}`, id: l.id, kind, name: short(name(l, i + 1)), start: (l as any)[from] ?? 0, end: (l as any)[to] ?? 0, ...(l.id === selected ? { selected: true } : {}) }));
  const clips = new Set(app.clipsDetails.map((c) => c.id)), music = app.clipsDetails.filter((c) => c.audioOnly).map((c) => ({ ...c, startTime: c.startPosition, endTime: c.endPosition }));
  return [
    // What was asked first names a drawing best; later changes are added behind it.
    ...rows("drawing", app.generatedCanvasesDetails, app.selectedGeneratedCanvasId, (g, n) => g.prompt?.split(". ")[0] || `Drawing ${n}`),
    ...rows("text", app.textsDetails, app.selectedTextId, (t, n) => t.text || `Text ${n}`),
    ...rows("video", app.clipsDetails.filter((c) => !c.audioOnly), app.selectedClipId, (c, n) => c.sourceFileName || `Video ${n}`, "startPosition", "endPosition"),
    ...rows("image", app.imagesDetails, app.selectedImageID, (i, n) => i.sourceFileName || `Picture ${n}`),
    // The sound of a clip belongs to the clip.
    ...rows("audio", [...music, ...app.audioDetails.filter((a) => !clips.has(a.clipId))], app.selectedClipId, (a, n) => a.sourceFileName || `Sound ${n}`),
    ...rows("shape", app.shapesDetails, app.selectedShapeId, (_, n) => `Shape ${n}`),
    ...rows("brush", app.brushesDetails, app.selectedBrushId, (_, n) => `Brush line ${n}`),
    ...rows("blur", app.blursDetails, app.selectedBlurId, (_, n) => `Blur ${n}`),
  ].slice(0, MAX_PLAN_LAYERS);
}

/** Something can be seen in the video already. */
const hasPicture = (a: AppContextType) => [a.clipsDetails.filter((c) => !c.audioOnly), a.textsDetails, a.imagesDetails, a.shapesDetails, a.brushesDetails, a.generatedCanvasesDetails].some((l) => l.length > 0);

/** The one prompt box of the Simple view. It lives above the views, so its work goes on when the view changes. */
function useAssistantJob(initialPrompt?: string, initialFiles?: PickedMediaFile[]) {
  const app = useAppDetailsContext(), appRef = useRef(app); appRef.current = app;
  const engine = useEngineControls(), engineRef = useRef(engine); engineRef.current = engine;
  const director = useDirector(), layers = useGraphicLayers(), [text, setText] = useState(""), [added, setAdded] = useState("");

  /**
   * Check and repair go on quietly after the first picture. They end as soon as the user changes, removes or exports
   * the drawing: what somebody has worked with is never exchanged.
   */
  const checks = useRef(new Map<string, { behind: Behind; as: string }>());
  const asItIs = (id: string) => { const g = appRef.current.generatedCanvasesDetails.find((x) => x.id === id); return g && JSON.stringify({ ...g, zIndex: 0 }); };
  const leaveAsItIs = (id: string) => { checks.current.get(id)?.behind.stop(); checks.current.delete(id); };
  const checkQuietly = (behind: Behind | undefined, id: string, code: string, change: number) => {
    if (!behind) return;
    const mine = { behind, as: "" }; leaveAsItIs(id); checks.current.set(id, mine);
    // Never before the step itself is finished and has its place in the undo history.
    void Promise.all([behind.done, new Promise((ok) => setTimeout(ok, OWN_UNDO_STEP_MS * 2))]).then(([{ better, note }]) => {
      if (checks.current.get(id) !== mine) return; checks.current.delete(id);
      if (better) appRef.current.mendDrawing(id, code, better.code);
      assistantRef.current?.addNote(id, change, better ? "A small mistake was repaired." : note);
    });
  };
  useEffect(() => {
    for (const [id, c] of checks.current) { const now = asItIs(id); if (c.as && now !== c.as) leaveAsItIs(id); else if (now) c.as = now; }
  }, [app.generatedCanvasesDetails]);
  useEffect(() => { const all = checks.current, stop = () => { for (const id of [...all.keys()]) leaveAsItIs(id); }, off = onExportStart(stop); return () => { off(); stop(); }; }, []);

  const assistantRef = useRef<Assistant | null>(null);
  const run = async (step: AssistantStep, signal: AbortSignal, said: string, onBusy: () => void): Promise<StepResult> => {
    if (appRef.current.activeTemplate) throw new Error("Finish placing your template's media first. Press Advanced to do that.");
    const settled = async (result: StepResult) => { await new Promise((done) => setTimeout(done, OWN_UNDO_STEP_MS)); return result; };
    if (step.kind === "edit") {
      const layer = layersOf(appRef.current).find((l) => l.id === step.layerId);
      const beside = layer && step.place ? await besideLayer(appRef.current, layer.id, layer.kind, layer.name, step.place, signal) : undefined;
      // A new title without a wish for its place: the picture is looked at while the AI writes.
      const free = step.doing === "add" && !!step.words && !step.place && !namesPlace(step, said);
      return settled(await director.edit(instructionFor(step, layer), layer && !step.place ? [layer.id] : [], signal, { fullRequest: said, sentence: step.text, onBusy, ...(beside ? { beside } : {}), ...(free ? { calm: calmLook(appRef.current, signal) } : {}) }));
    }
    const show = (at: number) => { engineRef.current.seekTo(at); engineRef.current.play(); };
    // A new drawing begins to play when its first picture is there; until then the animation of the waiting stays.
    const showDrawing = (at: number, id: string, code: string) => { engineRef.current.pause(); engineRef.current.seekTo(at); making.ready(id, code, () => engineRef.current.play()); };
    if (step.kind === "draw" || step.kind === "change") making.begin(hasPicture(appRef.current), step.kind === "draw" ? "Planning the scene" : "Planning the change", step.colors); else making.end();
    if (step.kind === "adjust") {
      const id = step.layerId!, change = appRef.current.upcomingChange(), old = appRef.current.generatedCanvasesDetails.find((g) => g.id === id);
      if (step.doing === "remove") layers.remove(id); else layers.adjust(id, step);
      const g = old && step.seconds ? old : undefined;
      return settled({ layers: [id], change, note: g ? fits(g.code, step.seconds!, g.movementStart) : "" });
    }
    if (animateJob.get().busy) throw new Error("A drawing is already being made. Wait until it is ready, then press Try again.");
    signal.addEventListener("abort", animateJob.cancel, { once: true });
    const words = animateJob.subscribe(() => { if (animateJob.get().busy) making.say(makingWords(animateJob.get())); });
    try {
      if (step.kind === "draw") {
        const shown = () => { const { drawings, picked, run } = animateJob.get(); return drawings.find((d) => d.run === run && d.id === picked); };
        // The AI chose 3D, not the user: a browser that cannot show it gets a flat drawing instead of an error.
        const solid = step.dimension && (/\b3[\s-]*d\b/i.test(said) || !(await no3d())) ? step.dimension : undefined;
        // It ends with the first picture: from then on everything can be used.
        const behind = await animateJob.make(step.prompt, "fast", step.seconds, step.background, solid, step.movement ? onceLength(step.seconds) : undefined, { behind: true, library: step.library });
        const { error, notice } = animateJob.get(), drawing = shown();
        if (signal.aborted || !drawing) { behind?.stop(); throw new Error(error || "The drawing was stopped."); }
        const a = appRef.current, others = [a.clipsDetails, a.imagesDetails, a.blursDetails, a.shapesDetails, a.brushesDetails, a.generatedCanvasesDetails].flat(), change = a.upcomingChange();
        const added = layers.add(drawing, step.start, behindTitlesZ(a.textsDetails.map((t) => t.zIndex ?? 0), others.map((l) => l.zIndex ?? 0)));
        showDrawing(added.startTime, added.id, drawing.code); checkQuietly(behind, added.id, drawing.code, change);
        return await settled({ layers: [added.id], note: [notice, fits(drawing.code, step.seconds)].filter(Boolean).join(" "), change });
      }
      const layer = appRef.current.generatedCanvasesDetails.find((g) => g.id === step.layerId)!; leaveAsItIs(layer.id);
      const now = onceSeconds(layer.code), moves = step.kind === "change" ? step.movement : undefined, length = layer.endTime - layer.startTime;
      // Only said when it changes: a movement that plays once keeps its length otherwise.
      const once = moves === "loop" ? (now ? 0 : undefined) : moves === "once" || (now && step.seconds) ? onceLength(step.seconds ?? now ?? length) : undefined;
      const behind = await animateJob.change({ id: layer.id, code: layer.code, prompt: layer.prompt, seconds: layer.endTime - layer.startTime }, step.text, step.kind === "change" ? step.dimension : undefined, once, true);
      const { change, error } = animateJob.get();
      if (signal.aborted || !change?.drawing) { behind?.stop(); throw new Error(error || "The drawing was stopped."); }
      animateJob.closeChange();
      if (!appRef.current.generatedCanvasesDetails.some((g) => g.id === layer.id)) { behind?.stop(); throw new Error("The drawing was stopped. It is no longer in the video."); }
      const number = appRef.current.upcomingChange(); layers.redraw(layer.id, change.drawing.code, change.drawing.prompt, once && step.seconds ? step.seconds : undefined); showDrawing(layer.startTime, layer.id, change.drawing.code);
      // The quiet check says so later when the change is hard to see or when something else changed too.
      checkQuietly(behind, layer.id, change.drawing.code, number);
      return await settled({ layers: [layer.id], change: number });
    } finally { words(); signal.removeEventListener("abort", animateJob.cancel); making.end(); }
  };

  const made = useRef<Assistant | null>(null);
  const ports = {
    run, resting,
    layers: () => layersOf(appRef.current),
    time: () => ({ playhead: appRef.current.currentTime, total: appRef.current.totalTime }),
    plan: async (request: object, signal: AbortSignal) => {
      const response = await fetch("/api/ai/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request), signal });
      return { status: response.status, data: await response.json().catch(() => ({})) };
    },
  };
  // The job outlives many renders; it always works with what the latest one shows.
  const assistant = assistantRef.current = (made.current ??= createAssistant(ports)); Object.assign(assistant.ports, ports);
  useEffect(() => () => assistant.cancel(), [assistant]);
  const state = useSyncExternalStore(assistant.subscribe, assistant.get, assistant.get);

  const { undoneChanges } = app;
  useEffect(() => { assistant.markUndone(undoneChanges); }, [assistant, undoneChanges, state.entries]);

  // The list, and words not sent yet, belong to a saved project and an account, and stay in this browser.
  const owner = useAuth().user?.id, project = app.resumedProjectId, place = owner && project ? `${owner} ${project}` : "", [loaded, setLoaded] = useState("");
  useEffect(() => {
    if (!owner || !project) return;
    let current = true;
    void loadRequests(owner, project).then((saved) => {
      if (!current) return;
      assistant.restore(readEntries(saved.entries)); setLoaded(`${owner} ${project}`);
      if (saved.text) { setText((now) => now || saved.text); setAdded((now) => now || saved.added); }
    });
    return () => { current = false; };
  }, [assistant, owner, project]);
  const kept = useRef(""), typed = useRef(false);
  useEffect(() => {
    if (!place || loaded !== place) { typed.current ||= !!text; if (typed.current) retypeStart(text); return; }
    // From here on a reload opens the project itself, not the start page.
    if (!state.entries.length && !text && kept.current !== place) { void dropStart(); return; }
    kept.current = place; void saveRequests(owner!, project!, { entries: entriesToSave(state.entries), text, added: text ? added : "" }).then(dropStart);
  }, [owner, project, place, loaded, state.entries, text, added]);

  // Files become normal layers in this browser. The planner gets only their names, kinds and lengths (see layersOf).
  const importFiles = useMediaImport(), [adding, setAdding] = useState(false), canAdd = !state.busy && !adding && !app.activeTemplate;
  const addFiles = async (files: PickedMediaFile[]) => {
    if (!files.length) return;
    setAdding(true); setAdded("");
    try {
      const names = await importFiles(files, { fit: true });
      if (names.length) setAdded(`Added ${names.length > 3 ? `${names.length} files` : names.map((n) => `“${short(n)}”`).join(", ")}. Now say what to do with ${names.length > 1 ? "them" : "it"}.`);
      await new Promise((done) => setTimeout(done, OWN_UNDO_STEP_MS));
    } finally { setAdding(false); }
  };

  /** The words and the names of the added files stay in the box until the request became a plan. */
  const room = useRoomForWork();
  const ask = async (said: string) => {
    if (!said || assistant.get().busy || !(await room())) return;
    // In an empty video something happens at once. Over a picture only when the plan says that one is made.
    if (!hasPicture(appRef.current)) making.begin(false, "Reading your words");
    try { await assistant.send(said, () => { setText((now) => (now.trim() === said ? "" : now)); setAdded(""); void dropStart(); }); } finally { making.end(); }
  };
  const send = () => ask(text.trim());
  // What was typed on the start page, sent once, as soon as the size of the video is known.
  const started = useRef(false), ready = app.containerDimenions.width > 0;
  useEffect(() => { if (!ready || started.current || !(initialPrompt || initialFiles?.length)) return;
    started.current = true;
    if (initialPrompt) setText(initialPrompt);
    void (async () => { await addFiles(initialFiles ?? []); if (initialPrompt) void ask(initialPrompt); })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPrompt, initialFiles, ready, assistant]);
  const { cancel, answer } = assistant, retry = async (id: number) => { if (await room()) await assistant.retry(id); };
  return { ...state, text, setText, send, cancel, answer, retry, addFiles, adding, added, canAdd };
}

const AssistantContext = createContext<ReturnType<typeof useAssistantJob> | null>(null);
export function AssistantProvider({ children, initialPrompt, initialFiles }: { children: React.ReactNode; initialPrompt?: string; initialFiles?: PickedMediaFile[] }) {
  return <AssistantContext.Provider value={useAssistantJob(initialPrompt, initialFiles)}>{children}</AssistantContext.Provider>;
}
export const useAssistant = () => {
  const assistant = useContext(AssistantContext);
  if (!assistant) throw new Error("useAssistant must be used within AssistantProvider");
  return assistant;
};

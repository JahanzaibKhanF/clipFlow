"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAppDetailsContext, useEngineControls } from "./useAppContext";
import { useGraphicLayers } from "../hooks/useGraphicLayers";
import { animateJob } from "../utils/ai/animateBrowser";

/** The one prompt box of the Simple view. It lives above the views, so its work goes on when the view changes. */
function useAssistantJob() {
  const app = useAppDetailsContext(), layers = useGraphicLayers(), engine = useEngineControls();
  const engineRef = useRef(engine); engineRef.current = engine;
  const job = useSyncExternalStore(animateJob.subscribe, animateJob.get, animateJob.get);
  const [text, setText] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState(""), running = useRef(false);

  const send = async () => {
    const said = text.trim();
    if (!said || running.current) return;
    setError(""); setNotice("");
    if (animateJob.get().busy) { setError("A drawing is already being made. Wait until it is ready, or press Cancel."); return; }
    if (app.activeTemplate) { setError("Finish placing your template's media first. Press Advanced to do that."); return; }
    running.current = true;
    try {
      await animateJob.make(said, "fast", 6, app.clipsDetails.length ? "none" : "scene");
      const done = animateJob.get(), drawing = done.drawings.find((d) => d.id === done.picked && d.run === done.run);
      if (drawing) { layers.add(drawing, 0); setText(""); setNotice("Done. Undo takes it out again."); engineRef.current.seekTo(0); engineRef.current.play(); }
      else setError(done.error);
    } finally { running.current = false; }
  };
  return { text, setText, busy: job.busy, label: job.label, startedAt: job.startedAt, error, notice, send, cancel: animateJob.cancel };
}

const AssistantContext = createContext<ReturnType<typeof useAssistantJob> | null>(null);
export function AssistantProvider({ children }: { children: React.ReactNode }) {
  return <AssistantContext.Provider value={useAssistantJob()}>{children}</AssistantContext.Provider>;
}
export const useAssistant = () => {
  const assistant = useContext(AssistantContext);
  if (!assistant) throw new Error("useAssistant must be used within AssistantProvider");
  return assistant;
};

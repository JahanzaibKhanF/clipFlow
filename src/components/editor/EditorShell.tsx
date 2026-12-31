"use client";

import type { PickedMediaFile } from "../../utils/pickMediaFiles";
import { useEffect, useRef, useState } from "react";
import { useAppDetailsContext } from "../../context/useAppContext";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useIsTouch } from "../../hooks/useIsTouch";
import { useBgRemovedRestore } from "../../hooks/useBgRemovedRestore";
import EditorDesktop from "./EditorDesktop";
import EditorMobile from "./EditorMobile";
import EditorSimple from "./EditorSimple";
import { AssistantProvider } from "../../context/useAssistant";
import { DirectorProvider } from "../../context/useDirector";
import { useEngineControls } from "../../context/useAppContext";
import { aiAvailable, readView, saveView, type EditorView } from "../../utils/editorView";
import VideoOutputModal from "../modals/VideoOutputModal";
import ProjectLimitDialog from "../modals/ProjectLimitDialog";
import RenderingLoader from "../ui/RenderingLoader";
import Importing from "../ui/Importing";
import CompositionSettingsModal from "../modals/CompositionSettingsModal";
import { Template } from "../../utils/templates";

/**
 * EditorShell — picks the editor surface for the device and mounts the
 * shared modal/overlay layer. The mobile tree is used only on a genuine
 * touch device that is also narrow (a small desktop window keeps the full
 * desktop editor). All editing state lives in AppContext, so both trees
 * drive the same project.
 */
export default function EditorShell({ pendingTemplate, initialPrompt, initialFiles }: { pendingTemplate?: Template; initialPrompt?: string; initialFiles?: PickedMediaFile[] }) {
  const {
    isMediaImporting, isShowProcessedVideo, setIsShowProcessedVideo,
    isCompositionSettingsOpen, videos, imagesDetails, imageRefs, setImageRefs,
  } = useAppDetailsContext();

  useBgRemovedRestore();

  // The canvas draws images from loaded elements. The import makes them; images of a reopened or relinked
  // project have only a source, so they are loaded here.
  useEffect(() => {
    let cancelled = false;
    for (const { id, src } of imagesDetails) {
      if (!src || imageRefs[id]) continue;
      const el = new Image();
      el.onload = () => { if (!cancelled) setImageRefs(prev => (prev[id] ? prev : { ...prev, [id]: el })); };
      el.src = src;
    }
    return () => { cancelled = true; };
  }, [imagesDetails, imageRefs, setImageRefs]);

  // Simple or Advanced: two views of the same project, whose state is in the contexts above. A template that
  // needs footage opens in Advanced, where the files are chosen, and a prompt from the start page in Simple; that does not change the remembered choice.
  const engine = useEngineControls();
  const [view, setView] = useState<EditorView>(() => (pendingTemplate?.needsVideo ? "advanced" : initialPrompt || initialFiles?.length ? "simple" : readView()));
  const switchView = (next: EditorView) => { engine.pause(); saveView(next); setView(next); };
  const toSimple = aiAvailable() ? () => switchView("simple") : undefined;

  const isNarrow = useIsMobile(768);
  const isTouch = useIsTouch();
  const isMobile = isNarrow && isTouch;

  // Desktop tab state — shared between IconSidebar and MediaPanel.
  const [activeTab, setActiveTab] = useState("media");
  const templateTriggered = useRef(false);

  // The inspector's "Change" rows and the timeline's transition-seam badges
  // ask the shell to open a catalog on the left via this window event
  // (same pattern as clipflow:project-slot-freed) rather than prop drilling.
  useEffect(() => {
    if (isMobile) return;
    const fn = (e: Event) => {
      const tab = (e as CustomEvent<string>).detail;
      if (typeof tab === "string") setActiveTab(tab);
    };
    window.addEventListener("clipflow:open-catalog", fn as EventListener);
    return () => window.removeEventListener("clipflow:open-catalog", fn as EventListener);
  }, [isMobile]);

  // A template that needs footage → open the Templates picker so it can
  // wire the chosen video(s) onto the timeline and set activeTemplate.
  useEffect(() => {
    if (!pendingTemplate || templateTriggered.current) return;
    templateTriggered.current = true;
    if (pendingTemplate.needsVideo && videos.length === 0) {
      setActiveTab("templates");
    }
  }, [pendingTemplate, videos.length]);

  return (
    <DirectorProvider><AssistantProvider initialPrompt={initialPrompt} initialFiles={initialFiles}>
      {view === "simple" ? <EditorSimple onAdvanced={() => switchView("advanced")} /> : isMobile ? (
        <EditorMobile pendingTemplate={pendingTemplate} onSimple={toSimple} />
      ) : (
        <EditorDesktop
          pendingTemplate={pendingTemplate}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onSimple={toSimple}
        />
      )}

      {/* Shared overlay layer — same on both surfaces */}
      {isShowProcessedVideo && <VideoOutputModal setIsShowProcessedVideo={setIsShowProcessedVideo} />}
      <RenderingLoader />
      <ProjectLimitDialog />
      {isMediaImporting && <Importing />}
      {isCompositionSettingsOpen && <CompositionSettingsModal />}
    </AssistantProvider></DirectorProvider>
  );
}

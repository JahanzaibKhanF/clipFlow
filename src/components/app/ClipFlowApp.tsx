"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { AppContextProvider, EngineControlsProvider } from "@/context/useAppContext";
import { useAppDetailsContext } from "@/context/useAppContext";
import { AuthProvider, useAuth } from "@/context/useAuthContext";
import AuthScreen from "@/components/auth/AuthScreen";
import StartupScreen from "@/components/startup/StartupScreen";
import LoadingScreen from "@/components/startup/LoadingScreen";
import { AspectRatio } from "@/types/types";
import { Template, templateDuration } from "@/utils/templates";
import { aspectRatioDimensions } from "@/utils/aspectRatios";
import { allLayerZs, frontmostZ } from "@/utils/zStack";
import type { PickedMediaFile } from "@/utils/pickMediaFiles";
import { dropStart, keepStart } from "@/utils/startDraft";
import { restoreProjectMedia } from "@/utils/restoreProjectMedia";
import { restoreGeneratedCanvases, readPendingHandoff, clearPendingHandoff, fitToComposition, mergeHandoff } from "@/utils/ai/generatedCanvasHandoff";

const Editor = dynamic(() => import("@/components/editor/EditorShell"), {
  loading: () => <LoadingScreen stages={["Loading the editor"]} />,
});

interface ResumeData {
  id: string;
  aspectRatio: AspectRatio;
  updatedAt: string | null;
  projectJson: Record<string, any>;
}

function EditorWithSetup({
  initialAspect, template, prompt, files, resumeData,
}: { initialAspect: AspectRatio; template?: Template; prompt?: string; files?: PickedMediaFile[]; resumeData?: ResumeData }) {
  const app = useAppDetailsContext();
  const {
    setSelectedAspectRatio, setTextsDetails, setBlursDetails,
    setVideos, setResumedProjectId, setMissingMediaNames, loadDocument, projectSavedAt, setPrimaryVideoDimensions,
    setShapesDetails, setBrushesDetails, setGeneratedCanvasesDetails,
    generatedCanvasesDetails, containerDimenions,
  } = app;

  useEffect(() => { setSelectedAspectRatio(initialAspect); }, [initialAspect]);

  useEffect(() => {
    if (!template) return;
    const [w, h] = aspectRatioDimensions(template.aspectRatio);
    const dur = templateDuration(template);
    const texts = template.buildTexts(w, h, dur);
    const blurs = template.buildBlurs(w, h, dur);
    const shapes = template.buildShapes(w, h, dur);
    const brushes = template.buildBrushes(w, h, dur);
    if (texts.length > 0) setTextsDetails(texts);
    if (blurs.length > 0) setBlursDetails(blurs);
    if (shapes.length > 0) setShapesDetails(shapes);
    if (brushes.length > 0) setBrushesDetails(brushes);
  }, [template]);

  // Hydrate editor state from a resumed (previously saved) project — runs
  // once. No local folder is matched yet at this point, so every clip/image
  // comes back with an empty src and gets listed in missingMediaNames;
  // MediaRelinkBanner (mounted inside Editor) picks up the retry the moment
  // the user links or reconnects their media folder.
  const hydrated = useRef(false);
  // Flips once restore has actually applied (or, for a brand-new project with no
  // resumeData, immediately — there's nothing to wait for). A SEPARATE, later effect
  // consumes the "Add to timeline" handoff only once this is true, so autosave
  // restore (which replaces generatedCanvasesDetails wholesale from the saved JSON)
  // can never race ahead of — and silently overwrite — a layer the handoff already
  // applied. See src/utils/ai/generatedCanvasHandoff.ts for the testable core of
  // this ordering contract.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!resumeData) { setRestored(true); return; }
    if (hydrated.current) return;
    hydrated.current = true;

    const json = resumeData.projectJson ?? {};
    const savedClips = Array.isArray(json.clips) ? json.clips : [];
    const savedImages = Array.isArray(json.images) ? json.images : [];
    const result = restoreProjectMedia(savedClips, savedImages, new Map());

    const list = (value: unknown) => (Array.isArray(value) ? value : []);
    loadDocument({
      clips: result.clips, images: result.images, texts: list(json.texts), blurs: list(json.blurs), shapes: list(json.shapes), brushes: list(json.brushes),
      generatedCanvases: restoreGeneratedCanvases(json), audio: list(json.audio), effects: list(json.clipEffects), layerOrder: list(json.layerOrder),
      totalTime: typeof json.totalTime === "number" ? json.totalTime : 0,
    });
    setVideos(result.videos);
    // Projects saved before this was stored: the first clip decided the size.
    const size = json.primaryVideoDimensions ?? result.clips[0];
    if (size?.width > 0 && size?.height > 0) setPrimaryVideoDimensions({ width: size.width, height: size.height });
    setMissingMediaNames(result.missingNames);
    projectSavedAt.current = resumeData.updatedAt;
    setResumedProjectId(resumeData.id);
    setRestored(true);
  }, [resumeData]);

  // "Add to timeline" from app/experiments/graphics-agent navigates here and leaves
  // one pending layer in sessionStorage — applied here, strictly after `restored`
  // flips (a later effect pass, never the same one the restore above runs in), and
  // once Screen has worked out the composition size the layer is fitted into. The
  // pending item is only cleared on the pass that sees the layer in the project.
  useEffect(() => {
    const { width, height } = containerDimenions;
    if (!restored || !width || !height) return;
    const pending = readPendingHandoff();
    if (!pending) return;
    if (generatedCanvasesDetails.some(g => g.id === pending.id)) { clearPendingHandoff(); return; }
    setGeneratedCanvasesDetails(prev => mergeHandoff(prev, { ...fitToComposition(pending, width, height), zIndex: frontmostZ(allLayerZs(app)) }));
  }, [restored, containerDimenions, generatedCanvasesDetails]);

  return <Editor pendingTemplate={template} initialPrompt={prompt} initialFiles={files} />;
}

function ClipFlowAppInner() {
  const { loading, user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [initialAspect, setInitialAspect] = useState<AspectRatio | null>(null);
  const [template, setTemplate] = useState<Template | undefined>(undefined);
  const [prompt, setPrompt] = useState<string | undefined>(undefined);
  const [files, setFiles] = useState<PickedMediaFile[] | undefined>(undefined);
  const [resumeData, setResumeData] = useState<ResumeData | undefined>(undefined);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);

  useEffect(() => {
    const disableZoom = (e: KeyboardEvent | WheelEvent) => {
      if ((e instanceof WheelEvent && e.ctrlKey) ||
          (e instanceof KeyboardEvent && e.ctrlKey && ["+", "-", "=", "0"].includes(e.key)))
        e.preventDefault();
    };
    const disableTouch = (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault(); };
    window.addEventListener("wheel", disableZoom, { passive: false });
    window.addEventListener("keydown", disableZoom as EventListener, { passive: false });
    window.addEventListener("touchmove", disableTouch, { passive: false });
    return () => {
      window.removeEventListener("wheel", disableZoom);
      window.removeEventListener("keydown", disableZoom as EventListener);
      window.removeEventListener("touchmove", disableTouch);
    };
  }, []);

  const handleResumeProject = async (projectId: string) => {
    setResuming(true);
    setResumeError(null);
    // Same reasoning as the auth check: a cold/slow DB connection here used
    // to leave the "Opening your project…" loader spinning forever. Cap it
    // so a timeout surfaces as a real, retryable error instead.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`/api/projects/${projectId}`, { signal: controller.signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not load that project.");
      const project = data.project;
      setResumeData({
        id: project.id,
        aspectRatio: project.aspect_ratio,
        updatedAt: project.updated_at ?? null,
        projectJson: project.project_json ?? {},
      });
      setInitialAspect(project.aspect_ratio as AspectRatio);
      // Keep the URL in sync with whichever project is actually open, so
      // refreshing the page (or bookmarking/sharing the link) reopens the
      // SAME project instead of bouncing back to the startup screen —
      // replace, not push, so this doesn't pollute browser history on
      // every resume.
      if (searchParams.get("project") !== projectId) {
        router.replace(`/editor?project=${projectId}`, { scroll: false });
      }
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === "AbortError";
      setResumeError(isAbort ? "Taking too long to load that project. Please try again." : (err as Error).message);
      setResuming(false);
    } finally {
      clearTimeout(timeout);
    }
  };

  // Auto-resume from ?project=<id> in the URL on first load — this is the
  // other half of the URL-sync above: without it, the URL would update but
  // a fresh page load (refresh, bookmark, shared link) would still just
  // show the startup screen since nothing reads the param back.
  const autoResumeAttempted = useRef(false);
  useEffect(() => {
    if (autoResumeAttempted.current) return;
    // The id also appears in the URL when an open project is saved for the first time. Loading it then would
    // put the saved version over whatever was edited since.
    if (initialAspect !== null) { autoResumeAttempted.current = true; return; }
    if (loading) return; // wait until we know whether someone's signed in
    const projectId = searchParams.get("project");
    if (!projectId) return;
    autoResumeAttempted.current = true;
    handleResumeProject(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, searchParams, initialAspect]);

  // The link needed an account: open it as soon as somebody signed in.
  useEffect(() => {
    const projectId = searchParams.get("project");
    if (user && resumeError && projectId && initialAspect === null) handleResumeProject(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // A fresh project can show its picker while the session check runs.
  // Saved-project URLs still wait for authentication before fetching data.
  if (loading && searchParams.get("project")) {
    return <LoadingScreen stages={["Opening your project", "Checking your session"]} />;
  }

  // A saved project is being fetched + rehydrated (either the user clicked
  // one in Recent, or ?project=<id> auto-resume on first load). Show the
  // branded loader instead of a dimmed startup screen until the editor
  // takes over.
  if (resuming && initialAspect === null && !resumeError) {
    return (
      <LoadingScreen
        stages={["Opening your project", "Loading your media", "Restoring the timeline"]}
      />
    );
  }

  return (
    <div className="select-none">
      {initialAspect === null ? (
        <>
          <StartupScreen
            onStart={(aspect, tpl, said, added) => {
              setResumeData(undefined);
              setResumeError(null);
              setTemplate(tpl);
              setPrompt(said);
              setFiles(added);
              // A reload before the request became a plan shows the start page with the same words and files.
              void (said ? keepStart(user?.id ?? "", { text: said, shape: aspect, files: added ?? [] }) : dropStart());
              setInitialAspect(tpl ? tpl.aspectRatio : aspect);
              if (searchParams.get("project")) router.replace("/editor", { scroll: false });
            }}
            onResumeProject={handleResumeProject}
            resuming={resuming}
            resumeError={resumeError}
          />
        </>
      ) : (
        <AppContextProvider>
          <EngineControlsProvider>
            <EditorWithSetup initialAspect={initialAspect} template={template} prompt={prompt} files={files} resumeData={resumeData} />
          </EngineControlsProvider>
        </AppContextProvider>
      )}
      {/* Mounted once, globally — opens itself via AuthContext.promptLogin() */}
      <AuthScreen />
    </div>
  );
}

export default function ClipFlowApp() {
  return (
    <AuthProvider>
      <ClipFlowAppInner />
    </AuthProvider>
  );
}

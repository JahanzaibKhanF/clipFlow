"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "react-toastify";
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
import { restoreProjectMedia } from "@/utils/restoreProjectMedia";
import { restoreGeneratedCanvases, readPendingHandoff, clearPendingHandoff, fitToComposition, mergeHandoff } from "@/utils/ai/generatedCanvasHandoff";
import { readPendingScene, clearPendingScene, addSceneToDocument } from "@/utils/ai/scene/handoff";
import { buildScene, loadImage } from "@/utils/ai/scene/build";

const Editor = dynamic(() => import("@/components/editor/EditorShell"), {
  loading: () => <LoadingScreen stages={["Loading the editor"]} />,
});

interface ResumeData {
  id: string;
  aspectRatio: AspectRatio;
  projectJson: Record<string, any>;
}

function EditorWithSetup({
  initialAspect, template, resumeData,
}: { initialAspect: AspectRatio; template?: Template; resumeData?: ResumeData }) {
  const app = useAppDetailsContext();
  const {
    setSelectedAspectRatio, setTextsDetails, setBlursDetails,
    setClipsDetails, setImagesDetails, setAudioDetails, setLayerOrder,
    setTotalTime, setVideos, setResumedProjectId, setMissingMediaNames, setClipEffects,
    setShapesDetails, setBrushesDetails, setGeneratedCanvasesDetails,
    generatedCanvasesDetails, containerDimenions, imagesDetails, imageRefs, setImageRefs,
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

    setClipsDetails(result.clips);
    setImagesDetails(result.images);
    setVideos(result.videos);
    setTextsDetails(Array.isArray(json.texts) ? json.texts : []);
    setBlursDetails(Array.isArray(json.blurs) ? json.blurs : []);
    setShapesDetails(Array.isArray(json.shapes) ? json.shapes : []);
    setBrushesDetails(Array.isArray(json.brushes) ? json.brushes : []);
    setGeneratedCanvasesDetails(restoreGeneratedCanvases(json));
    setAudioDetails(Array.isArray(json.audio) ? json.audio : []);
    setClipEffects(Array.isArray(json.clipEffects) ? json.clipEffects : []);
    setLayerOrder(Array.isArray(json.layerOrder) ? json.layerOrder : []);
    setTotalTime(typeof json.totalTime === "number" ? json.totalTime : 0);
    setMissingMediaNames(result.missingNames);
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

  // "Open in editor" from app/experiments/scene-builder: same timing rules as above, but the
  // whole scene goes in through applyAiDocument, so one undo removes all of it.
  const appRef = useRef(app); appRef.current = app;
  const sceneStarted = useRef<string | null>(null);
  useEffect(() => {
    const { width, height } = containerDimenions;
    if (!restored || !width || !height) return;
    const pending = readPendingScene();
    if (!pending || sceneStarted.current === pending.id) return;
    sceneStarted.current = pending.id;
    buildScene(pending.plan, pending.art, { width, height, id: pending.id, frontZ: frontmostZ(allLayerZs(app)) }).then(scene => {
      const now = appRef.current;
      now.applyAiDocument(addSceneToDocument({
        clips: now.clipsDetails, texts: now.textsDetails, images: now.imagesDetails, blurs: now.blursDetails, shapes: now.shapesDetails,
        brushes: now.brushesDetails, audio: now.audioDetails, effects: now.clipEffects, layerOrder: now.layerOrder, totalTime: now.totalTime,
      }, scene));
      clearPendingScene();
    }).catch(err => { sceneStarted.current = null; toast.error(`The scene could not be added: ${(err as Error).message}`); });
  }, [restored, containerDimenions]);

  // Only importing a file used to create the <img> the compositor draws, so image layers of a
  // reopened project (and any layer added in code) had a src but stayed invisible.
  const imageLoads = useRef(new Set<string>());
  useEffect(() => {
    for (const { id, src } of imagesDetails) {
      if (!src || imageRefs[id] || imageLoads.current.has(id + src)) continue;
      imageLoads.current.add(id + src);
      loadImage(src).then(el => setImageRefs(prev => ({ ...prev, [id]: el })), () => console.error(`[image] could not load ${id}`));
    }
  }, [imagesDetails, imageRefs]);

  return <Editor pendingTemplate={template} />;
}

function ClipFlowAppInner() {
  const { loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [initialAspect, setInitialAspect] = useState<AspectRatio | null>(null);
  const [template, setTemplate] = useState<Template | undefined>(undefined);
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
    if (loading) return; // wait until we know whether someone's signed in
    const projectId = searchParams.get("project");
    if (!projectId) return;
    autoResumeAttempted.current = true;
    handleResumeProject(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, searchParams]);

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
            onStart={(aspect, tpl) => {
              setResumeData(undefined);
              setResumeError(null);
              setTemplate(tpl);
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
            <EditorWithSetup initialAspect={initialAspect} template={template} resumeData={resumeData} />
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

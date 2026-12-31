"use client";

/**
 * useProjectAutosave: connects the open project to projectSaver.ts, which holds the saving rules.
 *
 * Media itself is never uploaded: only metadata is saved (positions, timing, layers) plus the names of the
 * media files, so a reopened project knows what to relink (see mediaHandleStore.ts). Blob URLs and File
 * objects are left out because neither survives a reload. Guests can edit everything; saving needs an account.
 */
import { createElement, useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import { useAppDetailsContext } from "../context/useAppContext";
import { useAuth } from "../context/useAuthContext";
import { migrateUntitledHandles } from "../utils/mediaHandleStore";
import { projectRoom } from "./useProjectRoom";
import { createProjectSaver, type SaveState } from "../utils/projectSaver";

export type AutosaveStatus = "signed-out" | SaveState["status"];
const CONFLICT_TOAST = "clipflow-project-conflict";

export function useProjectAutosave() {
  const { user, sessionExpired } = useAuth();
  const router = useRouter();
  const {
    clipsDetails, textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, generatedCanvasesDetails, audioDetails, clipEffects,
    layerOrder, selectedAspectRatio, totalTime, fps, videos, primaryVideoDimensions, resumedProjectId, setResumedProjectId, projectSaver, projectSavedAt,
  } = useAppDetailsContext();

  const saver = (projectSaver.current ??= createProjectSaver({ signedIn: false, snapshot: () => ({ aspectRatio: "", projectJson: {}, hasContent: false }), fetch: (path, init) => fetch(path, init), onCreated: () => {} }));
  const state = useSyncExternalStore(saver.subscribe, saver.get, saver.get);
  // The saver always works with what this render shows.
  Object.assign(saver.ports, {
    signedIn: !!user,
    snapshot: () => ({
      aspectRatio: selectedAspectRatio,
      hasContent: [clipsDetails, textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, generatedCanvasesDetails].some((l) => l.length > 0),
      projectJson: {
        clips: clipsDetails.map(({ src: _src, ...rest }) => rest), texts: textsDetails, images: imagesDetails.map(({ src: _src, image: _image, ...rest }) => rest),
        blurs: blursDetails, shapes: shapesDetails, brushes: brushesDetails, generatedCanvases: generatedCanvasesDetails, audio: audioDetails, clipEffects, layerOrder,
        aspectRatio: selectedAspectRatio, totalTime, primaryVideoDimensions, fps, mediaNames: videos.map((v) => v.name),
      },
    }),
    onCreated: async (id: string) => {
      await migrateUntitledHandles(id, [...clipsDetails.map((c) => c.sourceFileName ?? ""), ...imagesDetails.map((i) => i.sourceFileName ?? ""), ...videos.map((v) => v.video.name)]);
      setResumedProjectId(id); router.replace(`/editor?project=${id}`, { scroll: false });
    },
    onLimit: () => { if (user) void projectRoom.later(user.id); },
    onSignedOut: () => { sessionExpired(); toast.warn("You were signed out. Sign in again to keep saving; your work is still here.", { toastId: "clipflow-signed-out", autoClose: false }); },
    onGone: () => { toast.info("This project was deleted somewhere else. Your open copy is saved as a new project."); },
    onConflict: () => {
      const button = (label: string, onClick: () => void) => createElement("button", { onClick, className: "mt-2 mr-3 font-bold underline" }, label);
      toast.warn(createElement("div", null, "This project was changed in another tab or on another device. Saving is paused so nothing is overwritten.", createElement("div", null,
        button("Keep this version", () => { toast.dismiss(CONFLICT_TOAST); void saver.keepMine(); }), button("Load the other one", () => { saver.close(); window.location.reload(); }))), { toastId: CONFLICT_TOAST, autoClose: false, closeOnClick: false, closeButton: false });
    },
  });

  // Runs in the render that shows the opened project, so its content counts as saved.
  useEffect(() => { if (resumedProjectId) saver.opened(resumedProjectId, projectSavedAt.current); }, [saver, resumedProjectId, projectSavedAt]);
  // Signed in (again): what a guest or an ended session made is saved right away.
  useEffect(() => { if (user) void saver.save(); }, [saver, user]);
  useEffect(() => {
    saver.changed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saver, clipsDetails, textsDetails, imagesDetails, blursDetails, shapesDetails, brushesDetails, generatedCanvasesDetails, audioDetails, clipEffects, layerOrder, selectedAspectRatio, totalTime, user]);

  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => { if (saver.leaving(navigator.onLine)) { e.preventDefault(); e.returnValue = ""; } };
    // Phones often end a tab without "beforeunload"; being hidden is the last sure sign.
    const onHide = () => { if (document.visibilityState === "hidden") void saver.save(); };
    const onSlotFreed = () => saver.slotFreed();
    window.addEventListener("beforeunload", onLeave); document.addEventListener("visibilitychange", onHide); window.addEventListener("clipflow:project-slot-freed", onSlotFreed);
    return () => { window.removeEventListener("beforeunload", onLeave); document.removeEventListener("visibilitychange", onHide); window.removeEventListener("clipflow:project-slot-freed", onSlotFreed); };
  }, [saver]);

  return { projectId: state.projectId, status: (user ? state.status : "signed-out") as AutosaveStatus, saveNow: saver.save, errorMessage: state.error, limitReached: state.limitReached,
    /** The user asks for the choice again. */ makeRoom: () => { if (user) void projectRoom.later(user.id, true); } };
}

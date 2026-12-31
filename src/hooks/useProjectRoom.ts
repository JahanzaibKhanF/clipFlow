"use client";

import { useCallback } from "react";
import { useAppDetailsContext } from "../context/useAppContext";
import { useAuth } from "../context/useAuthContext";
import { deleteBgRemovedForProject } from "../utils/bgRemovedStore";
import { forgetProject } from "../utils/projectLocalStore";
import { createProjectRoom } from "../utils/projectRoom";

export const projectRoom = createProjectRoom({
  fetch: (path, init) => fetch(path, { ...init, signal: AbortSignal.timeout(15000) }),
  forget: (id) => { void deleteBgRemovedForProject(id); return forgetProject(id); },
  onRoom: () => { window.dispatchEvent(new Event("clipflow:project-slot-freed")); },
});

/** Asked before AI work starts: is there room to save it? True: go on. Saved projects and guests are never stopped. */
export function useRoomForWork(): () => Promise<boolean> {
  const { projectSaver, resumedProjectId } = useAppDetailsContext(), owner = useAuth().user?.id;
  return useCallback(async () => !owner || !!resumedProjectId || !!projectSaver.current?.get().projectId || projectRoom.before(owner), [owner, resumedProjectId, projectSaver]);
}

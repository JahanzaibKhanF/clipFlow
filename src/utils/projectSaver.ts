/**
 * The rules for saving a project, without React or DOM code so they can be tested. One saver lives as long
 * as the open project. What it guarantees: an edit made while a save runs is saved afterwards, a failed save
 * is tried again, an emptied project is saved as empty, and leaving the page never loses work silently.
 */
export type SaveStatus = "idle" | "unsaved" | "saving" | "saved" | "error";
export type SaveSnapshot = { aspectRatio: string; projectJson: Record<string, unknown>; hasContent: boolean };
export type SaveState = { status: SaveStatus; error: string | null; limitReached: boolean; projectId: string | null };
type Reply = { ok: boolean; status: number; json(): Promise<any> };
export type SavePorts = {
  signedIn: boolean;
  snapshot(): SaveSnapshot;
  fetch(path: string, init: { method: string; headers: Record<string, string>; body: string; keepalive?: boolean; signal?: AbortSignal }): Promise<Reply>;
  /** A new project got its id. */ onCreated(id: string): void | Promise<void>;
  onLimit?(message: string): void;
  /** The session is over; the edits stay on screen. */ onSignedOut?(): void;
  /** The project was deleted elsewhere: the open copy is saved as a new one. */ onGone?(): void;
  /** Another tab or device saved a newer version. */ onConflict?(): void;
};
export const SAVE_AFTER_MS = 4000, RETRY_AFTER_MS = 20000;
/** Browsers refuse larger requests while a page closes (64 KiB). */
const KEEPALIVE_BYTES = 60000;

export function createProjectSaver(ports: SavePorts) {
  let state: SaveState = { status: "idle", error: null, limitReached: false, projectId: null };
  const listeners = new Set<() => void>(), set = (next: Partial<SaveState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
  let savedKey: string | null = null, updatedAt: string | null = null, running: Promise<boolean> | null = null, timer: ReturnType<typeof setTimeout> | undefined, conflict = false, closed = false;
  const read = () => {
    const now = ports.snapshot(), { fps: _fps, mediaNames: _names, ...rest } = now.projectJson; // found out after opening, not edited
    return { ...now, key: JSON.stringify([now.aspectRatio, rest]) };
  };
  const dirty = () => { const now = read(); return now.key !== savedKey && (!!state.projectId || now.hasContent); };
  const schedule = (ms: number) => { clearTimeout(timer); if (!closed) timer = setTimeout(() => { void save(); }, ms); };
  const request = (now: SaveSnapshot, base: string | null) => {
    const id = state.projectId, body = JSON.stringify({ aspectRatio: now.aspectRatio, projectJson: now.projectJson, ...(id ? (base ? { baseUpdatedAt: base } : {}) : { name: "Untitled project" }) });
    return { path: id ? `/api/projects/${id}` : "/api/projects", init: { method: id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body } };
  };

  async function once(): Promise<boolean> {
    const now = read();
    if (now.key === savedKey) { set({ status: "saved", error: null }); return true; }
    if (!state.projectId && !now.hasContent) return true;
    set({ status: "saving" });
    try {
      const { path, init } = request(now, updatedAt), res = await ports.fetch(path, { ...init, signal: AbortSignal.timeout(30000) }), data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = data.error ?? "Could not save the project.";
        if (res.status === 401) { set({ status: "error", error: "You were signed out. Sign in again to save." }); ports.onSignedOut?.(); return false; }
        if (res.status === 403) { set({ status: "error", error: message, limitReached: true }); ports.onLimit?.(message); return false; }
        if (res.status === 409) { conflict = true; set({ status: "error", error: message }); ports.onConflict?.(); return false; }
        if (res.status === 404 && state.projectId) { savedKey = updatedAt = null; set({ projectId: null }); ports.onGone?.(); return await once(); }
        throw new Error(message);
      }
      savedKey = now.key; updatedAt = data.project?.updated_at ?? null;
      if (!state.projectId) { set({ projectId: data.project.id }); await ports.onCreated(data.project.id); }
      if (dirty()) { set({ status: "unsaved", error: null, limitReached: false }); schedule(SAVE_AFTER_MS); }
      else set({ status: "saved", error: null, limitReached: false });
      return true;
    } catch (err) {
      console.error("[projectSaver]", err);
      set({ status: "error", error: (err as Error).name === "TimeoutError" ? "Saving took too long. Trying again soon." : (err as Error).message }); schedule(RETRY_AFTER_MS);
      return false;
    }
  }
  /** Saves now. When a save is already running, what changed since it began is saved right after it. */
  async function save(): Promise<boolean> {
    clearTimeout(timer);
    if (closed || conflict || !ports.signedIn) return !dirty();
    if (running) return (await running) && (dirty() ? save() : true);
    running = once().finally(() => { running = null; });
    return running;
  }

  return {
    ports,
    get: () => state,
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    /** A saved project was opened, and the editor now shows it. */
    opened: (id: string, savedAt: string | null) => { if (state.projectId === id) return; updatedAt = savedAt; savedKey = read().key; set({ projectId: id }); },
    changed: () => {
      if (closed || conflict || !ports.signedIn) return;
      if (state.status === "saved" || state.status === "idle") { if (!dirty()) return; set({ status: "unsaved" }); }
      if (!running) schedule(state.status === "error" ? RETRY_AFTER_MS : SAVE_AFTER_MS);
    },
    save, dirty,
    /** A project was deleted, so there may be room for this one. */
    slotFreed: () => { if (state.limitReached && !state.projectId) { set({ limitReached: false }); void save(); } },
    /** The answer to a conflict: overwrite the other version with this one. */
    keepMine: () => { conflict = false; updatedAt = null; return save(); },
    /** The page closes. True: the browser should ask first, because something would be lost. */
    leaving: (online = true): boolean => {
      if (closed || !dirty()) return false;
      const now = read();
      if (!ports.signedIn || conflict || !state.projectId || !online) return true;
      const { path, init } = request(now, running ? null : updatedAt);
      if (new Blob([init.body]).size > KEEPALIVE_BYTES) return true;
      ports.fetch(path, { ...init, keepalive: true }).then(async (res) => { if (res.ok) { savedKey = now.key; updatedAt = (await res.json()).project?.updated_at ?? null; } }).catch(() => { /* the page is gone, or the next save reports it */ });
      return false;
    },
    /** Nothing is saved any more: the project was deleted, or the user chose to leave it. */
    close: () => { closed = true; clearTimeout(timer); },
    pause: () => clearTimeout(timer),
  };
}
export type ProjectSaver = ReturnType<typeof createProjectSaver>;

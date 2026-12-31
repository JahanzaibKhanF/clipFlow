/**
 * Room for a new project. An account can keep only a few; this asks what to do when they are all used: before AI work
 * starts, and again if saving is refused later. The rules only, without React or DOM code, so they can be tested.
 * Nothing is ever deleted here that the user did not pick and confirm.
 */
export type RoomProject = { id: string; name: string; aspect_ratio: string; updated_at: string; thumbnail_url?: string | null };
export type RoomState = {
  /** `before`: work is about to start. `later`: work is open that could not be saved. */
  asking: "before" | "later" | null;
  projects: RoomProject[]; limit: number; loading: boolean; deleting: string | null; error: string;
};
type Reply = { ok: boolean; status: number; json(): Promise<any> };
export type RoomPorts = {
  fetch(path: string, init?: { method: string }): Promise<Reply>;
  /** What this browser kept of a deleted project. */ forget?(id: string): unknown;
  /** There is room again: save what is open. */ onRoom?(): void;
};
const CLOSED: RoomState = { asking: null, projects: [], limit: 0, loading: false, deleting: null, error: "" };

export function createProjectRoom(ports: RoomPorts) {
  let state = CLOSED, declinedBy = "", owner = "", waiting: Promise<boolean> | null = null, answer: ((goOn: boolean) => void) | null = null;
  const listeners = new Set<() => void>(), set = (next: Partial<RoomState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
  const full = () => state.limit > 0 && state.projects.length >= state.limit;
  /** False: the list could not be read. */
  async function load(): Promise<boolean> {
    try {
      const res = await ports.fetch("/api/projects"), data = await res.json();
      if (!res.ok || !Array.isArray(data.projects)) return false;
      set({ projects: data.projects, limit: typeof data.limit === "number" ? data.limit : 0 }); return true;
    } catch { return false; }
  }
  const finish = (goOn: boolean) => { set(CLOSED); const done = answer; answer = null; done?.(goOn); };

  /** Reads the list for an open dialog. */
  async function reload(): Promise<void> {
    set({ loading: true, error: "" });
    const read = await load();
    if (!state.asking) return;
    set({ loading: false, ...(read ? {} : { error: "Your projects could not be loaded. Your work is still open here." }) });
    // Room was made somewhere else in the meantime.
    if (read && !full()) { finish(true); ports.onRoom?.(); }
  }

  return {
    ports,
    get: () => state,
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    /** Before work starts in a project that is not saved yet. True: go on. A list that cannot be read never stops the work. */
    before(user: string): Promise<boolean> {
      if (waiting) return waiting;
      if (state.asking || declinedBy === user) return Promise.resolve(true);
      owner = user;
      waiting = (async () => {
        if (!await load() || !full() || state.asking) return true;
        const decided = new Promise<boolean>((done) => { answer = done; });
        set({ asking: "before", error: "" }); return decided;
      })().finally(() => { waiting = null; });
      return waiting;
    },
    /** Saving was refused. Asked once; afterwards only when the user opens it (`again`). */
    async later(user: string, again = false): Promise<void> {
      if (state.asking || (declinedBy === user && !again)) return;
      owner = user; set({ asking: "later" }); await reload();
    },
    reload,
    /** Deletes the one project the user picked and confirmed. */
    async remove(id: string): Promise<void> {
      if (!state.asking || state.deleting || !state.projects.some((p) => p.id === id)) return;
      set({ deleting: id, error: "" });
      try {
        const res = await ports.fetch(`/api/projects/${id}`, { method: "DELETE" });
        if (!res.ok && res.status !== 404) throw new Error(); // 404: it is gone already
        try { await ports.forget?.(id); } catch { /* only small copies in this browser */ }
        set({ deleting: null, projects: state.projects.filter((p) => p.id !== id) });
        if (!full()) { declinedBy = ""; finish(true); ports.onRoom?.(); }
      } catch { set({ deleting: null, error: "This project could not be deleted. Nothing was changed. Try again." }); }
    },
    /** Go on without saving; the work stays open, and the header offers this choice again. */
    decline: () => { if (state.asking && !state.deleting) { declinedBy = owner; finish(true); } },
    /** Do not start the work now. */
    cancel: () => { if (state.asking === "before" && !state.deleting) finish(false); },
  };
}
export type ProjectRoom = ReturnType<typeof createProjectRoom>;

"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { toast } from "react-toastify";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
  /** ISO timestamp — present from /api/auth/me, login and signup. */
  createdAt?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  signup: (email: string, password: string, displayName?: string) => Promise<boolean>;
  login: (email: string, password: string) => Promise<boolean>;
  /** False: the server could not be reached and the session still exists. */
  logout: () => Promise<boolean>;
  /** The server no longer knows this session. */
  sessionExpired: () => void;
  clearError: () => void;
  authModalOpen: boolean;
  authModalReason: string | null;
  authModalMode: "login" | "signup";
  /** `mode` picks which tab the modal opens on — e.g. a dedicated "Sign up" entry point. */
  promptLogin: (reason?: string, mode?: "login" | "signup") => void;
  closeAuthModal: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** A free database that was asleep needs a few seconds to wake up: ask again this often and this long before saying anything. */
const WAKE_PAUSE_MS = 1500, WAKE_MS = 12000;
const SESSION_TOAST = "clipflow-session", OTHER_ACCOUNT_TOAST = "clipflow-other-account";
const OFFLINE = "Could not reach the server. Check your connection and try again.";

async function parseJsonSafe(res: Response) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalReason, setAuthModalReason] = useState<string | null>(null);
  const [authModalMode, setAuthModalMode] = useState<"login" | "signup">("login");

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    // Check the session in the background while the project picker is usable. Slow answers are cut off so
    // that starting a project cannot hang. A failed check does not mean "signed out": tell the user, and
    // ask again until there is an answer, because without it nothing is saved. The first seconds are quiet.
    const began = Date.now(); let told = false;
    const check = async (attempt: number) => {
      let waking = false;
      const own = controller = new AbortController(), bound = setTimeout(() => own.abort(), told ? 20000 : Math.max(2000, began + WAKE_MS - Date.now()));
      try {
        const res = await fetch("/api/auth/me", { signal: own.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await parseJsonSafe(res);
        if (cancelled) return;
        setUser((now) => now ?? data.user ?? null);
        toast.dismiss(SESSION_TOAST);
      } catch {
        if (cancelled) return;
        const quiet = Date.now() - began + WAKE_PAUSE_MS < WAKE_MS;
        if (quiet) { waking = true; timer = setTimeout(() => check(attempt), WAKE_PAUSE_MS); return; }
        if (!told) toast.warn("Could not check your sign-in. You are working as a guest until it works again.", { toastId: SESSION_TOAST, autoClose: false });
        told = true;
        timer = setTimeout(() => check(attempt + 1), Math.min(30000, 5000 * (attempt + 1)));
      } finally {
        clearTimeout(bound);
        if (!cancelled && !waking) setLoading(false);
      }
    };
    void check(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);

  // Somebody may have signed in or out in another tab: look again when this one comes to the front. Only the
  // account changes, the open project is not reloaded. `latest` drops answers that are older than a change made here.
  const latest = useRef<{ user: AuthUser | null; lastId: string | null }>({ user, lastId: null });
  if (latest.current.user !== user) latest.current = { user, lastId: user?.id ?? latest.current.lastId };
  useEffect(() => {
    let checking = false;
    const look = async () => {
      if (checking || document.visibilityState === "hidden") return;
      checking = true;
      const before = latest.current;
      try {
        const res = await fetch("/api/auth/me", { signal: AbortSignal.timeout(20000) });
        if (!res.ok) return;
        const found = ((await res.json()).user ?? null) as AuthUser | null;
        if (latest.current !== before) return;
        if (found && before.lastId && found.id !== before.lastId) {
          // The open project belongs to the first account: never save it into the other one.
          setUser(null);
          toast.dismiss(SESSION_TOAST);
          toast.warn("Another account is signed in now. This tab no longer saves. Reload it to use that account.", { toastId: OTHER_ACCOUNT_TOAST, autoClose: false });
        } else if (found && !before.user) {
          setUser(found);
          setAuthModalOpen(false);
          toast.dismiss(SESSION_TOAST);
          toast.dismiss(OTHER_ACCOUNT_TOAST);
        } else if (!found && before.user) {
          setUser(null);
          toast.info("You were signed out in another tab. Your work here is still open; sign in to keep saving.", { toastId: SESSION_TOAST, autoClose: false });
        }
      } catch {
        // Not reachable right now: nothing changes.
      } finally {
        checking = false;
      }
    };
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => { window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, []);

  const signup = useCallback(async (email: string, password: string, displayName?: string) => {
    setError(null);
    const res = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, displayName }),
    }).catch(() => null);
    if (!res) { setError(OFFLINE); return false; }
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      setError(data.error ?? "Could not create account.");
      return false;
    }
    setUser(data.user);
    setAuthModalOpen(false);
    return true;
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    }).catch(() => null);
    if (!res) { setError(OFFLINE); return false; }
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      setError(data.error ?? "Could not sign in.");
      return false;
    }
    setUser(data.user);
    setAuthModalOpen(false);
    return true;
  }, []);

  const logout = useCallback(async () => {
    const res = await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    if (!res?.ok) { toast.error("Could not sign you out. Check your connection and try again."); return false; }
    setUser(null);
    return true;
  }, []);
  const sessionExpired = useCallback(() => setUser(null), []);

  const clearError = useCallback(() => setError(null), []);

  const promptLogin = useCallback((reason?: string, mode?: "login" | "signup") => {
    setError(null);
    setAuthModalReason(reason ?? null);
    setAuthModalMode(mode ?? "login");
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
    setAuthModalReason(null);
    setError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user, loading, error, signup, login, logout, sessionExpired, clearError,
        authModalOpen, authModalReason, authModalMode, promptLogin, closeAuthModal,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}

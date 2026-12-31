"use client";

/**
 * StartupScreen: one prompt box first, then your projects, then templates.
 * The prompt box is there only where the AI answers (development, on this computer);
 * "Empty project" leads to a second step that asks for the shape.
 */
import { useEffect, useRef, useState, MouseEvent } from "react";
import { AspectRatio } from "../../types/types";
import { TEMPLATES, Template } from "../../utils/templates";
import { deleteBgRemovedForProject } from "../../utils/bgRemovedStore";
import { loadStart } from "../../utils/startDraft";
import { forgetGoneProjects, forgetProject } from "../../utils/projectLocalStore";
import { readPendingHandoff } from "../../utils/ai/generatedCanvasHandoff";
import { useAuth } from "../../context/useAuthContext";
import { useTheme } from "../../hooks/useTheme";
import { aiAvailable } from "../../utils/editorView";
import { useFileDrop } from "../../hooks/useFileDrop";
import { useProjectPictures } from "../../hooks/useProjectPictures";
import { pickMediaFiles, type PickedMediaFile } from "../../utils/pickMediaFiles";
import Button from "../ui/Button";
import {
  ArrowLeft, Film, Moon, Plus, Sun, RefreshCw, Trash2, X,
} from "@/utils/icons";

const RATIOS: {
  key: AspectRatio; label: string; sub: string;
  w: number; h: number;
}[] = [
  { key: "original",   label: "Original",   sub: "Matches your video — adapts automatically", w: 44, h: 30 },
  { key: "16:9",       label: "16:9",       sub: "YouTube, landscape", w: 44, h: 25 },
  { key: "9:16",       label: "9:16",       sub: "Reels / Shorts", w: 25, h: 44 },
  { key: "1:1",        label: "1:1",        sub: "Square", w: 36, h: 36 },
  { key: "4:5",        label: "4:5",        sub: "Instagram portrait", w: 29, h: 36 },
  { key: "3:4",        label: "3:4",        sub: "Camera native", w: 27, h: 36 },
  { key: "ytshorts",   label: "YT Shorts",  sub: "YouTube Shorts", w: 25, h: 44 },
  { key: "instareels", label: "Reels",      sub: "Instagram Reels", w: 25, h: 44 },
  { key: "tiktok",     label: "TikTok",     sub: "TikTok", w: 25, h: 44 },
  { key: "xfeeds",     label: "X Feeds",    sub: "Twitter / X", w: 44, h: 33 },
];

interface RecentProject {
  id: string;
  name: string;
  aspect_ratio: string;
  thumbnail_url: string | null;
  updated_at: string;
}

interface Props {
  onStart: (aspectRatio: AspectRatio, template?: Template, prompt?: string, files?: PickedMediaFile[]) => void;
  onResumeProject: (projectId: string) => void;
  resuming: boolean;
  resumeError: string | null;
}

type Step = "home" | "ratio";
type Start = { ratio: AspectRatio; tpl?: Template; prompt?: string; files?: PickedMediaFile[] };
/** Shapes for a video that starts with a prompt; every other one is behind "Empty project". */
const PROMPT_SHAPES: { key: AspectRatio; label: string }[] = [{ key: "16:9", label: "Wide" }, { key: "9:16", label: "Tall" }, { key: "1:1", label: "Square" }];
const FIRST_PROJECTS = 6;

export default function StartupScreen({ onStart, onResumeProject, resuming, resumeError }: Props) {
  const { user, loading: checkingSession, promptLogin, logout, authModalOpen } = useAuth();
  const { theme, toggleTheme, mounted } = useTheme();
  const [step, setStep] = useState<Step>("home");
  // The server cannot know whether the AI is there, so the box appears after the first render.
  const [canAsk, setCanAsk] = useState(false);
  useEffect(() => { setCanAsk(aiAvailable()); }, []);
  const [prompt, setPrompt] = useState("");
  const [files, setFiles] = useState<PickedMediaFile[]>([]);
  const [shape, setShape] = useState<AspectRatio>("16:9");
  const owner = user?.id ?? "";
  useEffect(() => {
    if (checkingSession) return;
    let current = true;
    void loadStart(owner).then((draft) => {
      if (!current || !draft) return;
      setPrompt((now) => now || draft.text); setFiles((now) => (now.length ? now : draft.files)); setShape(draft.shape);
    });
    return () => { current = false; };
  }, [checkingSession, owner]);
  const [allProjects, setAllProjects] = useState(false);
  const [selAspect, setSelAspect] = useState<AspectRatio | null>(null);
  const [closing, setClosing] = useState(false);
  // Read in an effect, not during render: sessionStorage doesn't exist on the server.
  const [graphicWaiting, setGraphicWaiting] = useState(false);
  useEffect(() => { setGraphicWaiting(readPendingHandoff() !== null); }, []);

  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const pictures = useProjectPictures(recentProjects);
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDeleteProject = async (e: MouseEvent, projectId: string) => {
    e.stopPropagation(); // don't also trigger the card's onResumeProject click
    if (!confirm("Delete this project? This can't be undone.")) return;
    setDeletingId(projectId);
    try {
      const res = await fetch(`/api/projects/${projectId}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Could not delete that project.");
      }
      void deleteBgRemovedForProject(projectId); await forgetProject(projectId);
      setRecentProjects((prev) => prev.filter((p) => p.id !== projectId));
    } catch (err) {
      setRecentError((err as Error).message);
    } finally {
      setDeletingId(null);
    }
  };

  useEffect(() => {
    // Signed out: the list belongs to somebody else now.
    if (!user) { setRecentProjects([]); return; }
    setLoadingRecent(true);
    setRecentError(null);
    fetch("/api/projects")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Could not load your projects.");
        setRecentProjects(data.projects ?? []);
        // A full answer (50) may leave older projects out.
        if (data.projects?.length < 50) void forgetGoneProjects(user.id, data.projects.map((p: RecentProject) => p.id));
      })
      .catch((err) => setRecentError((err as Error).message))
      .finally(() => setLoadingRecent(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // ── Guest → "sign in so your work is saved" prompt ──────────────────────
  // Before a signed-out person enters a fresh project (blank or a template),
  // ask them to sign in / create an account once — projects only autosave
  // when signed in. It's not a wall: the auth modal has a "Continue as guest"
  // button, and either way we proceed into the editor as soon as it closes.
  // Only nags once per browser session.
  const [pendingStart, setPendingStart] = useState<Start | null>(null);
  const sawAuthModal = useRef(false);
  const [waitingStart, setWaitingStart] = useState<Start | null>(null);

  useEffect(() => {
    if (authModalOpen) { sawAuthModal.current = true; return; }
    if (sawAuthModal.current && pendingStart) {
      sawAuthModal.current = false;
      const p = pendingStart;
      setPendingStart(null);
      setClosing(true);
      setTimeout(() => onStart(p.ratio, p.tpl, p.prompt, p.files), 250);
    }
  }, [authModalOpen, pendingStart, onStart]);

  const beginStart = (ratio: AspectRatio, tpl?: Template, prompt?: string, files?: PickedMediaFile[]) => {
    if (checkingSession) {
      setWaitingStart({ ratio, tpl, prompt, files });
      return;
    }
    let alreadyAsked = false;
    try { alreadyAsked = sessionStorage.getItem("clipflow-guest-start-ack") === "1"; } catch {}

    if (!user && !alreadyAsked) {
      try { sessionStorage.setItem("clipflow-guest-start-ack", "1"); } catch {}
      setPendingStart({ ratio, tpl, prompt, files });
      promptLogin(
        tpl
          ? "Sign in to save “" + tpl.name + "” — your edits autosave as you work. Prefer not to? Continue as a guest, but this project won't be saved when you leave."
          : "Sign in to save your project — your edits autosave as you work. Prefer not to? Continue as a guest, but this project won't be saved when you leave."
      );
      return;
    }

    setClosing(true);
    setTimeout(() => onStart(ratio, tpl, prompt, files), 250);
  };

  useEffect(() => {
    if (checkingSession || !waitingStart) return;
    setWaitingStart(null);
    beginStart(waitingStart.ratio, waitingStart.tpl, waitingStart.prompt, waitingStart.files);
    // Resume the choice only once the session check has finished.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkingSession, waitingStart]);

  const goBlank = (ratio: AspectRatio) => beginStart(ratio);
  const goTemplate = (tpl: Template) => beginStart(tpl.aspectRatio, tpl);

  const goPrompt = () => { const said = prompt.trim(); if (said || files.length) beginStart(shape, undefined, said, files); };
  const addFiles = (more: PickedMediaFile[]) => setFiles((now) => [...now, ...more.filter((m) => !now.some((f) => f.file.name === m.file.name))]);
  const over = useFileDrop(addFiles, canAsk && step === "home" && !closing);
  const shown = allProjects ? recentProjects : recentProjects.slice(0, FIRST_PROJECTS);
  const card = "relative aspect-video w-full overflow-hidden rounded-xl bg-studio-raised transition-opacity group-hover:opacity-85";

  return (
    <div className={`startup-overlay${closing ? " closing" : ""}`}>
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-10 self-start sm:gap-14">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-signal text-signal-ink">
              <svg viewBox="0 0 22 22" fill="none" className="h-[18px] w-[18px]" aria-hidden="true">
                <rect x="2" y="5" width="18" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
                <path d="M9 8.5l5 2.5-5 2.5V8.5z" fill="currentColor" />
              </svg>
            </span>
            <span className="font-display text-lg font-bold">ClipFlow</span>
          </div>
          <div className="flex items-center gap-1.5">
            {mounted && <Button variant="ghost" onClick={toggleTheme} className="w-9 px-0" aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} icon={theme === "dark" ? <Sun size={16} /> : <Moon size={16} />} />}
            {checkingSession ? (
              <span role="status" className="text-[13px] text-ink-muted">Checking your session…</span>
            ) : user ? (
              <Button variant="ghost" onClick={logout} title={user.email} className="text-[15px]">Sign out</Button>
            ) : (
              <>
                <Button variant="ghost" onClick={() => promptLogin(undefined, "login")} className="text-[15px]">Sign in</Button>
                <Button onClick={() => promptLogin(undefined, "signup")} className="text-[15px]">Sign up</Button>
              </>
            )}
          </div>
        </header>

        {waitingStart && <p role="status" className="fixed inset-x-0 bottom-6 z-10 text-center text-[15px] text-ink-secondary">Checking your session before opening your project…</p>}

        {step === "home" ? (
          <>
            <section aria-labelledby="start-title" className="mx-auto w-full max-w-[680px]">
              <h1 id="start-title" className="mb-5 text-center text-[28px] font-bold leading-tight sm:text-[38px]">What do you want to make?</h1>
              {graphicWaiting && <p role="status" className="mb-4 text-center text-[15px] text-ink-secondary">Your graphic will be added when you create or open a project.</p>}
              {canAsk && (
                <form onSubmit={(e) => { e.preventDefault(); goPrompt(); }}>
                  <div className={`flex flex-col gap-2 rounded-2xl bg-studio-raised p-2.5 focus-within:ring-2 focus-within:ring-signal ${over ? "ring-2 ring-signal" : ""}`}>
                    <label htmlFor="start-prompt" className="sr-only">Describe your video</label>
                    <textarea id="start-prompt" rows={3} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)}
                      placeholder="A cat running, with the title Hello"
                      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); goPrompt(); } }}
                      className="resize-none bg-transparent px-2 py-1.5 text-base text-ink-primary placeholder:text-ink-muted focus:outline-none focus-visible:shadow-none" />
                    {files.length > 0 && <ul aria-label="Your files" className="flex flex-wrap gap-1.5 px-1">
                      {files.map(({ file }) => <li key={file.name} className="flex max-w-full items-center gap-1 rounded-lg bg-studio-hover pl-2.5 text-[13px] text-ink-secondary">
                        <span className="truncate">{file.name}</span>
                        <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles((now) => now.filter((f) => f.file !== file))} className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg hover:text-ink-primary"><X size={13} /></button>
                      </li>)}
                    </ul>}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1">
                      <Button type="button" variant="ghost" onClick={() => void pickMediaFiles().then(addFiles)} className="h-9 w-9 flex-shrink-0 px-0" aria-label="Add photos, videos or music" title="Add photos, videos or music" icon={<Plus size={17} />} />
                      <div role="radiogroup" aria-label="Shape of the video" className="flex gap-1">
                        {PROMPT_SHAPES.map((r) => (
                          <button key={r.key} type="button" role="radio" aria-checked={shape === r.key} title={r.key} onClick={() => setShape(r.key)}
                            className={`h-9 rounded-lg px-3 text-[15px] ${shape === r.key ? "bg-studio-hover font-semibold text-ink-primary" : "text-ink-muted hover:text-ink-primary"}`}>
                            {r.label}
                          </button>
                        ))}
                      </div>
                      </div>
                      <Button type="submit" variant="primary" disabled={!prompt.trim() && !files.length} className="h-10 px-5 text-[15px]">Start</Button>
                    </div>
                  </div>
                </form>
              )}
              <div className="mt-4 flex justify-center">
                <Button variant={canAsk ? "ghost" : "primary"} onClick={() => setStep("ratio")} icon={<Plus size={16} />} className="h-10 text-[15px]">Empty project</Button>
              </div>
            </section>

            {(user || resumeError) && (
              <section aria-labelledby="your-projects">
                <h2 id="your-projects" className="mb-3 text-lg font-semibold">Your projects</h2>
                {resumeError && <p role="alert" className="mb-3 text-[15px] text-danger">{resumeError}</p>}
                {loadingRecent ? (
                  <p role="status" className="flex items-center gap-2 text-[15px] text-ink-muted"><RefreshCw size={15} className="animate-spin" /> Loading your projects…</p>
                ) : recentError ? (
                  <p role="alert" className="text-[15px] text-danger">{recentError}</p>
                ) : user && recentProjects.length === 0 ? (
                  <p className="text-[15px] text-ink-muted">Nothing here yet. Your work is saved while you edit.</p>
                ) : (
                  <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 sm:gap-x-4">
                    {shown.map((p) => (
                      <li key={p.id} className="group relative">
                        <button onClick={() => onResumeProject(p.id)} disabled={resuming} className="block w-full text-left disabled:cursor-wait disabled:opacity-50">
                          <span className={`${card} flex items-center justify-center`}>
                            {pictures[p.id] || p.thumbnail_url
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img src={pictures[p.id] || p.thumbnail_url!} alt="" className="absolute inset-0 h-full w-full object-cover" />
                              : <Film size={22} className="text-ink-faint" />}
                          </span>
                          <span className="mt-2 block truncate text-[15px] font-medium text-ink-primary">{p.name}</span>
                          <span className="block text-[13px] text-ink-muted">{p.aspect_ratio} · {new Date(p.updated_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                        </button>
                        <button onClick={(e) => handleDeleteProject(e, p.id)} disabled={deletingId === p.id} title="Delete project"
                          className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition-opacity hover:bg-danger focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-60 [@media(hover:none)]:opacity-100">
                          {deletingId === p.id ? <RefreshCw size={14} className="animate-spin" /> : <Trash2 size={14} />}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {recentProjects.length > FIRST_PROJECTS && <Button variant="ghost" onClick={() => setAllProjects((v) => !v)} className="mt-3 text-[15px]">{allProjects ? "Show fewer" : `Show all ${recentProjects.length}`}</Button>}
              </section>
            )}

            <section aria-labelledby="templates" className="pb-6">
              <h2 id="templates" className="mb-3 text-lg font-semibold">Templates</h2>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 sm:gap-x-4">
                {TEMPLATES.map((tpl) => (
                  <li key={tpl.id}>
                    <button onClick={() => goTemplate(tpl)} title={tpl.description} className="group block w-full text-left">
                      <span className={`${card} block`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {tpl.coverImage && <img src={tpl.coverImage} alt="" className="absolute inset-0 h-full w-full object-cover" />}
                      </span>
                      <span className="mt-2 block truncate text-[15px] font-medium text-ink-primary">{tpl.name}</span>
                      <span className="block text-[13px] text-ink-muted">{tpl.aspectRatio} · {tpl.needsVideo ? "needs your video" : "ready to edit"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : (
          <section aria-labelledby="shape-title" className="mx-auto w-full max-w-[680px] pb-6">
            <Button variant="ghost" onClick={() => { setStep("home"); setSelAspect(null); }} icon={<ArrowLeft size={16} />} className="-ml-3 mb-3 text-[15px]">Back</Button>
            <h1 id="shape-title" className="mb-1 text-[24px] font-bold sm:text-[28px]">Choose a shape for your video</h1>
            <p className="mb-6 text-[15px] text-ink-muted">You cannot change it later. Original takes the shape of the first video you add.</p>
            <div className="mb-8 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {RATIOS.map((r) => (
                <button key={r.key} onClick={() => setSelAspect(r.key)} aria-pressed={selAspect === r.key}
                  className={`flex items-center gap-3 rounded-xl p-3 text-left transition-colors ${selAspect === r.key ? "bg-signal text-signal-ink" : "bg-studio-raised text-ink-primary hover:bg-studio-hover"}`}>
                  <span aria-hidden="true" className="flex w-9 flex-shrink-0 justify-center"><span className="block rounded-[3px] border-2 border-current" style={{ width: r.w * 0.7, height: r.h * 0.7 }} /></span>
                  <span className="min-w-0">
                    <span className="block text-[15px] font-semibold">{r.label}</span>
                    <span className="block text-[13px] opacity-80">{r.sub}</span>
                  </span>
                </button>
              ))}
            </div>
            <Button variant="primary" onClick={() => selAspect && goBlank(selAspect)} disabled={!selAspect} className="h-11 w-full px-6 text-[15px] sm:w-auto">Create Project</Button>
          </section>
        )}
      </div>
    </div>
  );
}

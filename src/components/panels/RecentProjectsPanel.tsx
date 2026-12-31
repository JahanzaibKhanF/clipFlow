"use client";

/**
 * RecentProjectsPanel — the in-editor equivalent of StartupScreen's Recent
 * tab. Added because once a project auto-resumes from the URL on refresh
 * (see ClipFlowApp.tsx), there's no path back to a "pick a different
 * project" screen from inside the editor at all — this closes that gap
 * without needing a literal "go home" button.
 *
 * Switching projects forces a full page navigation (not client-side state
 * swapping) — the editor's whole state tree is built around hydrating once
 * per mount (see EditorWithSetup in ClipFlowApp.tsx), so the simplest
 * correct way to move to a different project is a fresh load of it,
 * exactly like opening a bookmarked link.
 */
import { useEffect, useState, MouseEvent } from "react";
import { useAppDetailsContext } from "../../context/useAppContext";
import { useAuth } from "../../context/useAuthContext";
import { useProjectPictures } from "../../hooks/useProjectPictures";
import { deleteBgRemovedForProject } from "../../utils/bgRemovedStore";
import { forgetGoneProjects, forgetProject } from "../../utils/projectLocalStore";
import { Clock, Trash2, RefreshCw, FolderOpen, LogIn, Plus } from "@/utils/icons";
import { leaveProject } from "../../utils/startNewProject";
import { PanelShell, PanelHeader, PanelBody } from "../ui/Panel";
import EmptyState from "../ui/EmptyState";
import ExportedVideos from "./ExportedVideos";

interface RecentProject {
  id: string;
  name: string;
  aspect_ratio: string;
  updated_at: string;
  thumbnail_url?: string | null;
}

export default function RecentProjectsPanel() {
  const { resumedProjectId, projectSaver } = useAppDetailsContext();
  const { user, promptLogin } = useAuth();
  const [projects, setProjects] = useState<RecentProject[]>([]);
  const pictures = useProjectPictures(projects);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    fetch("/api/projects")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Could not load your projects.");
        if (!cancelled) setProjects(data.projects ?? []);
        // A full answer (50) may leave older projects out.
        if (data.projects?.length < 50) void forgetGoneProjects(user.id, data.projects.map((p: RecentProject) => p.id));
      })
      .catch((err) => { if (!cancelled) setError((err as Error).message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [user]);

  const switchToProject = (id: string) => {
    if (id === resumedProjectId) return; // already open
    // Full navigation on purpose — see the file-level comment above.
    void leaveProject(projectSaver.current, `/editor?project=${id}`);
  };

  const deleteProject = async (e: MouseEvent, id: string) => {
    e.stopPropagation();
    if (!confirm("Delete this project? This can't be undone.")) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Could not delete that project.");
      }
      void deleteBgRemovedForProject(id); await forgetProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
      // Deleted the project we're currently sitting in — nothing left to
      // show here, so go back to a clean start instead of a dead editor.
      if (id === resumedProjectId) { projectSaver.current?.close(); window.location.href = "/editor"; return; }
      // Freed a slot — let autosave retry now if it was blocked at the cap.
      window.dispatchEvent(new Event("clipflow:project-slot-freed"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <PanelShell>
      <PanelHeader
        icon={<Clock size={13} />}
        title="Projects"
        subtitle="Start a new one, switch, or delete"
      />
      <div className="px-3.5 py-2.5 border-b border-studio-border flex-shrink-0">
        <button
          onClick={() => leaveProject(projectSaver.current)}
          className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-meta font-bold text-signal-ink
            bg-signal
            hover:opacity-90 active:scale-[.98] transition-[opacity,transform] cursor-pointer"
        >
          <Plus size={14} strokeWidth={2.6} />
          New project
        </button>
      </div>

      <PanelBody className="p-2 flex flex-col gap-1.5">
        {!user ? (
          <EmptyState
            compact
            icon={<LogIn size={16} />}
            title="Sign in to save projects and see them here."
            hint={
              <button onClick={() => promptLogin()} className="font-bold text-signal hover:underline">
                Sign in
              </button>
            }
          />
        ) : loading ? (
          <div className="flex items-center justify-center py-10 text-ink-faint">
            <RefreshCw size={16} className="animate-spin" />
          </div>
        ) : error ? (
          <div className="text-[13px] text-danger bg-danger/10 border border-danger/25 rounded-lg px-2.5 py-2 m-1">
            {error}
          </div>
        ) : projects.length === 0 ? (
          <EmptyState
            compact
            icon={<FolderOpen size={16} />}
            title="No saved projects yet"
            hint="This one saves automatically as you edit."
          />
        ) : (
          projects.map((p) => {
            const isCurrent = p.id === resumedProjectId;
            return (
              <button
                key={p.id}
                onClick={() => switchToProject(p.id)}
                disabled={isCurrent}
                className={`group flex items-center gap-2.5 p-2 rounded-lg text-left transition-colors ${
                  isCurrent ? "bg-signal/10 cursor-default" : "hover:bg-studio-hover cursor-pointer"
                }`}
              >
                <div className="w-10 h-10 rounded-md bg-studio-void border border-studio-border flex items-center justify-center flex-shrink-0 overflow-hidden">
                  {pictures[p.id] || p.thumbnail_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pictures[p.id] || p.thumbnail_url!} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <FolderOpen size={15} className="text-ink-faint" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className={`text-[13px] font-semibold truncate ${isCurrent ? "text-signal" : "text-ink-primary"}`}>
                    {p.name || "Untitled project"} {isCurrent && <span className="text-[13px] font-bold text-signal/70">(current)</span>}
                  </div>
                  <div className="text-[13px] text-ink-faint">
                    {p.aspect_ratio} · {new Date(p.updated_at).toLocaleDateString()}
                  </div>
                </div>
                <button
                  onClick={(e) => deleteProject(e, p.id)}
                  disabled={deletingId === p.id}
                  title="Delete project"
                  className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 text-ink-faint hover:text-danger hover:bg-danger/10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity disabled:opacity-60"
                >
                  {deletingId === p.id ? <RefreshCw size={12} className="animate-spin" /> : <Trash2 size={12} />}
                </button>
              </button>
            );
          })
        )}
        <ExportedVideos />
      </PanelBody>
    </PanelShell>
  );
}

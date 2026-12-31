"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { projectRoom } from "../../hooks/useProjectRoom";
import { useProjectPictures } from "../../hooks/useProjectPictures";
import Button from "../ui/Button";
import { Film, Loader2, Trash2 } from "@/utils/icons";

/** All projects of the account are used: which old one may go, or work on without saving. */
export default function ProjectLimitDialog() {
  const { asking, projects, limit, loading, deleting, error } = useSyncExternalStore(projectRoom.subscribe, projectRoom.get, projectRoom.get);
  const pictures = useProjectPictures(projects), [picked, setPicked] = useState<string | null>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!asking) return;
    setPicked(null); box.current?.focus();
    // The editor's own shortcuts (Delete, Undo, Space) must not act behind the dialog.
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); if (asking === "before") projectRoom.cancel(); else projectRoom.decline(); return; }
      if (e.key === "Tab") {
        const all = [...(box.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])], first = all[0], last = all[all.length - 1], now = document.activeElement;
        if (!first) e.preventDefault();
        else if (e.shiftKey && (now === first || now === box.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (now === last || !box.current?.contains(now))) { e.preventDefault(); first.focus(); }
      }
      e.stopPropagation();
    };
    window.addEventListener("keydown", key, true); return () => window.removeEventListener("keydown", key, true);
  }, [asking]);
  if (!asking) return null;
  const more = projects.length - limit + 1;
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/80 p-4">
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="limit-title" className="flex max-h-full w-full max-w-[520px] flex-col gap-4 overflow-auto rounded-2xl border border-studio-border bg-studio-surface p-5 focus:outline-none">
        <div className="space-y-1.5">
          <h2 id="limit-title" className="text-lg font-bold text-ink-primary">{asking === "before" ? "There is no room to save this project" : "Your work is not saved yet"}</h2>
          <p className="text-[15px] text-ink-secondary">
            {limit > 0 && `Your account can keep ${limit} projects, and all are used. `}
            {asking === "before" ? "Delete an old one to save the new one, or go on without saving." : "It is still open here. Delete an old project, and this one is saved at once."}
          </p>
        </div>
        {loading && <p role="status" className="flex items-center gap-2 text-[15px] text-ink-muted"><Loader2 size={15} className="animate-spin" /> Loading your projects…</p>}
        <ul aria-label="Your projects" className="space-y-2">
          {projects.map((p) => (
            <li key={p.id} className="rounded-xl bg-studio-raised p-2.5">
              <div className="flex items-center gap-3">
                <span className="relative flex aspect-video w-24 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg bg-studio-hover">
                  {pictures[p.id] || p.thumbnail_url
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={pictures[p.id] || p.thumbnail_url!} alt="" className="absolute inset-0 h-full w-full object-cover" />
                    : <Film size={18} className="text-ink-faint" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium text-ink-primary">{p.name}</span>
                  <span className="block text-[13px] text-ink-muted">{p.aspect_ratio} · {new Date(p.updated_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                </span>
                {picked !== p.id && <Button variant="danger" disabled={!!deleting} onClick={() => setPicked(p.id)} aria-label={`Delete ${p.name}`} icon={<Trash2 size={14} />}>Delete</Button>}
              </div>
              {picked === p.id && <div role="group" aria-label={`Delete ${p.name}?`} className="mt-2.5 space-y-2">
                <p className="text-[15px] text-ink-primary">Delete “{p.name}” for good? This cannot be undone.</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="danger" loading={deleting === p.id} disabled={!!deleting} onClick={() => void projectRoom.remove(p.id)}>Yes, delete it</Button>
                  <Button autoFocus disabled={!!deleting} onClick={() => setPicked(null)}>Keep it</Button>
                </div>
              </div>}
            </li>
          ))}
        </ul>
        {more > 1 && limit > 0 && <p className="text-[13px] text-ink-muted">You need to delete {more} projects to make room.</p>}
        {error && <p role="alert" className="text-[15px] text-danger">{error}</p>}
        {error && !projects.length && <Button loading={loading} className="self-start" onClick={() => void projectRoom.reload()}>Try again</Button>}
        <div className="flex flex-wrap justify-end gap-2">
          {asking === "before" && <Button variant="ghost" disabled={!!deleting} onClick={projectRoom.cancel}>Cancel</Button>}
          <Button disabled={!!deleting} onClick={projectRoom.decline}>Continue without saving</Button>
        </div>
      </div>
    </div>
  );
}

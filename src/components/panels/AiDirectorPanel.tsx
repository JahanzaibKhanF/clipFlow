"use client";

import { useEffect } from "react";
import { Sparkles, Play, Square, Loader2, Undo2, RefreshCw } from "lucide-react";
import { useRoomForWork } from "../../hooks/useProjectRoom";
import { useDirector } from "../../context/useDirector";
import { PanelShell, PanelHeader, PanelBody } from "../ui/Panel";

const EXAMPLES = [
  "Draw a simple blue outline and animate it rising and returning over 3 seconds.",
  "Add a bold title saying Hello world with a fade in.",
  "Mute the selected video and give it a fade-in animation.",
  "Use the pen to draw a blue zigzag",
];
const control = "w-full rounded-lg border border-studio-border bg-studio-raised px-3 py-2 text-xs text-ink-primary focus:outline-none focus:border-signal disabled:opacity-50";

export default function AiDirectorPanel() {
  const {
    timelineLayers, selectedIds, activeTemplate, models, model, setModel, modelError, loadingModels, refreshModels,
    prompt, setPrompt, busy, progress, elapsed, error, setError, notice, autoApply, setAutoApply, shortcuts, setShortcuts,
    result, commit, generate, cancel, replay, undo, clearConversation,
  } = useDirector();
  const room = useRoomForWork();
  useEffect(() => refreshModels(), [refreshModels]);

  return (
    <PanelShell>
      <PanelHeader icon={<Sparkles size={14} />} title="AI Director" subtitle="Describe it. Edit it. Play it." />
      <PanelBody padded gap>
        <p className="text-xs leading-relaxed text-ink-secondary">Edit the video, images, text and audio already on your timeline, or create editable titles and drawings.</p>
        <p className="text-[13px] leading-relaxed text-ink-muted">Supports trimming, splitting, color correction, motion, mute and green/blue-screen removal. Automatic subject cutout is currently available in the manual BG Remove panel.</p>
        <p className="text-[13px] leading-relaxed text-ink-muted">Ollama runs locally for free. Optional cloud models use server credentials and may incur charges.</p>
        <details className="text-[13px] text-ink-secondary">
          <summary className="cursor-pointer">Timeline · {timelineLayers.length} layers · {selectedIds.length ? "selection included" : "no layer selected"}</summary>
          <ul className="mt-2 space-y-1">
            {timelineLayers.slice(0, 50).map(row => <li key={String(row.id)}>{String(row.label)} · {Number(row.timelineStart ?? 0).toFixed(1)}–{Number(row.timelineEnd ?? 0).toFixed(1)}s{selectedIds.includes(String(row.id)) ? " · selected" : ""}</li>)}
          </ul>
          {timelineLayers.length > 50 && <p>Showing the first 50 layers.</p>}
          <p className="mt-1">Use these labels to refer to a layer. Linked audio is included with its video; the assistant cannot see or hear media content.</p>
        </details>
        <p className="text-[13px] text-ink-muted">Describe edits naturally. Your selected assistant interprets requests using the current timeline and recent edits.
          <button type="button" disabled={!!busy} className="ml-2 underline disabled:opacity-50" onClick={clearConversation}>Clear conversation</button>
        </p>
        <div className="space-y-2">
          <label htmlFor="ai-prompt" className="text-xs font-semibold text-ink-primary">What would you like to make?</label>
          <div className="relative">
            <textarea id="ai-prompt" className={`${control} min-h-[160px] resize-y pb-12`} maxLength={4000} value={prompt} disabled={!!busy} onChange={e => setPrompt(e.target.value)} placeholder="Describe your drawing, title or edit…" />
            <div className="absolute bottom-3 right-2 left-2 flex justify-end items-center gap-1">
              <label htmlFor="ai-model" className="sr-only">AI model</label>
              <select id="ai-model" className="min-w-0 max-w-[calc(100%-2rem)] rounded-md border border-studio-border bg-studio-raised px-2 py-1 text-[13px] text-ink-secondary focus:outline-none focus:border-signal disabled:opacity-50" value={model} disabled={!!busy || loadingModels || !models.length} onChange={event => setModel(event.target.value)}>
                {!models.length && <option value="">{loadingModels ? "Finding models…" : "No models available"}</option>}
                {models.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
              </select>
              <button type="button" aria-label="Refresh installed models" title="Refresh models" disabled={!!busy || loadingModels} onClick={() => refreshModels()} className="shrink-0 rounded-md border border-studio-border bg-studio-raised p-1.5 text-ink-secondary hover:text-ink-primary disabled:opacity-50"><RefreshCw size={12} className={loadingModels ? "animate-spin" : ""} /></button>
            </div>
          </div>
          {modelError && <p role="alert" className="text-xs text-danger">{modelError}</p>}
          <div className="flex flex-wrap gap-1.5">
            {["Moving sketch", "Animated title", "Mute & fade", "Pen sketch"].map((label, i) => <button type="button" disabled={!!busy} key={label} onClick={() => setPrompt(EXAMPLES[i])} className="text-[13px] rounded-full border border-studio-border px-2 py-1 text-ink-secondary hover:border-signal disabled:opacity-50">{label}</button>)}
          </div>
          <details className="text-[13px] text-ink-secondary">
            <summary className="cursor-pointer">Editing preferences</summary>
            <label className="mt-2 flex gap-2 items-center"><input type="checkbox" checked={shortcuts} disabled={!!busy} onChange={e => setShortcuts(e.target.checked)} />Use instant shortcuts for simple edits</label>
            <p className="mt-1 text-ink-muted">Optional. Clear single edits may skip the assistant; other requests use your selected model. Shortcuts use a 25% change for “bigger” or “smaller” without an amount.</p>
          </details>
          <label className="flex gap-2 items-center text-xs text-ink-secondary"><input type="checkbox" checked={autoApply} disabled={!!busy} onChange={e => setAutoApply(e.target.checked)} />Apply and play automatically</label>
          {activeTemplate && <p className="text-xs text-ink-muted">Finish placing your template’s media to use AI edits.</p>}
          {busy === "generating" ? <button type="button" className={`${control} flex justify-center items-center gap-2`} onClick={cancel}><Square size={13} />Cancel · {elapsed}s</button> :
            <button type="button" onClick={() => void room().then((go) => { if (go) void generate(); })} disabled={!!busy || !prompt.trim() || !!activeTemplate} className="w-full rounded-lg bg-signal py-2.5 text-xs font-bold text-signal-ink disabled:opacity-40 flex justify-center items-center gap-2"><Sparkles size={14} />Create</button>}
          {busy === "generating" && <div role="status" aria-live="polite" className="space-y-2 text-xs text-ink-secondary">
            <p className="flex items-center gap-2"><Loader2 size={13} className="animate-spin shrink-0" />{progress.label}</p>
            <p className="text-[13px] text-ink-muted">Up to 3 minutes total, including checks. Cancel stops this request.</p>

            {progress.percent !== undefined && <progress className="w-full h-1.5 accent-signal" value={progress.percent} max={100} aria-label="Preparing creative tools" />}
          </div>}
        </div>
        {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-xs text-danger break-words">{error}</p>}
        {!!notice && <p role="status" className="text-xs text-ink-secondary">{notice}</p>}
        {result && <div className="space-y-3 rounded-xl border border-studio-border p-3">
          <p className="text-xs leading-relaxed text-ink-primary">{result.applied ? result.plan.summary : "Proposed edits have not been applied yet."}</p>
          {!!result.plan.operations.length && <div className="flex gap-2">
            {!result.applied ? <button type="button" className={control} onClick={() => { try { commit(result.plan, result.before, result.input); } catch (err) { setError((err as Error).message); } }}>Apply & play</button> : <>
              <button type="button" className={`${control} flex gap-1 items-center justify-center`} onClick={replay}><Play size={12} />Replay</button>
              <button type="button" className={`${control} flex gap-1 items-center justify-center`} onClick={undo}><Undo2 size={12} />Undo</button>
            </>}
          </div>}
        </div>}
        <p className="text-[13px] leading-relaxed text-ink-muted">Review AI results before keeping them. Drawings are experimental and can be inaccurate. Older devices can take several minutes. For photos, video or sound, import your media first. Everything you create stays editable.</p>
      </PanelBody>
    </PanelShell>
  );
}

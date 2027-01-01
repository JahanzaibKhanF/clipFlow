"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAssistant } from "../../context/useAssistant";
import { animateJob } from "../../utils/ai/animateBrowser";
import type { AssistantEntry, StepState } from "../../utils/ai/assistantJob";
import { isQuestion, stepWords } from "../../utils/ai/assistantPlan";
import { Check, Loader2, Plus, Undo2, X } from "@/utils/icons";
import Button from "../ui/Button";
import { useFileDrop } from "../../hooks/useFileDrop";
import { pickMediaFiles } from "../../utils/pickMediaFiles";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const STAGES = { waiting: "Waiting for the AI to begin", thinking: "Thinking about the drawing", writing: "Drawing it now" };
const ICONS: Record<StepState, React.ReactNode> = {
  done: <Check size={15} className="text-success" />, failed: <X size={15} className="text-danger" />, working: <Loader2 size={15} className="animate-spin" />,
  waiting: <span className="h-1.5 w-1.5 rounded-full bg-ink-faint" />, stopped: <span className="h-1.5 w-1.5 rounded-full bg-ink-faint" />,
};
const SAYS: Partial<Record<StepState, string>> = { waiting: "comes next", stopped: "stopped", failed: "did not work" };

function Entry({ entry, idle, onAnswer, onRetry }: { entry: AssistantEntry; idle: boolean; onAnswer: (layerId: string) => void; onRetry: () => void }) {
  const failed = entry.steps.some((s) => s.state === "failed"), open = failed || entry.steps.some((s) => s.state === "stopped");
  return <li className="space-y-1">
    <p className="break-words text-[15px] font-medium text-ink-primary">{entry.said}</p>
    <ul className="space-y-1">
      {entry.steps.map((s, i) => <li key={i} className={`flex gap-2 text-[15px] ${s.undone ? "text-ink-muted" : "text-ink-secondary"}`}>
        <span aria-hidden="true" className="flex h-[22px] w-4 flex-shrink-0 items-center justify-center">{s.undone ? <Undo2 size={15} /> : s.asks ? <span className="font-semibold text-ink-primary">?</span> : ICONS[s.state]}</span>
        <span className="min-w-0 break-words">
          {s.undone ? <><s>{stepWords(s.step, true)}</s> Undone</> : <>{stepWords(s.step, s.state === "done")}{s.asks ? ": needs your answer" : SAYS[s.state] && `: ${SAYS[s.state]}`}</>}
          {s.error && (s.asks ? <span role="status" className="block text-ink-primary">{s.error}</span> : <span role="alert" className="block text-danger">{s.error}</span>)}
          {s.note && <span className="block text-[13px] text-ink-muted">{s.note}</span>}
        </span>
      </li>)}
    </ul>
    {entry.question && <div role="group" aria-label={entry.question.text} className="space-y-1.5 pt-1">
      <p className="text-[15px] text-ink-primary">{entry.question.text}</p>
      <div className="flex flex-wrap gap-2">{entry.question.options.map((o) => <Button key={o.id} disabled={!idle} onClick={() => onAnswer(o.id)} className="max-w-full text-[15px]"><span className="truncate">{o.name}</span></Button>)}</div>
    </div>}
    {open && idle && !entry.question && <Button onClick={onRetry} className="text-[15px]">{failed ? "Try again" : "Go on"}</Button>}
  </li>;
}

/** The prompt box of the Simple view: what was asked so far, what is happening right now, and the box itself. */
export default function AssistantBox() {
  const { text, setText, entries, busy, label, startedAt, error, send, cancel, answer, retry, addFiles, adding, added, canAdd } = useAssistant();
  const over = useFileDrop((files) => void addFiles(files), canAdd);
  const drawing = useSyncExternalStore(animateJob.subscribe, animateJob.get, animateJob.get), list = useRef<HTMLOListElement>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!busy) return;
    setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  // The latest request stays in view.
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [entries, busy]);
  const writing = drawing.busy ? drawing.writing[0] : undefined;

  return (
    <div className="flex min-h-0 flex-col gap-2.5 beside:h-full">
      {/* Always the same height, so that the preview above never changes its size. */}
      <div className="flex h-[24dvh] flex-col gap-2 [@media(max-height:700px)]:h-[20dvh] beside:h-auto beside:min-h-0 beside:flex-1">
      {entries.length > 0 ? <ol ref={list} aria-label="What you asked for" className="studio-scroll min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        {entries.map((e) => <Entry key={e.id} entry={e} idle={!busy} onAnswer={(id) => void answer(e.id, id)} onRetry={() => void retry(e.id)} />)}
      </ol> : <p className="flex min-h-0 flex-1 items-center justify-center px-4 text-center text-[15px] text-ink-muted">{busy ? "" : "What you ask for is listed here, step by step."}</p>}
      {busy && <div className="flex flex-shrink-0 items-center gap-3">
        <div className="min-w-0 flex-1">
          <p role="status" aria-live="polite" className="text-[15px] text-ink-primary">{label}</p>
          {drawing.busy && <p className="text-[13px] text-ink-muted">{writing ? `${drawing.step === "fix" ? drawing.label.replace(/…$/, "") : STAGES[writing.stage]}. ${animateJob.left(writing, now)}` : drawing.label}</p>}
        </div>
        <span className="text-[13px] tabular-nums text-ink-muted" aria-label="Time so far">{clock(Math.max(0, Math.floor((now - startedAt) / 1000)))}</span>
        <Button onClick={cancel} className="text-[15px]">Cancel</Button>
      </div>}
      {(adding || added) && !busy && <p role="status" className="flex-shrink-0 break-words text-[15px] text-ink-secondary">{adding && !added ? "Adding your files…" : added}</p>}
      {error && (isQuestion(error) ? <p role="status" className="flex-shrink-0 text-[15px] text-ink-primary">{error}</p> : <p role="alert" className="flex-shrink-0 text-[15px] text-danger">{error}</p>)}
      </div>
      <form className={`flex flex-shrink-0 items-end gap-2 beside:flex-wrap rounded-2xl bg-studio-raised p-2 focus-within:ring-2 focus-within:ring-signal ${over ? "ring-2 ring-signal" : ""}`} onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <Button type="button" variant="ghost" onClick={() => void pickMediaFiles().then(addFiles)} disabled={!canAdd} className="h-11 w-11 flex-shrink-0 px-0" aria-label="Add photos, videos or music" title="Add photos, videos or music" icon={adding ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />} />
        <label htmlFor="assistant-prompt" className="sr-only">What should happen in your video?</label>
        <textarea id="assistant-prompt" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={entries.length ? "What next? For example: make it blue, or title bigger" : "Describe your video. For example: a cat running, with the title Hello on top"}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy && !adding) void send(); } }}
          className="min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-base text-ink-primary placeholder:text-ink-muted focus:outline-none focus-visible:shadow-none sm:text-[15px] beside:order-first beside:basis-full" />
        <Button type="submit" variant="primary" className="h-11 px-5 text-[15px] beside:ml-auto" disabled={busy || adding || !text.trim()}>Create</Button>
      </form>
    </div>
  );
}

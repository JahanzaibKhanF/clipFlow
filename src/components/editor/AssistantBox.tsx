"use client";

import { useEffect, useState } from "react";
import { useAssistant } from "../../context/useAssistant";
import Button from "../ui/Button";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The prompt box of the Simple view, with what is happening right now. */
export default function AssistantBox() {
  const { text, setText, busy, label, startedAt, error, notice, send, cancel } = useAssistant();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!busy) return;
    setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  return (
    <div className="space-y-2">
      {busy && <div className="flex items-center gap-3 text-[15px] text-ink-primary">
        <p role="status" aria-live="polite" className="min-w-0 flex-1">{label}</p>
        <span className="text-[13px] tabular-nums text-ink-muted" aria-label="Time so far">{clock(Math.max(0, Math.floor((now - startedAt) / 1000)))}</span>
        <Button onClick={cancel}>Cancel</Button>
      </div>}
      {error && <p role="alert" className="text-[15px] text-danger">{error}</p>}
      {notice && !busy && <p role="status" className="text-[15px] text-ink-secondary">{notice}</p>}
      <form className="flex items-end gap-2 rounded-2xl bg-studio-raised p-2 focus-within:ring-2 focus-within:ring-signal" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <label htmlFor="assistant-prompt" className="sr-only">What should happen in your video?</label>
        <textarea id="assistant-prompt" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Describe your video, for example: a cat running, with the title Hello on top"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          className="min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-base text-ink-primary placeholder:text-ink-muted focus:outline-none focus-visible:shadow-none sm:text-[15px]" />
        <Button type="submit" variant="primary" className="h-11 px-5 text-[15px]" disabled={busy || !text.trim()}>Create</Button>
      </form>
    </div>
  );
}

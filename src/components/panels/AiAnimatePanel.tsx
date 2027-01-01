"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Sparkles } from "@/utils/icons";
import { useAppDetailsContext } from "../../context/useAppContext";
import { animateJob } from "../../utils/ai/animateBrowser";
import type { AnimateBackground, AnimateDetail, AnimateDrawing, AnimateMode, AnimateStep } from "../../utils/ai/animateJob";
import { useRoomForWork } from "../../hooks/useProjectRoom";
import { roughCode } from "../../utils/ai/roughCode";
import { LOOP_SECONDS } from "../../utils/ai/graphicsLoop";
import { AUTHOR_HEIGHT, AUTHOR_WIDTH, GeneratedCanvasSandbox, onceLength, onceSeconds } from "../../utils/ai/generatedCanvasSandbox";
import { useGraphicLayers } from "../../hooks/useGraphicLayers";
import { PanelShell, PanelHeader, PanelBody } from "../ui/Panel";
import Segmented from "../ui/Segmented";
import SectionLabel from "../ui/SectionLabel";
import Button from "../ui/Button";

const STEPS: { id: AnimateStep; label: string }[] = [{ id: "draw", label: "Plan and draw" }, { id: "look", label: "Look" }, { id: "fix", label: "Fix" }];
const DURATIONS = [3, 6, 9, 12];
const field = "w-full rounded-lg border border-studio-border bg-studio-raised px-3 py-2 text-xs text-ink-primary focus:outline-none focus:border-signal disabled:opacity-50";
const Hint = ({ children }: { children: React.ReactNode }) => <p className="text-mini leading-snug text-ink-muted">{children}</p>;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The moment to show. A movement that plays once rests a second on its last picture and begins again. */
const moment = (once: number | undefined, start: number) => { const s = (performance.now() - start) / 1000; return once ? Math.min(once, s % (once + 1)) : s % LOOP_SECONDS; };

/** Plays a drawing in its own sandbox. */
function Preview({ code, label }: { code: string; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const sandbox = new GeneratedCanvasSandbox(AUTHOR_WIDTH, AUTHOR_HEIGHT);
    let alive = true; setFailed(false);
    void (async () => {
      let r = await sandbox.load(code); const start = performance.now();
      while (alive && r.ok) {
        r = await sandbox.render(moment(onceSeconds(code), start));
        const ctx = canvasRef.current?.getContext("2d");
        if (r.ok && r.bmp) { if (alive && ctx) { ctx.clearRect(0, 0, AUTHOR_WIDTH, AUTHOR_HEIGHT); ctx.drawImage(r.bmp, 0, 0); } r.bmp.close(); }
        await new Promise(requestAnimationFrame);
      }
      if (alive) setFailed(true);
    })();
    return () => { alive = false; sandbox.dispose(); };
  }, [code]);
  return <>
    <canvas ref={canvasRef} width={AUTHOR_WIDTH} height={AUTHOR_HEIGHT} aria-label={label} role="img" className="preview-stage w-full rounded-lg border border-studio-border" />
    {failed && <p role="alert" className="text-xs text-danger">This drawing stopped with an error.</p>}
  </>;
}

/**
 * What can already be drawn of code that is still being written. Same sandbox, same limits as a
 * finished drawing; a version that does not run is skipped and the last good one keeps playing.
 */
function RoughPreview({ reply, label }: { reply: string; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null), latest = useRef(reply), [visible, setVisible] = useState(false);
  latest.current = reply;
  useEffect(() => {
    const sandbox = new GeneratedCanvasSandbox(AUTHOR_WIDTH, AUTHOR_HEIGHT), start = performance.now();
    let alive = true, tried: string | null = null, good: string | null = null, running = false, next = 0;
    void (async () => {
      while (alive) {
        if (performance.now() >= next) {
          next = performance.now() + 1500; const code = roughCode(latest.current);
          if (code && code !== tried) {
            tried = code; const ok = (await sandbox.load(code, true)).ok; let paints = false;
            if (ok) { const r = await sandbox.render(1, 64, 36); if (r.ok && r.bmp) { paints = hasPaint(r.bmp); r.bmp.close(); } }
            if (paints) { good = code; running = true; } else running = !!good && (await sandbox.load(good, true)).ok;
          }
        }
        if (running) {
          const r = await sandbox.render(moment(animateJob.get().once, start)), ctx = canvasRef.current?.getContext("2d");
          if (r.ok && r.bmp) { if (alive && ctx) { ctx.clearRect(0, 0, AUTHOR_WIDTH, AUTHOR_HEIGHT); ctx.drawImage(r.bmp, 0, 0, AUTHOR_WIDTH, AUTHOR_HEIGHT); setVisible(true); } r.bmp.close(); } else running = false;
        }
        await new Promise((done) => setTimeout(done, running ? 33 : 200));
      }
    })();
    return () => { alive = false; sandbox.dispose(); };
  }, []);
  return <div className={visible ? "space-y-1" : "hidden"}>
    <canvas ref={canvasRef} width={AUTHOR_WIDTH} height={AUTHOR_HEIGHT} aria-label={label} role="img" className="preview-stage w-full rounded-lg border border-dashed border-studio-border" />
    <Hint>Rough preview. Parts are still missing.</Hint>
  </div>;
}
function hasPaint(bmp: ImageBitmap) {
  const canvas = Object.assign(document.createElement("canvas"), { width: bmp.width, height: bmp.height }), ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0); const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] > 25) return true;
  return false;
}

/** All drawings of one run, large and playing next to each other. */
function CompareDialog({ drawings, best, onUse, onClose }: { drawings: AnimateDrawing[]; best?: string; onUse?: (d: AnimateDrawing) => void; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", key, true); return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  return createPortal(<div role="dialog" aria-modal="true" aria-label="Compare the drawings" className="fixed inset-0 z-[200] overflow-auto bg-black/80 p-4 sm:p-8" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="mx-auto max-w-[1500px] space-y-4">
      <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-bold text-white">Which one do you like best?</h2><button ref={closeRef} type="button" onClick={onClose} className="rounded-lg border border-white/30 px-3 py-1.5 text-xs font-semibold text-white">Close</button></div>
      <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))" }}>
        {drawings.map((d) => <div key={d.id} className="space-y-2 rounded-xl border border-studio-border bg-studio-raised p-3">
          <Preview code={d.code} label={`Large preview of ${d.name}`} />
          <p className="flex justify-between text-xs font-bold text-ink-primary">{d.name}{d.id === best && <span className="font-semibold text-signal">AI suggestion</span>}</p>
          <Button variant="primary" className="w-full" disabled={!onUse} onClick={() => onUse?.(d)}>Add this one to the timeline</Button>
        </div>)}
      </div>
    </div>
  </div>, document.body);
}

const secs = (ms?: number) => (ms === undefined ? "" : `${Math.round(ms / 1000)} s`);
/** For the curious: which model did what, and where the time went. */
function Details({ list }: { list: AnimateDetail[] }) {
  return <details className="text-xs text-ink-muted">
    <summary className="cursor-pointer select-none">Details</summary>
    <ul className="mt-1.5 space-y-1.5">
      {list.map((d, i) => <li key={i} className="break-words rounded-md bg-studio-void/50 px-2 py-1.5">
        <span className="font-bold text-ink-secondary">{d.what}</span> {d.model}: {d.result}, {secs(d.totalMs)}
        {d.startMs !== undefined && <span className="block">{[["queue", d.queueMs], ["until it began", d.startMs], ["thinking", d.thinkMs], ["writing", d.writeMs]].filter(([, ms]) => ms !== undefined).map(([what, ms]) => `${what} ${secs(ms as number)}`).join(", ")}{d.lines ? `, ${d.lines} lines` : ""}</span>}
      </li>)}
    </ul>
  </details>;
}

const STAGES = { waiting: "Waiting for the AI to begin", thinking: "Thinking about the drawing", writing: "Writing the code" };

/** What was typed but not sent, for when the panel is closed or the view changes. */
let draft = "";
/** AI Animate: the graphics loop inside the editor. Development only, like the routes it calls. */
export default function AiAnimatePanel() {
  const app = useAppDetailsContext(), layers = useGraphicLayers();
  const job = useSyncExternalStore(animateJob.subscribe, animateJob.get, animateJob.get);
  const [prompt, setPrompt] = useState(draft), [mode, setMode] = useState<AnimateMode>("fast"), [background, setBackground] = useState<AnimateBackground>("scene"), [seconds, setSeconds] = useState(6), [once, setOnce] = useState(false), [text, setText] = useState("");
  const [now, setNow] = useState(() => Date.now()), [added, setAdded] = useState(""), [comparing, setComparing] = useState(false);
  useEffect(() => { draft = prompt; }, [prompt]);
  useEffect(() => {
    if (!job.busy) return;
    setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [job.busy]);

  const room = useRoomForWork();
  const layer = app.generatedCanvasesDetails.find((g) => g.id === app.selectedGeneratedCanvasId);
  const picked = job.drawings.find((d) => d.id === job.picked) ?? job.drawings[0];
  // The latest run side by side, everything older below it.
  const latest = job.drawings.filter((d) => d.run && d.run === job.run).sort((a, b) => a.name.localeCompare(b.name)), several = latest.length > 1;
  const older = several ? job.drawings.filter((d) => !latest.includes(d)) : job.drawings;
  const { change } = job, target = change && app.generatedCanvasesDetails.find((g) => g.id === change.layerId);
  const elapsed = clock(Math.max(0, Math.floor((now - job.startedAt) / 1000)));

  const add = (d: AnimateDrawing | undefined) => {
    if (!d || app.activeTemplate) return;
    setAdded(`Added at ${layers.add(d, app.currentTime).startTime.toFixed(1)} s.`);
  };
  const closeCompare = useCallback(() => setComparing(false), []);
  const accept = () => {
    if (!change?.drawing || !target) return;
    const { code, prompt: said } = change.drawing;
    layers.redraw(change.layerId, code, said); animateJob.closeChange(); setText(""); setAdded("Changed. Undo brings the old version back.");
  };

  return (
    <PanelShell>
      <PanelHeader icon={<Sparkles size={14} />} title="AI Animate" subtitle="Describe it. AI draws it in code." />
      <PanelBody padded gap>
        {layer && !job.busy && !change && <form className="space-y-2 rounded-xl border border-signal/30 bg-signal/5 p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { setAdded(""); void room().then((go) => { if (go) void animateJob.change({ id: layer.id, code: layer.code, prompt: layer.prompt, seconds: layer.endTime - layer.startTime }, text.trim()); }); } }}>
          <SectionLabel inset={false}>Change the selected graphic</SectionLabel>
          <input aria-label="What should change?" className={field} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="make it blue, run faster…" />
          <Button type="submit" variant="primary" className="w-full" disabled={!text.trim()}>Change it</Button>
          <Hint>The graphic stays as it is until you accept the new version.</Hint>
        </form>}

        {!change && <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); if (prompt.trim() && !job.busy) { setAdded(""); void room().then((go) => { if (go) void animateJob.make(prompt.trim(), mode, seconds, background, undefined, once ? onceLength(seconds) : undefined); }); } }}>
          <label htmlFor="animate-prompt" className="text-xs font-semibold text-ink-primary">What should be animated?</label>
          <textarea id="animate-prompt" className={`${field} min-h-[84px] resize-y`} maxLength={1000} disabled={job.busy} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe the subject and how it moves" />
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="animate-seconds" className="text-meta font-semibold text-ink-muted">Duration</label>
            <select id="animate-seconds" className="rounded-lg border border-studio-border bg-studio-raised px-2 py-1 text-xs text-ink-primary" disabled={job.busy} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
              {DURATIONS.map((s) => <option key={s} value={s}>{s} seconds</option>)}
            </select>
          </div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="animate-movement" className="text-meta font-semibold text-ink-muted">Movement</label>
            <select id="animate-movement" className="min-w-0 rounded-lg border border-studio-border bg-studio-raised px-2 py-1 text-xs text-ink-primary" disabled={job.busy} value={once ? "once" : "loop"} onChange={(e) => setOnce(e.target.value === "once")}>
              <option value="loop">Repeats</option>
              <option value="once">Plays once</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="animate-background" className="text-meta font-semibold text-ink-muted">Background</label>
            <select id="animate-background" className="min-w-0 rounded-lg border border-studio-border bg-studio-raised px-2 py-1 text-xs text-ink-primary" disabled={job.busy} value={background} onChange={(e) => setBackground(e.target.value as AnimateBackground)}>
              <option value="scene">Scene</option>
              <option value="none">None (over your video)</option>
            </select>
          </div>
          <Segmented<AnimateMode> value={mode} onChange={(m) => { if (!job.busy) setMode(m); }} options={[{ value: "fast", label: "Fast" }, { value: "best", label: "Best" }]} />
          <Hint>{mode === "fast" ? `One drawing, ${animateJob.usual()}.` : `Three drawings at the same time, ${animateJob.usual()}. You choose; the AI goes on improving its favourite until you press Cancel.`} {once ? `One movement from beginning to end, over ${seconds} seconds.` : `The movement repeats every ${LOOP_SECONDS} seconds.`}</Hint>
          {!job.busy && <Button type="submit" variant="primary" className="w-full" icon={<Sparkles size={14} />} disabled={!prompt.trim()}>Create animation</Button>}
        </form>}

        {job.busy && <div className="space-y-2.5 rounded-xl border border-studio-border p-3">
          <ol className="flex gap-1.5" aria-label="Steps">
            {STEPS.map((s) => <li key={s.id} aria-current={job.step === s.id ? "step" : undefined} className={`flex-1 rounded-md px-1 py-1 text-center text-mini font-bold ${job.step === s.id ? "bg-signal/15 text-signal" : "bg-studio-void/50 text-ink-muted"}`}>{s.label}</li>)}
          </ol>
          <div className="flex items-center justify-between gap-2 text-xs text-ink-secondary"><p role="status" aria-live="polite">{job.label}</p><span className="font-mono" aria-label="Time so far">{elapsed}</span></div>
          {job.writing.map((w) => <div key={w.name} className="space-y-1.5" role="group" aria-label={`Progress of ${w.name}`}>
            <p className="text-xs text-ink-secondary">{job.writing.length > 1 && <span className="font-bold">{w.name}: </span>}{STAGES[w.stage]}{w.lines > 0 && <span className="font-mono"> · {w.lines} lines</span>}</p>
            <Hint>{animateJob.left(w, now)} (estimate)</Hint>
            {w.stage === "writing" && <RoughPreview reply={w.reply} label={`Rough preview of ${w.name}`} />}
          </div>)}
          <Hint>You can keep editing. The work goes on when you open another panel.</Hint>
          <Button className="w-full" onClick={animateJob.cancel}>Cancel</Button>
        </div>}

        {job.notice && <p role="status" className="text-xs text-ink-secondary">{job.notice}</p>}
        {job.error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-xs text-danger">{job.error}</p>}
        {job.deleted && <p role="status" className="text-xs text-ink-secondary">Drawing deleted. <button type="button" className="font-bold text-signal underline" onClick={animateJob.restore}>Undo</button></p>}
        {added && !change && <p role="status" className="text-xs text-ink-secondary">{added}</p>}

        {change && <div className="space-y-2.5">
          <SectionLabel inset={false}>{`Change: ${change.text}`}</SectionLabel>
          <p className="text-mini font-bold text-ink-muted">Now</p>
          {change.drawing ? <img src={change.oldThumb} alt="Current version" className="w-full rounded-lg border border-studio-border" /> : <Preview code={change.oldCode} label="Current version" />}
          {change.drawing && <>
            <p className="text-mini font-bold text-ink-muted">New</p>
            <Preview code={change.drawing.code} label="New version" />
            {change.verdict && <p className="text-xs text-ink-secondary">{change.verdict}</p>}
            {!job.busy && (target
              ? <Button variant="primary" className="w-full" onClick={accept}>Use the new version</Button>
              : <><Hint>The original graphic is no longer on the timeline.</Hint><Button variant="primary" className="w-full" disabled={!!app.activeTemplate} onClick={() => { add(change.drawing); animateJob.closeChange(); }}>Add as a new graphic</Button></>)}
          </>}
          {!job.busy && <Button className="w-full" onClick={animateJob.closeChange}>Keep the old version</Button>}
        </div>}

        {!change && picked && <div className="space-y-2.5">
          <SectionLabel inset={false}>{several ? "Choose a drawing" : job.busy && job.kind === "make" ? "Drawings so far" : "Your drawings"}</SectionLabel>
          {several && <div role="radiogroup" aria-label="Choose a drawing" className="grid grid-cols-2 gap-2">
            {latest.map((d) => <button key={d.id} type="button" role="radio" aria-checked={d.id === picked.id} onClick={() => animateJob.pick(d.id)} className={`overflow-hidden rounded-lg border text-left ${d.id === picked.id ? "border-signal" : "border-studio-border hover:border-studio-borderLight"}`}>
              {comparing ? <img src={d.thumb} alt="" className="block w-full" /> : <Preview code={d.code} label={`Preview of ${d.name}`} />}
              <span className="block px-1.5 py-1 text-mini font-bold text-ink-secondary">{d.name}{d.id === job.best && <span className="block font-semibold text-signal">AI suggestion</span>}</span>
            </button>)}
          </div>}
          {several && <Button className="w-full" onClick={() => setComparing(true)}>Compare them large</Button>}
          {!latest.includes(picked) || !several ? <Preview code={picked.code} label={`Preview of ${picked.name}`} /> : null}
          <p className="line-clamp-2 text-xs text-ink-secondary" title={picked.prompt}>{picked.prompt}</p>
          {picked.said && <Hint>The AI sees: {picked.said}</Hint>}
          <Button variant="primary" className="w-full" disabled={!!app.activeTemplate} onClick={() => add(picked)}>Add to timeline</Button>
          <Button className="w-full" onClick={() => animateJob.remove(picked.id)}>Delete this drawing</Button>
          {app.activeTemplate && <Hint>Finish placing your template&apos;s media first.</Hint>}
          {older.length > 0 && <>
            {several && <SectionLabel inset={false}>Earlier drawings</SectionLabel>}
            <div role="radiogroup" aria-label="Earlier drawings" className="grid grid-cols-2 gap-2">
              {older.map((d) => <button key={d.id} type="button" role="radio" aria-checked={d.id === picked.id} title={d.prompt} onClick={() => animateJob.pick(d.id)} className={`overflow-hidden rounded-lg border text-left ${d.id === picked.id ? "border-signal" : "border-studio-border hover:border-studio-borderLight"}`}>
                <img src={d.thumb} alt="" className="block w-full" />
                <span className="block truncate px-1.5 py-1 text-mini text-ink-secondary">{d.prompt}</span>
              </button>)}
            </div>
          </>}
          <Hint>The last 20 drawings are kept in this browser.</Hint>
        </div>}
        {job.details.length > 0 && <Details list={job.details} />}
        {comparing && several && <CompareDialog drawings={latest} best={job.best} onClose={closeCompare} onUse={app.activeTemplate ? undefined : (d) => { animateJob.pick(d.id); add(d); setComparing(false); }} />}
      </PanelBody>
    </PanelShell>
  );
}

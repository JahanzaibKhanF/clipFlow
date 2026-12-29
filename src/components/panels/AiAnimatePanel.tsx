"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { v4 as uuidv4 } from "uuid";
import { Sparkles } from "@/utils/icons";
import { useAppDetailsContext } from "../../context/useAppContext";
import { animateJob } from "../../utils/ai/animateBrowser";
import type { AnimateBackground, AnimateDrawing, AnimateMode, AnimateStep } from "../../utils/ai/animateJob";
import { LOOP_SECONDS } from "../../utils/ai/graphicsLoop";
import { AUTHOR_HEIGHT, AUTHOR_WIDTH, GeneratedCanvasSandbox } from "../../utils/ai/generatedCanvasSandbox";
import { fitToComposition } from "../../utils/ai/generatedCanvasHandoff";
import { allLayerZs, frontmostZ } from "../../utils/zStack";
import { PanelShell, PanelHeader, PanelBody } from "../ui/Panel";
import Segmented from "../ui/Segmented";
import SectionLabel from "../ui/SectionLabel";
import Button from "../ui/Button";

const STEPS: { id: AnimateStep; label: string }[] = [{ id: "draw", label: "Plan and draw" }, { id: "look", label: "Look" }, { id: "fix", label: "Fix" }];
const DURATIONS = [3, 6, 9, 12];
const field = "w-full rounded-lg border border-studio-border bg-studio-raised px-3 py-2 text-xs text-ink-primary focus:outline-none focus:border-signal disabled:opacity-50";
const Hint = ({ children }: { children: React.ReactNode }) => <p className="text-mini leading-snug text-ink-muted">{children}</p>;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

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
        r = await sandbox.render(((performance.now() - start) / 1000) % LOOP_SECONDS);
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

/** AI Animate: the graphics loop inside the editor. Development only, like the routes it calls. */
export default function AiAnimatePanel() {
  const app = useAppDetailsContext();
  const job = useSyncExternalStore(animateJob.subscribe, animateJob.get, animateJob.get);
  const [prompt, setPrompt] = useState(""), [mode, setMode] = useState<AnimateMode>("fast"), [background, setBackground] = useState<AnimateBackground>("scene"), [seconds, setSeconds] = useState(6), [text, setText] = useState("");
  const [now, setNow] = useState(() => Date.now()), [added, setAdded] = useState("");
  useEffect(() => {
    if (!job.busy) return;
    setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [job.busy]);

  const layer = app.generatedCanvasesDetails.find((g) => g.id === app.selectedGeneratedCanvasId);
  const picked = job.drawings.find((d) => d.id === job.picked) ?? job.drawings[0];
  const { change } = job, target = change && app.generatedCanvasesDetails.find((g) => g.id === change.layerId);
  const elapsed = clock(Math.max(0, Math.floor((now - job.startedAt) / 1000)));

  const select = (id: string) => {
    app.setSelectedClipId(null); app.setSelectedTextId(null); app.setSelectedImageID(null); app.setSelectedBlurId(null);
    app.setSelectedShapeId(null); app.setSelectedBrushId(null); app.setSelectedGeneratedCanvasId(id);
  };
  const add = (d: AnimateDrawing | undefined) => {
    if (!d || app.activeTemplate) return;
    const { width, height } = app.containerDimenions, id = uuidv4(), startTime = Math.max(0, app.currentTime), endTime = startTime + d.seconds;
    app.setGeneratedCanvasesDetails((prev) => [...prev, {
      ...fitToComposition({ id, code: d.code, prompt: d.prompt, periodSeconds: LOOP_SECONDS, authorWidth: AUTHOR_WIDTH, authorHeight: AUTHOR_HEIGHT, x: 0, y: 0, width: AUTHOR_WIDTH, height: AUTHOR_HEIGHT, opacity: 1, startTime, endTime, animation: "none" }, width, height),
      zIndex: frontmostZ(allLayerZs(app)),
    }]);
    app.setTotalTime((prev) => Math.max(prev, endTime));
    select(id); setAdded(`Added at ${startTime.toFixed(1)} s.`);
  };
  const accept = () => {
    if (!change?.drawing || !target) return;
    const { code, prompt: said } = change.drawing;
    app.setGeneratedCanvasesDetails((prev) => prev.map((g) => (g.id === change.layerId ? { ...g, code, prompt: said } : g)));
    select(change.layerId); animateJob.closeChange(); setText(""); setAdded("Changed. Undo brings the old version back.");
  };

  return (
    <PanelShell>
      <PanelHeader icon={<Sparkles size={14} />} title="AI Animate" subtitle="Describe it. AI draws it in code." />
      <PanelBody padded gap>
        {layer && !job.busy && !change && <form className="space-y-2 rounded-xl border border-signal/30 bg-signal/5 p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { setAdded(""); void animateJob.change({ id: layer.id, code: layer.code, prompt: layer.prompt, seconds: layer.endTime - layer.startTime }, text.trim()); } }}>
          <SectionLabel inset={false}>Change the selected graphic</SectionLabel>
          <input aria-label="What should change?" className={field} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="make it blue, run faster…" />
          <Button type="submit" variant="primary" className="w-full" disabled={!text.trim()}>Change it</Button>
          <Hint>The graphic stays as it is until you accept the new version.</Hint>
        </form>}

        {!change && <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); if (prompt.trim() && !job.busy) { setAdded(""); void animateJob.make(prompt.trim(), mode, seconds, background); } }}>
          <label htmlFor="animate-prompt" className="text-xs font-semibold text-ink-primary">What should be animated?</label>
          <textarea id="animate-prompt" className={`${field} min-h-[84px] resize-y`} maxLength={1000} disabled={job.busy} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe the subject and how it moves" />
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="animate-seconds" className="text-meta font-semibold text-ink-muted">Duration</label>
            <select id="animate-seconds" className="rounded-lg border border-studio-border bg-studio-raised px-2 py-1 text-xs text-ink-primary" disabled={job.busy} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
              {DURATIONS.map((s) => <option key={s} value={s}>{s} seconds</option>)}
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
          <Hint>{mode === "fast" ? "One drawing, one check. A few minutes." : "Three drawings, the best one is improved. Can take 20 minutes or more."} The movement repeats every {LOOP_SECONDS} seconds.</Hint>
          {!job.busy && <Button type="submit" variant="primary" className="w-full" icon={<Sparkles size={14} />} disabled={!prompt.trim()}>Create animation</Button>}
        </form>}

        {job.busy && <div className="space-y-2.5 rounded-xl border border-studio-border p-3">
          <ol className="flex gap-1.5" aria-label="Steps">
            {STEPS.map((s) => <li key={s.id} aria-current={job.step === s.id ? "step" : undefined} className={`flex-1 rounded-md px-1 py-1 text-center text-mini font-bold ${job.step === s.id ? "bg-signal/15 text-signal" : "bg-studio-void/50 text-ink-muted"}`}>{s.label}</li>)}
          </ol>
          <div className="flex items-center justify-between gap-2 text-xs text-ink-secondary"><p role="status" aria-live="polite">{job.label}</p><span className="font-mono" aria-label="Time so far">{elapsed}</span></div>
          <Hint>You can keep editing. The work goes on when you open another panel.</Hint>
          <Button className="w-full" onClick={animateJob.cancel}>Cancel</Button>
        </div>}

        {job.notice && <p role="status" className="text-xs text-ink-secondary">{job.notice}</p>}
        {job.error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-xs text-danger">{job.error}</p>}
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
          <SectionLabel inset={false}>{job.busy && job.kind === "make" ? "Drawings so far" : "Drawings"}</SectionLabel>
          <Preview code={picked.code} label={`Preview of ${picked.name}`} />
          {picked.said && <p className="text-xs text-ink-secondary">The reviewer sees: {picked.said}</p>}
          <Button variant="primary" className="w-full" disabled={!!app.activeTemplate} onClick={() => add(picked)}>Add to timeline</Button>
          {app.activeTemplate && <Hint>Finish placing your template&apos;s media first.</Hint>}
          <div role="radiogroup" aria-label="Choose a drawing" className="grid grid-cols-2 gap-2">
            {job.drawings.map((d) => <button key={d.id} type="button" role="radio" aria-checked={d.id === picked.id} title={d.prompt} onClick={() => animateJob.pick(d.id)} className={`overflow-hidden rounded-lg border text-left ${d.id === picked.id ? "border-signal" : "border-studio-border hover:border-studio-borderLight"}`}>
              <img src={d.thumb} alt="" className="block w-full" />
              <span className="flex justify-between px-1.5 py-1 text-mini font-bold text-ink-secondary">{d.name}{d.id === job.best && <span className="text-signal">Best</span>}</span>
            </button>)}
          </div>
        </div>}
      </PanelBody>
    </PanelShell>
  );
}

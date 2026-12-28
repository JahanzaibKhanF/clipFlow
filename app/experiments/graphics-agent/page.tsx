'use client';
import { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { AUTHOR_WIDTH, AUTHOR_HEIGHT, IFRAME_SRC_DOC, type SandboxResult } from './sandbox';
import { apiErrorText, loopPhase, shouldKeepPlaying } from './loop';
import { PAD, measureFrames, measurementReport, type Sample } from './measure';
import type { Plan } from '../../api/ai/graphics-agent/plan';
import { writePendingHandoff } from '@/utils/ai/generatedCanvasHandoff';

// Unevenly spaced: at a fixed 0.5s step, a cycle of 0.5s or 1s is caught in the same pose every
// time, so a running subject looks (and measures) motionless.
const SAMPLE_TIMES = [0.2, 0.6, 1.1, 1.7, 2.2, 2.75];
const MAX_CALLS = 4; // provider requests per generation, failed and retried ones included
const MEASURE_W = 320, MEASURE_H = 180;
const THUMB_W = 120, THUMB_H = 68;
const SHEET_COLS = 3, SHEET_CELL_W = 320, SHEET_CELL_H = 180;

type Feedback = 'image' | 'measured';
type Report = { method: string; facts: string[]; problems: string[] };
/** A round whose code didn't run: nothing to show, only an error to send back. */
type Broken = { n: number; code: string; error: string };
type Round = { n: number; code: string; feedback?: Feedback; critique?: string; satisfied?: boolean; thumbs: string[]; sheet: string; report: Report | null; diagnostics: object };
class ApiError extends Error { constructor(message: string, public code?: string) { super(message); } }

export default function GraphicsAgentExperiment() {
  const [models, setModels] = useState<string[]>([]), [model, setModel] = useState(''), [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [diagnostics, setDiagnostics] = useState<object>({});
  const [status, setStatus] = useState('Idle'), [playing, setPlaying] = useState(false);
  const [rounds, setRounds] = useState<Round[]>([]), [plan, setPlan] = useState<Plan | null>(null);
  const [callsUsed, setCallsUsed] = useState(0), [notes, setNotes] = useState<string[]>([]);
  const calls = useRef(0), sandboxError = useRef('');
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const stageRef = useRef<HTMLCanvasElement>(null);
  const frameRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const sheetRef = useRef<HTMLCanvasElement>(null);
  const pending = useRef(new Map<number, (r: SandboxResult) => void>());
  const nextRid = useRef(1);
  const loopToken = useRef(0);
  const lastPrompt = useRef('');
  // M1.1 fix: setPlaying(true) is an async React state update, so a ref kept in sync only
  // via a useEffect was still stale (false) the instant the preview loop's while-condition
  // was first checked — the loop exited before ever drawing a frame to the visible canvas
  // (status said "playing preview" but the canvas stayed black). playingRef.current is now
  // ALSO set synchronously at the exact moment the loop starts (see startPreviewLoop), not
  // only mirrored reactively — the effect below still keeps it in sync for later state
  // changes (e.g. a future pause control), it just isn't relied on for the initial check.
  const playingRef = useRef(false);
  useEffect(() => { playingRef.current = playing; }, [playing]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (!m || typeof m !== 'object' || typeof m.rid !== 'number') return;
      const resolve = pending.current.get(m.rid);
      if (!resolve) return;
      pending.current.delete(m.rid);
      resolve(m.ok ? { ok: true, bmp: m.bmp, hasSubject: m.hasSubject } : { ok: false, error: m.error ?? 'Unknown sandbox error', killed: !!m.killed });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  function callSandbox(msg: { cmd: 'load'; code: string } | { cmd: 'render'; t: number; subject?: boolean; pad?: number; ow?: number; oh?: number }): Promise<SandboxResult> {
    return new Promise((resolve) => {
      const rid = nextRid.current++;
      pending.current.set(rid, resolve);
      iframeRef.current?.contentWindow?.postMessage({ ...msg, rid }, '*');
    });
  }

  async function refresh() {
    try {
      const r = await fetch('/api/ai/director'); if (!r.ok) throw Error(await r.text());
      const data = await r.json() as { models: { name: string }[] };
      const names = data.models.map((m) => m.name);
      setModels(names);
      setModel((old) => names.includes(old) ? old : names.find((n) => n === 'openrouter::nvidia/nemotron-3.5-super-vl:free') ?? names[0] ?? '');
    } catch (e) { setError((e as Error).message); }
  }
  useEffect(() => { void refresh(); }, []);

  function startPreviewLoop() {
    setPlaying(true);
    playingRef.current = true; // see the M1.1 comment above — this line IS the fix.
    const token = loopToken.current;
    const t0 = performance.now();
    const loop = async () => {
      while (shouldKeepPlaying(playingRef.current, token, loopToken.current)) {
        const r = await callSandbox({ cmd: 'render', t: loopPhase(performance.now(), t0, 3) });
        if (!r.ok) { setPlaying(false); setStatus(r.killed ? 'Sandbox stopped the code' : 'Code error'); setError((r.killed ? 'Sandbox stopped: ' : 'Code error: ') + r.error); return; }
        const stage = stageRef.current;
        if (stage && r.bmp) { stage.getContext('2d')?.drawImage(r.bmp, 0, 0); r.bmp.close(); }
        await new Promise(requestAnimationFrame);
      }
    };
    void loop();
  }

  // Loads `code` into the sandbox, renders the 6 sample frames (onto both the small UI
  // thumbnails AND one combined contact-sheet canvas for the refine round), and starts the
  // live preview. Returns the 6 thumbnail data URLs and the contact-sheet data URL, or null
  // on failure (error/status are already set before returning null).
  async function renderRound(code: string, targetPlan: Plan | null): Promise<{ thumbs: string[]; sheet: string; report: Report | null } | null> {
    setPlaying(false); loopToken.current++;
    setStatus('Loading code into the sandbox…');
    const loaded = await callSandbox({ cmd: 'load', code });
    if (!loaded.ok) { sandboxError.current = loaded.error; setStatus(loaded.killed ? 'Sandbox stopped the code' : 'Code error'); setError((loaded.killed ? 'Sandbox stopped: ' : 'Code error: ') + loaded.error); return null; }
    setStatus('Rendering sample frames…');
    const sheetCanvas = sheetRef.current;
    const sheetCtx = sheetCanvas?.getContext('2d');
    const thumbs: string[] = [], samples: Sample[] = [];
    const pixels = (bmp: ImageBitmap, width: number, height: number) => {
      const c = document.createElement('canvas'); c.width = width; c.height = height;
      const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(bmp, 0, 0, width, height);
      return { width, height, data: x.getImageData(0, 0, width, height).data };
    };
    for (let i = 0; i < SAMPLE_TIMES.length; i++) {
      const r = await callSandbox({ cmd: 'render', t: SAMPLE_TIMES[i] });
      if (!r.ok) { sandboxError.current = r.error; setStatus(r.killed ? 'Sandbox stopped the code' : 'Code error'); setError((r.killed ? 'Sandbox stopped: ' : 'Code error: ') + r.error); return null; }
      const thumbCanvas = frameRefs.current[i];
      if (thumbCanvas && r.bmp) thumbCanvas.getContext('2d')?.drawImage(r.bmp, 0, 0, thumbCanvas.width, thumbCanvas.height);
      if (sheetCtx && r.bmp) sheetCtx.drawImage(r.bmp, (i % SHEET_COLS) * SHEET_CELL_W, Math.floor(i / SHEET_COLS) * SHEET_CELL_H, SHEET_CELL_W, SHEET_CELL_H);
      if (thumbCanvas) thumbs.push(thumbCanvas.toDataURL('image/png'));
      if (r.bmp) {
        // Second pass, the subject alone, for measuring only (see measure.ts).
        const alone = loaded.hasSubject ? await callSandbox({ cmd: 'render', t: SAMPLE_TIMES[i], subject: true, pad: PAD, ow: MEASURE_W * (1 + 2 * PAD), oh: MEASURE_H * (1 + 2 * PAD) }) : null;
        const subject = alone?.ok && alone.bmp ? pixels(alone.bmp, alone.bmp.width, alone.bmp.height) : null;
        if (alone?.ok) alone.bmp?.close();
        samples.push({ frame: pixels(r.bmp, MEASURE_W, MEASURE_H), subject });
      }
      r.bmp?.close();
    }
    const m = measureFrames(samples);
    const report = m && { method: m.method, ...measurementReport(m, (targetPlan?.heightFraction ?? 0.5) * 100) };
    setStatus('Rendered OK — playing preview');
    startPreviewLoop();
    return { thumbs, sheet: sheetCanvas?.toDataURL('image/jpeg', 0.82) ?? '', report };
  }

  // Every model request goes through here, so the count and the limit cannot drift apart.
  async function callApi(path: string, step: string, body: object) {
    const left = MAX_CALLS - calls.current;
    if (left < 1) throw new ApiError(`Call limit reached (${MAX_CALLS} per generation).`, 'call_limit');
    const response = await fetch('/api/ai/graphics-agent' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, prompt: lastPrompt.current, model, maxCalls: left }) });
    const data = await response.json();
    calls.current += data.apiCalls ?? 1; setCallsUsed(calls.current);
    if (!response.ok) { setDiagnostics({ step, httpStatus: response.status, ...data }); throw new ApiError(apiErrorText(data, `${step} failed.`), data.code); }
    setDiagnostics(data.diagnostics ?? {});
    return data;
  }

  async function refineRound(previous: Round | Broken, current: Plan | null, feedback: Feedback): Promise<Round | null> {
    setStatus(feedback === 'image' ? `Image review of round ${previous.n}…` : `Fixing round ${previous.n} from measurements…`);
    const report = 'report' in previous ? previous.report : null;
    const measurements = 'error' in previous ? `The code did not run in the sandbox: ${previous.error}` : report ? [...report.facts, ...(report.problems.length ? ['Problems to fix:', ...report.problems] : ['No measured problems.'])].join('\n') : 'No subject could be found in the rendered frames.';
    const data = await callApi('/refine', feedback === 'image' ? 'image review' : 'measured fix', { code: previous.code, plan: current ?? undefined, ...(feedback === 'image' && 'sheet' in previous ? { image: previous.sheet } : { measurements }) });
    const about = { n: previous.n + 1, feedback, critique: data.critique as string, satisfied: data.satisfied as boolean, diagnostics: data.diagnostics ?? {} };
    if (data.satisfied && data.code === previous.code && 'sheet' in previous) return { ...previous, ...about };
    const rendered = await renderRound(data.code as string, current);
    return rendered && { ...about, code: data.code, ...rendered };
  }

  // Plan, code, then review by image; if that fails, one fix from measurements. The image
  // review only repeats while calls are left. No step is ever retried in a loop.
  async function generate() {
    if (busy || !prompt.trim() || !model) return;
    lastPrompt.current = prompt;
    setBusy(true); setError(''); setStatus('Planning…'); setDiagnostics({}); setRounds([]); setPlan(null); setNotes([]);
    calls.current = 0; setCallsUsed(0);
    setPlaying(false); loopToken.current++;
    const note = (text: string) => setNotes((prev) => [...prev, text]);
    const quota = (e: unknown) => e instanceof ApiError && ['rate_limit', 'payment_required', 'authentication', 'configuration', 'model'].includes(e.code ?? '');
    try {
      let current: Plan | null = null;
      try { current = (await callApi('/plan', 'plan', {})).plan as Plan; setPlan(current); }
      catch (e) { if (quota(e)) throw e; note(`No plan, drawing without one: ${(e as Error).message}`); }
      setStatus('Writing the drawing code…');
      const data = await callApi('', 'code', { plan: current ?? undefined });
      const rendered = await renderRound(data.code as string, current);
      if (!rendered) {
        // No picture to review. One fix from the error text, then stop either way.
        if (calls.current >= MAX_CALLS) return;
        note(`Round 1 did not run (${sandboxError.current}), so the model was asked to fix it.`); setError('');
        const repaired = await refineRound({ n: 1, code: data.code, error: sandboxError.current }, current, 'measured');
        if (repaired) { setRounds([repaired]); setStatus(`Finished at round ${repaired.n}`); }
        return;
      }
      let round: Round = { n: 1, code: data.code, ...rendered, diagnostics: data.diagnostics ?? {} };
      setRounds([round]);
      while (calls.current < MAX_CALLS && !round.satisfied) {
        let next: Round | null, feedback: Feedback = 'image';
        try { next = await refineRound(round, current, feedback); }
        catch (e) {
          if (quota(e) || calls.current >= MAX_CALLS) throw e;
          note(`Image review failed, so the next round used measurements instead: ${(e as Error).message}`);
          feedback = 'measured'; next = await refineRound(round, current, feedback);
        }
        if (!next) { note('The revised code failed in the sandbox; earlier rounds are still available.'); return; }
        // Never chosen automatically: the numbers can't judge the drawing, only flag a regression.
        const before = round.report?.problems.length ?? 0, after = next.report?.problems.length ?? 0;
        if (after > before) note(`Round ${next.n} measures worse than round ${round.n} (${after} problem(s) instead of ${before}). Compare them before choosing.`);
        round = next;
        setRounds((prev) => [...prev, next!]);
        if (feedback === 'measured') break;
      }
      setStatus(round.satisfied ? `Satisfied after round ${round.n}` : `Finished at round ${round.n}`);
    } catch (e) { setStatus('Failed'); setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function retry() { if (lastPrompt.current) { setPrompt(lastPrompt.current); void generate(); } else void generate(); }
  // Milestone 3: hand this round's code to the real editor timeline. Default
  // geometry/duration — the user can move/resize/trim it like any other layer once
  // it lands; this page has no access to the editor's actual composition size.
  function addToTimeline(round: Round) {
    writePendingHandoff({
      id: uuidv4(), code: round.code, prompt: lastPrompt.current, periodSeconds: 3,
      authorWidth: AUTHOR_WIDTH, authorHeight: AUTHOR_HEIGHT,
      x: 0, y: 0, width: AUTHOR_WIDTH, height: AUTHOR_HEIGHT, opacity: 1, startTime: 0, endTime: 5, animation: 'none',
    });
    window.location.href = '/editor';
  }
  async function usePreviousRound(round: Round) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const rendered = await renderRound(round.code, plan);
      if (rendered) setStatus(`Showing round ${round.n}`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const button = 'rounded bg-violet-700 px-3 py-2 disabled:opacity-40';
  return <main className="mx-auto max-w-5xl p-6 text-white space-y-4">
    <h1 className="text-2xl">Graphics Agent (Milestone 4)</h1>
    <p>The model first plans the drawing, then writes Canvas 2D code that runs only inside a sandboxed Worker with no network, no DOM and no page access. It then reviews its own frames as an image; if no provider accepts the image, our code measures the frames and sends the numbers instead. At most {MAX_CALLS} API calls per generation. Every round stays below so you can pick one.</p>
    <textarea aria-label="Drawing request" className="w-full rounded bg-slate-800 p-3" rows={2} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={busy} placeholder="a cartoon cat running across a meadow" />
    <div className="flex gap-3 flex-wrap items-center">
      <select aria-label="Model" className="bg-slate-800" value={model} onChange={(e) => setModel(e.target.value)} disabled={busy}>{models.map((name) => <option key={name}>{name}</option>)}</select>
      <button className={button} onClick={refresh} disabled={busy}>Refresh models</button>
      <button className={button} onClick={generate} disabled={busy || !model || !prompt.trim()}>Generate</button>
      <button className={button} onClick={retry} disabled={busy || !lastPrompt.current}>Retry</button>
      <span>{status}</span>
      <span className="text-sm text-slate-300">API calls used: {callsUsed} of {MAX_CALLS}</span>
    </div>
    {error && <p role="alert" className="text-red-400">{error}</p>}
    {notes.map((n, i) => <p key={i} role="status" className="text-sm text-amber-300">{n}</p>)}
    <canvas ref={stageRef} width={AUTHOR_WIDTH} height={AUTHOR_HEIGHT} className="bg-black rounded w-full max-w-xl" />
    <h2>6 sample frames (what a vision model would see)</h2>
    <div className="grid grid-cols-6 gap-2 max-w-xl">
      {SAMPLE_TIMES.map((t, i) => <canvas key={t} ref={(el) => { frameRefs.current[i] = el; }} width={THUMB_W} height={THUMB_H} className="bg-black rounded w-full" />)}
    </div>
    <iframe ref={iframeRef} title="Graphics agent sandbox" sandbox="allow-scripts" className="hidden" srcDoc={IFRAME_SRC_DOC} />
    {/* Hidden: built fresh each round purely to encode a contact sheet for the refine request; never sent anywhere except that one request, never saved. */}
    <canvas ref={sheetRef} width={SHEET_COLS * SHEET_CELL_W} height={2 * SHEET_CELL_H} className="hidden" />
    {rounds.length > 0 && <>
      <h2>Rounds</h2>
      <div className="space-y-3">
        {rounds.map((r) => <div key={r.n} className="rounded border border-slate-700 p-3 space-y-2">
          <div className="flex items-center gap-3 flex-wrap">
            <strong>Round {r.n}</strong>
            {r.feedback === 'measured' && <span className="text-xs rounded border border-amber-400 px-1.5 text-amber-300">measured, not seen by the model</span>}
            {r.feedback === 'image' && <span className="text-xs rounded border border-sky-400 px-1.5 text-sky-300">image reviewed by the model</span>}
            {r.critique && <span className="text-sm text-slate-300">{r.critique}</span>}
            {r.satisfied && <span className="text-xs text-green-400">satisfied</span>}
            <button className={button} onClick={() => usePreviousRound(r)} disabled={busy}>Use this round</button>
            <button className={button} onClick={() => addToTimeline(r)} disabled={busy}>Add to timeline</button>
          </div>
          <div className="flex gap-2 flex-wrap">{r.thumbs.map((src, i) => <img key={i} src={src} width={THUMB_W} height={THUMB_H} className="rounded bg-black" alt={`Round ${r.n} frame ${i + 1}`} />)}</div>
          {r.report && <details className="text-xs text-slate-300"><summary>Measured ({r.report.method}): {r.report.problems.length ? `${r.report.problems.length} problem(s)` : 'no problems found'}</summary>
            <ul className="list-disc pl-5">{[...r.report.problems, ...r.report.facts].map((f) => <li key={f}>{f}</li>)}</ul></details>}
        </div>)}
      </div>
    </>}
    {plan && <details><summary>Drawing plan: {plan.subject} ({plan.parts.length} parts, {plan.view} view, facing {plan.facing})</summary><pre className="text-xs whitespace-pre-wrap">{JSON.stringify(plan, null, 2)}</pre></details>}
    <h2>Generation diagnostics</h2>
    <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(diagnostics, null, 2)}</pre>
  </main>;
}

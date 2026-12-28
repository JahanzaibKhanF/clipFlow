'use client';
import { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { AUTHOR_WIDTH, AUTHOR_HEIGHT, IFRAME_SRC_DOC, type SandboxResult } from './sandbox';
import { apiErrorText, loopPhase, shouldKeepPlaying } from './loop';
import { writePendingHandoff } from '@/utils/ai/generatedCanvasHandoff';

const SAMPLE_TIMES = [0.25, 0.75, 1.25, 1.75, 2.25, 2.75];
const MAX_ROUNDS = 3;
const THUMB_W = 120, THUMB_H = 68;
const SHEET_COLS = 3, SHEET_CELL_W = 320, SHEET_CELL_H = 180;

type Round = { n: number; code: string; critique?: string; satisfied?: boolean; thumbs: string[]; diagnostics: object };

export default function GraphicsAgentExperiment() {
  const [models, setModels] = useState<string[]>([]), [model, setModel] = useState(''), [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [diagnostics, setDiagnostics] = useState<object>({});
  const [status, setStatus] = useState('Idle'), [playing, setPlaying] = useState(false);
  const [rounds, setRounds] = useState<Round[]>([]);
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
      resolve(m.ok ? { ok: true, bmp: m.bmp } : { ok: false, error: m.error ?? 'Unknown sandbox error', killed: !!m.killed });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  function callSandbox(msg: { cmd: 'load'; code: string } | { cmd: 'render'; t: number }): Promise<SandboxResult> {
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
  async function renderRound(code: string): Promise<{ thumbs: string[]; sheet: string } | null> {
    setPlaying(false); loopToken.current++;
    setStatus('Loading code into the sandbox…');
    const loaded = await callSandbox({ cmd: 'load', code });
    if (!loaded.ok) { setStatus(loaded.killed ? 'Sandbox stopped the code' : 'Code error'); setError((loaded.killed ? 'Sandbox stopped: ' : 'Code error: ') + loaded.error); return null; }
    setStatus('Rendering sample frames…');
    const sheetCanvas = sheetRef.current;
    const sheetCtx = sheetCanvas?.getContext('2d');
    const thumbs: string[] = [];
    for (let i = 0; i < SAMPLE_TIMES.length; i++) {
      const r = await callSandbox({ cmd: 'render', t: SAMPLE_TIMES[i] });
      if (!r.ok) { setStatus(r.killed ? 'Sandbox stopped the code' : 'Code error'); setError((r.killed ? 'Sandbox stopped: ' : 'Code error: ') + r.error); return null; }
      const thumbCanvas = frameRefs.current[i];
      if (thumbCanvas && r.bmp) thumbCanvas.getContext('2d')?.drawImage(r.bmp, 0, 0, thumbCanvas.width, thumbCanvas.height);
      if (sheetCtx && r.bmp) sheetCtx.drawImage(r.bmp, (i % SHEET_COLS) * SHEET_CELL_W, Math.floor(i / SHEET_COLS) * SHEET_CELL_H, SHEET_CELL_W, SHEET_CELL_H);
      if (thumbCanvas) thumbs.push(thumbCanvas.toDataURL('image/png'));
      r.bmp?.close();
    }
    setStatus('Rendered OK — playing preview');
    startPreviewLoop();
    return { thumbs, sheet: sheetCanvas?.toDataURL('image/jpeg', 0.82) ?? '' };
  }

  async function refineRound(previous: Round): Promise<Round | null> {
    setStatus(`Refining (round ${previous.n + 1} of ${MAX_ROUNDS})…`);
    const sheet = sheetRef.current?.toDataURL('image/jpeg', 0.82) ?? '';
    const response = await fetch('/api/ai/graphics-agent/refine', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: lastPrompt.current, code: previous.code, image: sheet, model }) });
    const data = await response.json();
    if (!response.ok) { setDiagnostics({ step: `round ${previous.n + 1}`, httpStatus: response.status, ...data }); throw new Error(apiErrorText(data, 'Refine failed.')); }
    setDiagnostics(data.diagnostics ?? {});
    const rendered = await renderRound(data.code as string);
    if (!rendered) return null;
    return { n: previous.n + 1, code: data.code, critique: data.critique, satisfied: data.satisfied, thumbs: rendered.thumbs, diagnostics: data.diagnostics ?? {} };
  }

  async function generate() {
    if (busy || !prompt.trim() || !model) return;
    lastPrompt.current = prompt;
    setBusy(true); setError(''); setStatus('Generating…'); setDiagnostics({}); setRounds([]);
    setPlaying(false); loopToken.current++;
    try {
      const response = await fetch('/api/ai/graphics-agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, model }) });
      const data = await response.json();
      if (!response.ok) { setDiagnostics({ step: 'round 1', httpStatus: response.status, ...data }); throw new Error(apiErrorText(data, 'Generation failed.')); }
      setDiagnostics(data.diagnostics ?? {});
      const rendered = await renderRound(data.code as string);
      if (!rendered) return;
      let round: Round = { n: 1, code: data.code, thumbs: rendered.thumbs, diagnostics: data.diagnostics ?? {} };
      setRounds([round]);
      // M2 feedback loop: up to MAX_ROUNDS total, stopping early once the model reports
      // satisfied:true (a typed field it sets, never text this page scans for).
      while (round.n < MAX_ROUNDS && !round.satisfied) {
        const next = await refineRound(round);
        if (!next) return;
        round = next;
        setRounds((prev) => [...prev, round]);
      }
      setStatus(round.satisfied ? `Satisfied after round ${round.n}` : `Stopped at round ${round.n} (limit)`);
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
      const rendered = await renderRound(round.code);
      if (rendered) setStatus(`Showing round ${round.n}`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const button = 'rounded bg-violet-700 px-3 py-2 disabled:opacity-40';
  return <main className="mx-auto max-w-5xl p-6 text-white space-y-4">
    <h1 className="text-2xl">Graphics Agent (Milestone 2)</h1>
    <p>The model writes one Canvas 2D drawing function; it runs only inside a sandboxed Worker (see docs/ai-audit/prototypes/graphics-agent-prototype.html) with no network, no DOM and no page access — the same sandbox for every round, including refined code. Not connected to the editor timeline or export. Each request runs up to {MAX_ROUNDS} rounds: the model sees its own rendered frames and can revise its code, stopping early once it reports the result is satisfactory.</p>
    <textarea aria-label="Drawing request" className="w-full rounded bg-slate-800 p-3" rows={2} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={busy} placeholder="a cartoon cat running across a meadow" />
    <div className="flex gap-3 flex-wrap items-center">
      <select aria-label="Model" className="bg-slate-800" value={model} onChange={(e) => setModel(e.target.value)} disabled={busy}>{models.map((name) => <option key={name}>{name}</option>)}</select>
      <button className={button} onClick={refresh} disabled={busy}>Refresh models</button>
      <button className={button} onClick={generate} disabled={busy || !model || !prompt.trim()}>Generate</button>
      <button className={button} onClick={retry} disabled={busy || !lastPrompt.current}>Retry</button>
      <span>{status}</span>
    </div>
    {error && <p role="alert" className="text-red-400">{error}</p>}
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
            {r.critique && <span className="text-sm text-slate-300">{r.critique}</span>}
            {r.satisfied && <span className="text-xs text-green-400">satisfied</span>}
            <button className={button} onClick={() => usePreviousRound(r)} disabled={busy}>Use this round</button>
            <button className={button} onClick={() => addToTimeline(r)} disabled={busy}>Add to timeline</button>
          </div>
          <div className="flex gap-2 flex-wrap">{r.thumbs.map((src, i) => <img key={i} src={src} width={THUMB_W} height={THUMB_H} className="rounded bg-black" alt={`Round ${r.n} frame ${i + 1}`} />)}</div>
        </div>)}
      </div>
    </>}
    <h2>Generation diagnostics</h2>
    <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(diagnostics, null, 2)}</pre>
  </main>;
}

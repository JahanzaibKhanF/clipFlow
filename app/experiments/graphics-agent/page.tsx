'use client';
import { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { AUTHOR_WIDTH, AUTHOR_HEIGHT, IFRAME_SRC_DOC, type SandboxResult } from './sandbox';
import { apiErrorText, loopPhase, shouldKeepPlaying } from './loop';
import { LOOP_SECONDS, cycleTimes, isFreeModel, runGraphicsLoop, type Blind, type Drawing, type FixRound, type LoopResult, type Problem, type Reply } from '@/utils/ai/graphicsLoop';
import { writePendingHandoff } from '@/utils/ai/generatedCanvasHandoff';

const SAMPLE_TIMES = [0.25, 0.75, 1.25, 1.75, 2.25, 2.75];
const MAX_ROUNDS = 3;
const THUMB_W = 120, THUMB_H = 68;
// Full authoring size per frame, so a reviewer can see details. Matches MAX_IMAGE_B64 on the server.
const SHEET_COLS = 2, SHEET_CELL_W = AUTHOR_WIDTH, SHEET_CELL_H = AUTHOR_HEIGHT, MAX_SHEET_CHARS = 300000;

/** `look`: what a separate reviewer gets, 8 frames over one repeat of the movement plus one full-size frame. */
type Frames = { thumbs: string[]; sheet: string; look: string[] };
// Used in this order when the chosen one cannot answer. Free models only (see isFreeModel).
const BACKUP_WRITERS = ['gemini::gemini-4-hydrogen', 'gemini::gemini-3.8-flash', 'gemini::gemini-3.6-flash', 'gemini::gemini-helium'];
const BACKUP_REVIEWERS = ['gemini::gemini-3.5-flash-lite', 'openrouter::particle-ai/particle-1:free'];
type Round = { n: number; label?: string; by?: string; blind?: Blind; fix?: FixRound<Frames>; runError?: string; best?: boolean; code: string; critique?: string; satisfied?: boolean; thumbs: string[]; diagnostics: object };

export default function GraphicsAgentExperiment() {
  const [models, setModels] = useState<string[]>([]), [model, setModel] = useState(''), [reviewer, setReviewer] = useState(''), [prompt, setPrompt] = useState('');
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
  const renderError = useRef('');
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

  function callSandbox(msg: { cmd: 'load'; code: string } | { cmd: 'render'; t: number; ow?: number; oh?: number }): Promise<SandboxResult> {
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
  function renderFailed(r: { error: string; killed?: boolean }): null {
    renderError.current = (r.killed ? 'Sandbox stopped: ' : 'Code error: ') + r.error;
    setStatus(r.killed ? 'Sandbox stopped the code' : 'Code error'); setError(renderError.current);
    return null;
  }
  function sheetDataUrl(): string {
    let url = '';
    for (const quality of [0.85, 0.7, 0.5]) { url = sheetRef.current?.toDataURL('image/jpeg', quality) ?? ''; if (url.length <= MAX_SHEET_CHARS) break; }
    return url;
  }
  async function renderRound(code: string, forReviewer = false): Promise<Frames | null> {
    setPlaying(false); loopToken.current++;
    setStatus('Loading code into the sandbox…');
    const loaded = await callSandbox({ cmd: 'load', code });
    if (!loaded.ok) return renderFailed(loaded);
    setStatus('Rendering sample frames…');
    const sheetCanvas = sheetRef.current;
    const sheetCtx = sheetCanvas?.getContext('2d');
    // Plain backdrop: graphics may be transparent, and an earlier round must not show through.
    if (sheetCtx && sheetCanvas) { sheetCtx.fillStyle = '#dfe3e8'; sheetCtx.fillRect(0, 0, sheetCanvas.width, sheetCanvas.height); }
    const thumbs: string[] = [];
    for (let i = 0; i < SAMPLE_TIMES.length; i++) {
      const r = await callSandbox({ cmd: 'render', t: SAMPLE_TIMES[i] });
      if (!r.ok) return renderFailed(r);
      const thumbCanvas = frameRefs.current[i];
      thumbCanvas?.getContext('2d')?.clearRect(0, 0, thumbCanvas.width, thumbCanvas.height);
      if (thumbCanvas && r.bmp) thumbCanvas.getContext('2d')?.drawImage(r.bmp, 0, 0, thumbCanvas.width, thumbCanvas.height);
      if (sheetCtx && r.bmp) sheetCtx.drawImage(r.bmp, (i % SHEET_COLS) * SHEET_CELL_W, Math.floor(i / SHEET_COLS) * SHEET_CELL_H, SHEET_CELL_W, SHEET_CELL_H);
      if (thumbCanvas) thumbs.push(thumbCanvas.toDataURL('image/png'));
      r.bmp?.close();
    }
    const look: string[] = [];
    if (forReviewer) for (const [t, scale] of [...cycleTimes(code).map((time) => [time, 1]), [LOOP_SECONDS / 2, 2]]) {
      const canvas = Object.assign(document.createElement('canvas'), { width: AUTHOR_WIDTH * scale, height: AUTHOR_HEIGHT * scale }), c = canvas.getContext('2d')!;
      const r = await callSandbox({ cmd: 'render', t, ow: canvas.width, oh: canvas.height });
      if (!r.ok) return renderFailed(r);
      c.fillStyle = '#dfe3e8'; c.fillRect(0, 0, canvas.width, canvas.height);
      if (r.bmp) { c.drawImage(r.bmp, 0, 0); r.bmp.close(); }
      let url = '';
      for (const quality of [0.9, 0.75, 0.5]) { url = canvas.toDataURL('image/jpeg', quality); if (url.length <= MAX_SHEET_CHARS) break; }
      look.push(url);
    }
    setStatus('Rendered OK — playing preview');
    startPreviewLoop();
    return { thumbs, sheet: sheetDataUrl(), look };
  }

  async function refineRound(previous: Round): Promise<Round | null> {
    setStatus(`Refining (round ${previous.n + 1} of ${MAX_ROUNDS})…`);
    const sheet = sheetDataUrl();
    const response = await fetch('/api/ai/graphics-agent/refine', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: lastPrompt.current, code: previous.code, image: sheet, model }) });
    const data = await response.json();
    if (!response.ok) { setDiagnostics({ step: `round ${previous.n + 1}`, httpStatus: response.status, ...data }); throw new Error(apiErrorText(data, 'Refine failed.')); }
    setDiagnostics(data.diagnostics ?? {});
    const rendered = await renderRound(data.code as string);
    if (!rendered) return null;
    return { n: previous.n + 1, code: data.code, critique: data.critique, satisfied: data.satisfied, thumbs: rendered.thumbs, diagnostics: data.diagnostics ?? {} };
  }

  /** One loop step = one request with at most one provider call; the loop does the retrying. */
  async function step<T>(path: string, body: object, pick: (data: any) => T): Promise<Reply<T>> {
    try {
      const response = await fetch('/api/ai/graphics-agent' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, prompt: lastPrompt.current, maxCalls: 1 }) });
      const data = await response.json(), calls = typeof data.apiCalls === 'number' ? data.apiCalls : 1;
      setDiagnostics({ step: path || '/write', httpStatus: response.status, ...(data.diagnostics ?? data) });
      if (response.ok) return { ok: true, value: pick(data), calls };
      const error = apiErrorText(data, 'Request failed.');
      return { ok: false, error, calls, stop: /per[- ]day|daily/i.test(error), busy: data.code === 'rate_limit' || /HTTP 503|high demand|overloaded/i.test(error), slow: data.code === 'stopped' };
    } catch (e) { return { ok: false, error: (e as Error).message, calls: 1 }; }
  }
  const toRound = (d: Drawing<Frames>, n: number, final?: Drawing<Frames>, fix?: FixRound<Frames>): Round => ({ n, label: d.name, by: d.by, code: d.code, thumbs: d.frames?.thumbs ?? [], blind: d.blind, fix, runError: d.error, best: d === final, diagnostics: {} });
  function showLoop(r: LoopResult<Frames>) {
    setRounds([...r.firsts.map((d) => toRound(d, 0, r.final)), ...r.rounds.flatMap((f) => (f.drawing ? [toRound(f.drawing, 0, r.final, f)] : []))].map((round, i) => ({ ...round, n: i + 1 })));
    setDiagnostics({
      calls: r.calls, final: r.final?.name, first: r.first?.name, ranking: r.ranking, rankedBecause: r.rankedBecause, stopped: r.stopped,
      firsts: r.firsts.map(({ name, by, error, blind, notes }) => ({ name, by, error, blind, notes })),
      fixes: r.rounds.map(({ drawing, ...round }) => ({ ...round, writtenBy: drawing?.by, blind: drawing?.blind })),
    });
  }
  // Separate reviewer: several first drawings, the best one continues, and a fix stays only if it is clearly better.
  async function runWithReviewer() {
    const order = (first: string, backups: string[]) => [first, ...backups.filter((m) => m !== first && models.includes(m))];
    const result = await runGraphicsLoop<Frames>({
      write: ({ take, code, good, problems, runError, frames }, writer) => {
        setStatus(take ? `Writing version ${take}…` : 'Fixing…');
        const pick = (d: any) => ({ code: d.code as string, changes: d.changes as string[] | undefined });
        return take ? step('', { model: writer, take }, pick) : step('/refine', { model: writer, code, good, problems, runError, images: frames?.look }, pick);
      },
      render: async (code) => { setError(''); const frames = await renderRound(code, true); return frames ? { frames } : { error: renderError.current }; },
      blind: (f, by) => { setStatus('Blind check…'); return step('/review', { mode: 'blind', reviewer: by, sets: [f.look] }, (d) => d.blind as Blind); },
      rank: (list, by) => { setStatus('Ranking the versions…'); return step('/review', { mode: 'rank', reviewer: by, sets: list.map((f) => f.look) }, (d) => ({ order: d.order as number[], why: d.why as string })); },
      review: (f, { blind, tried }, by) => { setStatus('Reviewing…'); return step('/review', { mode: 'review', reviewer: by, sets: [f.look], blind, tried }, (d) => ({ good: d.good as string[], problems: d.problems as Problem[] })); },
      compare: (a, b, by) => { setStatus('Comparing old and new…'); return step('/review', { mode: 'compare', reviewer: by, sets: [a.look, b.look] }, (d) => d.verdict as { better: 0 | 1 | null; clearly: boolean; why: string }); },
    }, { writers: order(model, BACKUP_WRITERS), reviewers: order(reviewer, BACKUP_REVIEWERS), onUpdate: showLoop });
    showLoop(result);
    if (result.final) await renderRound(result.final.code);
    if (result.stopped) setError(result.stopped); else if (result.final) setError('');
    setStatus(result.final ? `Best: ${result.final.name}` : 'No drawing worked');
  }

  async function generate() {
    if (busy || !prompt.trim() || !model) return;
    lastPrompt.current = prompt;
    setBusy(true); setError(''); setStatus('Generating…'); setDiagnostics({}); setRounds([]);
    setPlaying(false); loopToken.current++;
    try {
      if (reviewer) {
        if (!isFreeModel(model)) throw new Error('With a separate reviewer, the writer must also be a free model.');
        await runWithReviewer(); return;
      }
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
      <select aria-label="Reviewer" className="bg-slate-800" value={reviewer} onChange={(e) => setReviewer(e.target.value)} disabled={busy}>
        <option value="">Reviewer: same as writer</option>
        {models.filter(isFreeModel).map((name) => <option key={name}>{name}</option>)}
      </select>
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
    <canvas ref={sheetRef} width={SHEET_COLS * SHEET_CELL_W} height={Math.ceil(SAMPLE_TIMES.length / SHEET_COLS) * SHEET_CELL_H} className="hidden" />
    {rounds.length > 0 && <>
      <h2>Rounds</h2>
      <div className="space-y-3">
        {rounds.map((r) => <div key={r.n} className="rounded border border-slate-700 p-3 space-y-2">
          <div className="flex items-center gap-3 flex-wrap">
            <strong>{r.label ?? `Round ${r.n}`}</strong>
            {r.by && <span className="text-xs text-slate-400">{r.by}</span>}
            {r.fix && <span className="text-xs text-amber-300">{r.fix.result}</span>}
            {r.critique && <span className="text-sm text-slate-300">{r.critique}</span>}
            {r.best && <span className="text-xs text-green-400">best</span>}
            {r.satisfied && <span className="text-xs text-green-400">satisfied</span>}
            <button className={button} onClick={() => usePreviousRound(r)} disabled={busy}>Use this round</button>
            <button className={button} onClick={() => addToTimeline(r)} disabled={busy}>Add to timeline</button>
          </div>
          {r.runError && <p className="text-sm text-red-400">{r.runError}</p>}
          {r.fix?.problems.map((p, i) => <p key={i} className="text-sm text-slate-300">{p.part}: {p.wrong} Writer says: {r.fix?.changes?.[i] || 'nothing'}</p>)}
          {r.fix?.why.map((why, i) => <p key={i} className="text-sm text-slate-400">Compared: {why}</p>)}
          {r.blind && <p className="text-sm text-slate-300">Blind check{r.blind.sure === undefined ? '' : ` (${r.blind.sure}% sure)`}: {r.blind.subject}. {r.blind.motion}</p>}
          <div className="flex gap-2 flex-wrap">{r.thumbs.map((src, i) => <img key={i} src={src} width={THUMB_W} height={THUMB_H} className="rounded bg-black" alt={`Round ${r.n} frame ${i + 1}`} />)}</div>
        </div>)}
      </div>
    </>}
    <h2>Generation diagnostics</h2>
    <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(diagnostics, null, 2)}</pre>
  </main>;
}

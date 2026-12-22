'use client';
import { useEffect, useRef, useState } from 'react';

// Ported from docs/ai-audit/prototypes/graphics-agent-prototype.html, unweakened: dangerous
// globals are removed from the Worker's scope BEFORE any model code loads, model code is
// loaded via new Function(...) (never eval on the main thread), and every render/load call
// has a hard timeout that kills and respawns the Worker.
const WORKER_SRC = `
const post = self.postMessage.bind(self);
const OC = OffscreenCanvas;
const BLOCK = ['fetch','XMLHttpRequest','WebSocket','EventSource','importScripts','indexedDB','caches',
  'Worker','SharedWorker','BroadcastChannel','WebTransport','localStorage','sessionStorage','document','window'];
for (const k of BLOCK) {
  try { Object.defineProperty(self, k, { value: undefined, writable: false, configurable: false }); }
  catch (e) { try { self[k] = undefined; } catch (_) {} }
}
let ctx = null, canvas = null, fn = null, W = 0, H = 0;
self.onmessage = (ev) => {
  const m = ev.data;
  if (m.cmd === 'load') {
    try {
      W = m.w; H = m.h;
      canvas = new OC(W, H);
      ctx = canvas.getContext('2d');
      fn = new Function(m.code + '\\n;return (typeof draw === "function") ? draw : null;')();
      if (!fn) throw new Error('Code must define function draw(ctx, t, w, h)');
      post({ id: m.id, ok: true });
    } catch (e) { post({ id: m.id, ok: false, error: String(e && e.message || e) }); }
  } else if (m.cmd === 'render') {
    try {
      ctx.save(); ctx.clearRect(0, 0, W, H);
      fn(ctx, m.t, W, H);
      ctx.restore();
      const bmp = canvas.transferToImageBitmap();
      post({ id: m.id, ok: true, bmp }, [bmp]);
    } catch (e) { post({ id: m.id, ok: false, error: String(e && e.message || e) }); }
  }
};
`;

// This real page (unlike the static prototype) also needs to call its own /api route, so the
// Worker cannot simply inherit the top-level page's CSP the way the prototype's standalone demo
// did — that page had no network needs of its own. Hosting the Worker inside an opaque-origin
// sandboxed iframe (sandbox="allow-scripts", deliberately WITHOUT allow-same-origin) with its
// OWN strict CSP meta tag gives the sandbox real network isolation without touching the parent
// page's own fetches at all — stronger isolation than the prototype's flat demo, not weaker.
// Bridged to the parent purely via postMessage (works regardless of origin, by design).
const IFRAME_SRC_DOC = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'">
</head><body><script>
(function(){
  'use strict';
  var W = 640, H = 360, FRAME_TIMEOUT_MS = 1500;
  function Sandbox() { this.nextId = 1; this.pending = new Map(); this.spawn(); }
  Sandbox.prototype.spawn = function () {
    var url = URL.createObjectURL(new Blob([${JSON.stringify(WORKER_SRC)}], { type: 'text/javascript' }));
    this.worker = new Worker(url); URL.revokeObjectURL(url);
    var self2 = this;
    this.worker.onmessage = function (ev) {
      var p = self2.pending.get(ev.data.id); if (!p) return;
      self2.pending.delete(ev.data.id); clearTimeout(p.timer); p.resolve(ev.data);
    };
    this.worker.onerror = function (ev) { ev.preventDefault(); };
  };
  Sandbox.prototype.kill = function (reason) {
    this.worker.terminate();
    for (var entry of this.pending) { clearTimeout(entry[1].timer); entry[1].resolve({ ok: false, error: reason, killed: true }); }
    this.pending.clear(); this.spawn();
  };
  Sandbox.prototype.call = function (msg, transfer) {
    var self2 = this;
    return new Promise(function (resolve) {
      var id = self2.nextId++;
      var timer = setTimeout(function () { self2.kill('Terminated: code did not finish within ' + FRAME_TIMEOUT_MS + ' ms'); }, FRAME_TIMEOUT_MS);
      self2.pending.set(id, { resolve: resolve, timer: timer });
      self2.worker.postMessage(Object.assign({}, msg, { id: id }), transfer || []);
    });
  };
  var sb = new Sandbox();
  window.addEventListener('message', function (ev) {
    var m = ev.data;
    if (!m || typeof m !== 'object') return;
    if (m.cmd === 'load') {
      sb.call({ cmd: 'load', code: m.code, w: W, h: H }).then(function (r) {
        window.parent.postMessage({ rid: m.rid, ok: r.ok, error: r.error, killed: !!r.killed }, '*');
      });
    } else if (m.cmd === 'render') {
      sb.call({ cmd: 'render', t: m.t }).then(function (r) {
        if (r.ok) window.parent.postMessage({ rid: m.rid, ok: true, bmp: r.bmp }, '*', [r.bmp]);
        else window.parent.postMessage({ rid: m.rid, ok: false, error: r.error, killed: !!r.killed }, '*');
      });
    }
  });
})();
</script></body></html>`;

type SandboxResult = { ok: true; bmp?: ImageBitmap } | { ok: false; error: string; killed: boolean };

export default function GraphicsAgentExperiment() {
  const [models, setModels] = useState<string[]>([]), [model, setModel] = useState(''), [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [diagnostics, setDiagnostics] = useState<object>({});
  const [status, setStatus] = useState('Idle'), [playing, setPlaying] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const stageRef = useRef<HTMLCanvasElement>(null);
  const frameRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const pending = useRef(new Map<number, (r: SandboxResult) => void>());
  const nextRid = useRef(1);
  const loopToken = useRef(0);
  const lastPrompt = useRef('');
  // Plain ref mirror of `playing` state so the async preview loop (captured once per run)
  // always reads the latest pause/stop intent instead of a stale closed-over value.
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

  const SAMPLE_TIMES = [0.25, 0.75, 1.25, 1.75, 2.25, 2.75];

  async function runGenerated(code: string) {
    setPlaying(false); loopToken.current++;
    setStatus('Loading code into the sandbox…');
    const loaded = await callSandbox({ cmd: 'load', code });
    if (!loaded.ok) { setStatus(loaded.killed ? 'Sandbox stopped the code' : 'Code error'); setError((loaded.killed ? 'Sandbox stopped: ' : 'Code error: ') + loaded.error); return; }
    setStatus('Rendering sample frames…');
    for (let i = 0; i < SAMPLE_TIMES.length; i++) {
      const r = await callSandbox({ cmd: 'render', t: SAMPLE_TIMES[i] });
      if (!r.ok) { setStatus(r.killed ? 'Sandbox stopped the code' : 'Code error'); setError((r.killed ? 'Sandbox stopped: ' : 'Code error: ') + r.error); return; }
      const canvas = frameRefs.current[i];
      if (canvas && r.bmp) { canvas.getContext('2d')?.drawImage(r.bmp, 0, 0, canvas.width, canvas.height); r.bmp.close(); }
    }
    setStatus('Rendered OK — playing preview');
    setPlaying(true);
    const token = loopToken.current;
    const t0 = performance.now();
    const loop = async () => {
      while (playingRef.current && token === loopToken.current) {
        const t = ((performance.now() - t0) / 1000) % 3;
        const r = await callSandbox({ cmd: 'render', t });
        if (!r.ok) { setPlaying(false); setStatus(r.killed ? 'Sandbox stopped the code' : 'Code error'); setError((r.killed ? 'Sandbox stopped: ' : 'Code error: ') + r.error); return; }
        const stage = stageRef.current;
        if (stage && r.bmp) { stage.getContext('2d')?.drawImage(r.bmp, 0, 0); r.bmp.close(); }
        await new Promise(requestAnimationFrame);
      }
    };
    void loop();
  }

  async function generate() {
    if (busy || !prompt.trim() || !model) return;
    lastPrompt.current = prompt;
    setBusy(true); setError(''); setStatus('Generating…'); setDiagnostics({});
    setPlaying(false); loopToken.current++;
    try {
      const response = await fetch('/api/ai/graphics-agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, model }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Generation failed.');
      setDiagnostics(data.diagnostics ?? {});
      await runGenerated(data.code as string);
    } catch (e) { setStatus('Failed'); setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function retry() { if (lastPrompt.current) { setPrompt(lastPrompt.current); void generate(); } else void generate(); }

  const button = 'rounded bg-violet-700 px-3 py-2 disabled:opacity-40';
  return <main className="mx-auto max-w-5xl p-6 text-white space-y-4">
    <h1 className="text-2xl">Graphics Agent (Milestone 1)</h1>
    <p>The model writes one Canvas 2D drawing function; it runs only inside a sandboxed Worker (see docs/ai-audit/prototypes/graphics-agent-prototype.html) with no network, no DOM and no page access. Not connected to the editor timeline or export.</p>
    <textarea aria-label="Drawing request" className="w-full rounded bg-slate-800 p-3" rows={2} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={busy} placeholder="a cartoon cat running across a meadow" />
    <div className="flex gap-3 flex-wrap items-center">
      <select aria-label="Model" className="bg-slate-800" value={model} onChange={(e) => setModel(e.target.value)} disabled={busy}>{models.map((name) => <option key={name}>{name}</option>)}</select>
      <button className={button} onClick={refresh} disabled={busy}>Refresh models</button>
      <button className={button} onClick={generate} disabled={busy || !model || !prompt.trim()}>Generate</button>
      <button className={button} onClick={retry} disabled={busy || !lastPrompt.current}>Retry</button>
      <span>{status}</span>
    </div>
    {error && <p role="alert" className="text-red-400">{error}</p>}
    <canvas ref={stageRef} width={640} height={360} className="bg-black rounded w-full max-w-xl" />
    <h2>6 sample frames (what a vision model would see)</h2>
    <div className="grid grid-cols-6 gap-2 max-w-xl">
      {SAMPLE_TIMES.map((t, i) => <canvas key={t} ref={(el) => { frameRefs.current[i] = el; }} width={120} height={68} className="bg-black rounded w-full" />)}
    </div>
    <iframe ref={iframeRef} title="Graphics agent sandbox" sandbox="allow-scripts" className="hidden" srcDoc={IFRAME_SRC_DOC} />
    <h2>Generation diagnostics</h2>
    <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(diagnostics, null, 2)}</pre>
  </main>;
}

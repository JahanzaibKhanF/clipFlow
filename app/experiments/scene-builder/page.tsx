'use client';
import { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { apiErrorText } from '../graphics-agent/loop';
import { compositeFrame } from '@/utils/compositeFrame';
import { writePendingScene } from '@/utils/ai/scene/handoff';
import { buildScene, loadImage, type BuiltScene, type SceneArt } from '@/utils/ai/scene/build';
import type { Motion, ScenePlan } from '@/utils/ai/scene/plan';

const W = 1280, H = 720, DEFAULT_MODEL = 'openrouter::nvidia/nemotron-3.5-super-vl:free';
type Found = { choices: { name: string; score: number }[]; picture: SceneArt | null };
type Scene = { plan: ScenePlan; notes: string[]; found: Found[] };
type Shown = { scene: BuiltScene; els: Record<string, HTMLImageElement> };

async function post(url: string, body: object) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text(); let data;
  try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 200) }; }
  return { ok: r.ok, data };
}
const pct = (n: number) => `${Math.round(n * 100)}%`, sec = (n: number) => `${Math.round(n * 10) / 10}s`;
const spot = (p: { x: number; y: number }) => `${pct(p.x)}, ${pct(p.y)}`;
const motionText = (m: Motion) => [m.type, m.type === 'travel' ? `${m.from ? `from ${spot(m.from)} ` : ''}to ${spot(m.to!)}` : m.count ? `×${m.count}` : m.side ?? m.mode ?? '', `(${sec(m.start)} to ${sec(m.end)})`].filter(Boolean).join(' ');

export default function SceneBuilderExperiment() {
  const [models, setModels] = useState<string[]>([]), [model, setModel] = useState(''), [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [calls, setCalls] = useState<number | null>(null);
  const [scene, setScene] = useState<Scene | null>(null), [shown, setShown] = useState<Shown | null>(null);
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null), timeRef = useRef(0), job = useRef(0);

  useEffect(() => { void (async () => {
    try {
      const r = await fetch('/api/ai/director'); if (!r.ok) throw Error(await r.text());
      const names = ((await r.json()).models as { name: string }[]).map((m) => m.name).filter((n) => !/^(openai|anthropic|gemini)::/.test(n));
      setModels(names); setModel(names.includes(DEFAULT_MODEL) ? DEFAULT_MODEL : names[0] ?? '');
    } catch (e) { setError(`The list of models could not be loaded. ${(e as Error).message}`); }
  })(); }, []);

  // Lay the scene out again whenever the plan or a picture changes.
  useEffect(() => {
    setShown(null);
    if (!scene) return;
    let stopped = false, urls: string[] = [];
    void (async () => {
      try {
        const built = await buildScene(scene.plan, scene.found.map((f) => f.picture), { width: W, height: H, id: 'preview', frontZ: 0 });
        urls = built.images.map((i) => i.src);
        const els = Object.fromEntries(await Promise.all(built.images.map(async (i) => [i.id, await loadImage(i.src)] as const)));
        if (stopped) urls.forEach((u) => URL.revokeObjectURL(u)); else setShown({ scene: built, els });
      } catch (e) { if (!stopped) setError(`The scene could not be built. ${(e as Error).message}`); }
    })();
    return () => { stopped = true; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [scene]);

  // The editor's own compositor, so this preview is what the editor shows.
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d'); if (!ctx) return;
    if (!shown) { ctx.clearRect(0, 0, W, H); return; }
    const { scene: s, els } = shown;
    compositeFrame({ ctx, width: W, height: H, t: time, fps: 30, clips: [], blurs: [], texts: s.texts, images: s.images as never, shapes: s.shapes, imageEls: els, layerOrder: [], getVideoDrawable: () => null });
  }, [shown, time]);
  useEffect(() => { timeRef.current = time; }, [time]);
  useEffect(() => {
    if (!playing || !shown) return;
    let frame = 0; const length = shown.scene.duration, t0 = performance.now() - timeRef.current * 1000;
    const tick = () => { setTime(((performance.now() - t0) / 1000) % length); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, shown]);

  async function generate() {
    const mine = ++job.current;
    setBusy('Planning the scene…'); setError(''); setCalls(null); setScene(null); setPlaying(false); setTime(0);
    try {
      const planned = await post('/api/ai/scene-builder/plan', { prompt, model });
      if (mine !== job.current) return;
      setCalls(typeof planned.data.apiCalls === 'number' ? planned.data.apiCalls : null);
      if (!planned.ok) throw Error(apiErrorText(planned.data, 'The plan could not be made.'));
      setBusy('Finding pictures…');
      const plan = planned.data.plan as ScenePlan;
      const art = await post('/api/ai/scene-builder/art', { actors: plan.actors.map(({ query, alternatives }) => ({ query, alternatives })) });
      if (mine !== job.current) return;
      if (!art.ok) throw Error(apiErrorText(art.data, 'The pictures could not be found.'));
      setScene({ plan, notes: planned.data.notes ?? [], found: art.data.results }); setPlaying(true);
    } catch (e) { if (mine === job.current) setError((e as Error).message); }
    finally { if (mine === job.current) setBusy(''); }
  }
  async function change(index: number, name: string) {
    setError('');
    const { ok, data } = name ? await post('/api/ai/scene-builder/art', { name }) : { ok: true, data: { picture: null } };
    if (!ok) { setError(apiErrorText(data, 'That picture could not be loaded.')); return; }
    setScene((s) => s && { ...s, found: s.found.map((f, i) => (i === index ? { ...f, picture: data.picture } : f)) });
  }
  function openInEditor() {
    if (!scene) return;
    try { writePendingScene({ id: uuidv4(), plan: scene.plan, art: scene.found.map((f) => f.picture) }); }
    catch { setError('The scene is too large to hand over to the editor.'); return; }
    window.location.href = '/editor';
  }

  const field = 'rounded-lg border border-studio-border bg-studio-surface px-3 py-2 text-ink-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-signal';
  const button = 'rounded-lg px-4 py-2 font-semibold disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal';
  const plan = scene?.plan, missing = scene?.found.filter((f) => !f.picture).length ?? 0;
  return (
    <main className="h-screen overflow-y-auto bg-studio-base text-ink-primary text-sm">
      <div className="mx-auto grid max-w-6xl gap-5 p-6">
        <h1 className="font-display text-2xl font-bold">Scene builder</h1>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void generate(); }}>
          <label className="grid gap-1">Describe a scene
            <textarea className={field} rows={2} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="A cat running in a park" />
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid min-w-0 gap-1">Model
              <select className={field + ' max-w-full'} value={model} onChange={(e) => setModel(e.target.value)}>{models.map((m) => <option key={m} value={m}>{m.replace(/^openrouter::/, '')}</option>)}</select>
            </label>
            <button className={button + ' bg-signal text-white'} disabled={!!busy || !prompt.trim() || !model}>Generate</button>
            <p role="status" className="py-2 text-ink-secondary">{busy || (calls !== null ? `Model calls used: ${calls}` : '')}</p>
          </div>
        </form>
        {error && <p role="alert" className="rounded-lg border border-danger px-3 py-2 text-ink-primary">{error}</p>}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section className="grid gap-3" aria-label="Preview">
            <canvas ref={canvas} width={W} height={H} className="w-full rounded-lg bg-black" data-ready={shown ? 'yes' : 'no'} />
            <div className="flex items-center gap-3">
              <button type="button" className={button + ' border border-studio-border'} disabled={!shown} onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Play'}</button>
              <input aria-label="Time" className="min-w-0 flex-1" type="range" min={0} max={plan?.duration ?? 6} step={0.01} value={time} disabled={!shown} onChange={(e) => { setPlaying(false); setTime(Number(e.target.value)); }} />
              <span className="w-24 text-right tabular-nums text-ink-secondary">{time.toFixed(1)} / {sec(plan?.duration ?? 6)}</span>
              <button type="button" className={button + ' bg-signal text-white'} disabled={!shown} onClick={openInEditor}>Open in editor</button>
            </div>
            {missing > 0 && <p role="note" className="rounded-lg border border-warning px-3 py-2">{missing === 1 ? '1 actor has' : `${missing} actors have`} no picture and {missing === 1 ? 'is' : 'are'} left out. The rest of the scene was built.</p>}
          </section>
          {scene && plan && <section className="grid gap-3" aria-label="Plan">
            <h2 className="font-display text-lg font-bold">Plan</h2>
            <p className="text-ink-secondary">{sec(plan.duration)}, background {plan.background.color}{plan.background.color2 && ` to ${plan.background.color2}`}{plan.background.groundColor && `, ground ${plan.background.groundColor} (${pct(plan.background.groundHeight)})`}</p>
            <ol className="grid gap-3">
              {plan.actors.map((a, i) => {
                const f = scene.found[i], names = f.choices.map((c) => c.name);
                return <li key={i} className={`grid grid-cols-[3.5rem_minmax(0,1fr)] gap-3 rounded-lg border p-3 ${f.picture ? 'border-studio-border' : 'border-warning'}`}>
                  {f.picture
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img alt={f.picture.title} className="h-14 w-14" src={`data:image/svg+xml,${encodeURIComponent(f.picture.svg)}`} />
                    : <span className="grid h-14 w-14 place-items-center rounded border border-dashed border-warning text-xs">none</span>}
                  <div className="grid min-w-0 gap-1">
                    <strong>{a.query}</strong>
                    {!f.picture && <span>{names.length ? 'No picture chosen.' : 'No matching picture in the library.'}</span>}
                    <span className="text-ink-secondary">{a.onGround ? 'on the ground' : 'in the air'}, size {pct(a.size)}, {sec(a.start)}–{sec(a.end)}</span>
                    {a.motions.map((m, j) => <span key={j} className="break-words text-ink-secondary">{motionText(m)}</span>)}
                    {names.length > 0 && <label className="mt-1 grid min-w-0 gap-1">Change picture
                      <select className={field + ' w-full min-w-0 py-1'} value={f.picture?.name ?? ''} onChange={(e) => void change(i, e.target.value)}>
                        <option value="">No picture</option>
                        {f.choices.map((c) => <option key={c.name} value={c.name}>{c.name.replace(/-/g, ' ')} ({pct(c.score)})</option>)}
                      </select>
                    </label>}
                  </div>
                </li>;
              })}
              {plan.texts.map((t, i) => <li key={`t${i}`} className="rounded-lg border border-studio-border p-3"><strong>“{t.content}”</strong><br /><span className="text-ink-secondary">text, {t.entrance}, {sec(t.start)}–{sec(t.end)}</span></li>)}
            </ol>
            {[...scene.notes, ...(shown?.scene.notes ?? [])].length > 0 && <details><summary>Adjusted values</summary><ul className="list-disc pl-5 text-ink-secondary">{[...scene.notes, ...(shown?.scene.notes ?? [])].map((n, i) => <li key={i}>{n}</li>)}</ul></details>}
          </section>}
        </div>
      </div>
    </main>
  );
}

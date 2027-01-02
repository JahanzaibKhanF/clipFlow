import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Same TS -> ESM (data: URL) loader as the other tests. All model replies here are fake.
const require = createRequire(import.meta.url), cache = new Map();
const data = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function mod(file) {
  file = resolve(file);
  if (cache.has(file)) return cache.get(file);
  let code = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/import ['"]server-only['"];?/g, '');
  for (const m of [...code.matchAll(/from ["']([^"']+)["']/g)]) {
    const target = m[1] === 'ollama' ? data('export class Ollama {abort(){}async list(){return {models:[]}}}') : m[1].startsWith('.') ? await mod(resolve(dirname(file), m[1] + '.ts')) : pathToFileURL(require.resolve(m[1])).href;
    code = code.replace(m[0], 'from ' + JSON.stringify(target));
  }
  const url = data(code); cache.set(file, url); return url;
}
const { createAnimateJob, troubleOf, ERRORS, MAX_KEPT } = await import(await mod('src/utils/ai/animateJob.ts'));
const { createResting, REST_MS } = await import(await mod('src/utils/ai/resting.ts'));
const { FREE_WRITERS, isFreeModel } = await import(await mod('src/utils/ai/graphicsLoop.ts'));
const { closeCode, codeSoFar, roughCode } = await import(await mod('src/utils/ai/roughCode.ts')), { secondsLeft, sayLeft, usual, USUAL } = await import(await mod('src/utils/ai/animateTimes.ts'));
const route = await import(await mod('app/api/ai/graphics-agent/route.ts'));
const refine = await import(await mod('app/api/ai/graphics-agent/refine/route.ts'));
const review = await import(await mod('app/api/ai/graphics-agent/review/route.ts'));
const [W1, W2] = FREE_WRITERS, R1 = 'gemini::gemini-3.5-flash-lite', R2 = 'openrouter::particle-ai/particle-1:free', ALL = [...FREE_WRITERS, R1, R2];

/** Fake server and sandbox. `over(path, body, n)` may return a reply; pictures are named after the code. */
function setup({ over = () => undefined, models = ALL, render, saved = [], limits, resting } = {}) {
  const calls = [], store = new Map(saved.map((d) => [d.id, d])); let written = 0, times = [];
  const reply = (path, body) => {
    if (path !== '/review') return { code: 'c' + ++written, changes: [] };
    return { blind: { blind: { subject: 'sees ' + body.sets[0][0], motion: '', unclear: '' } }, rank: { order: body.sets.map((_, i) => i).reverse(), why: '' }, review: { good: [], problems: [] }, change: { change: { done: true, kept: true, why: 'ok' } } }[body.mode];
  };
  const job = createAnimateJob({ limits, resting,
    models: async () => models, random: () => 0.5, wait: async () => {}, load: async () => [...store.values()], save: async (d) => { store.set(d.id, d); }, remove: async (id) => { store.delete(id); }, loadTimes: () => times, saveTimes: (t) => { times = t; },
    render: render ?? (async (code) => ({ frames: { look: [code], thumb: 't' + code } })),
    post: async (path, body, signal, onEvent) => { calls.push({ path, body, model: body.model ?? body.reviewer }); const said = await over(path, body, calls.length, signal, onEvent); return said ?? { status: 200, data: { ...reply(path, body), apiCalls: 1 } }; },
  });
  return { job, calls, store, times: () => times, steps: () => calls.map((c) => c.body.mode ?? (c.path ? 'refine' : 'write')) };
}
const tick = () => new Promise((r) => setTimeout(r, 5));
const BUSY = { status: 502, data: { error: 'gemini request failed (HTTP 503).', code: 'upstream', apiCalls: 1 } };
const DAILY = { status: 429, data: { error: 'Daily free limit of 20 calls reached.', code: 'rate_limit', apiCalls: 0 } };

test('Fast is one drawing and one check; Best is three drawings, a ranking and a review', async () => {
  const fast = setup(); await fast.job.make('x', 'fast', 6);
  assert.deepEqual(fast.steps(), ['write', 'blind']);
  const s = fast.job.get(); assert.equal(s.busy, false); assert.equal(s.error, ''); assert.equal(s.drawings.length, 1);
  assert.equal(s.best, undefined, 'one drawing needs no suggestion'); assert.equal(s.picked, s.drawings[0].id); assert.equal(s.drawings[0].seconds, 6); assert.equal(s.drawings[0].said, 'sees c1');
  const best = setup(); await best.job.make('x', 'best', 3);
  assert.deepEqual(best.steps(), ['write', 'write', 'write', 'blind', 'blind', 'blind', 'rank', 'review'], 'the three are made at the same time');
  assert.deepEqual([fast, best].map((x) => x.calls[0].body.effort), ['medium', 'medium'], 'the main AI never thinks less');
  const b = best.job.get(); assert.equal(b.drawings.length, 3); assert.equal(b.drawings.find((d) => d.id === b.picked).name, 'Drawing 1', 'the suggestion of the AI is not selected for the user'); assert.ok(b.drawings.every((d) => d.run === b.run)); assert.equal(b.drawings.find((d) => d.id === b.best).code, 'c3');
  assert.ok(best.calls.every((c) => isFreeModel(c.model) && c.body.maxCalls === 1));
});

test('a busy or used-up model is replaced by the next free one, and the user is told', async () => {
  for (const [bad, times, words] of [[BUSY, 1, /^The main AI is busy, using a backup\.$/], [DAILY, 1, /^The main AI has used up today's free limit, using a backup\.$/]]) {
    const { job, calls } = setup({ over: (p, b) => (b.model === W1 ? bad : undefined) }), seen = new Set();
    job.subscribe(() => seen.add(job.get().notice)); await job.make('x', 'fast', 3);
    assert.equal(calls.filter((c) => c.model === W1).length, times); assert.ok(calls.some((c) => c.model === W2));
    assert.ok([...seen].some((n) => words.test(n)), [...seen].join('|')); assert.equal(job.get().drawings.length, 1); assert.equal(job.get().error, '');
    assert.ok(job.get().details.some((d) => d.model === 'gemini-4-hydrogen') && job.get().details.some((d) => d.model === 'gemini-3.8-flash' && d.result === 'ok'), 'the names are in the details');
    if (bad === BUSY) { const n = calls.length; await job.make('x', 'fast', 3); assert.equal(calls[n].model, W2, 'a model that was just busy is not asked first again'); }
  }
});

test('clear errors: no key, daily limit, busy, broken code, server gone', async () => {
  const none = setup({ models: ['qwen:7b', 'gemini::gemini-4-carbon'] }); await none.job.make('x', 'fast', 3);
  assert.equal(none.job.get().error, ERRORS.key); assert.equal(none.calls.length, 0, 'a paid or local model is never used');
  for (const [bad, message] of [[DAILY, ERRORS.daily], [BUSY, ERRORS.busy], [{ status: 503, data: { error: 'gemini is not configured on this server.', code: 'configuration', apiCalls: 0 } }, ERRORS.key]]) {
    const { job } = setup({ over: () => bad }); await job.make('x', 'fast', 3); assert.equal(job.get().error, message); assert.equal(job.get().busy, false);
  }
  const broken = setup({ render: async () => ({ error: 'oops' }) }); await broken.job.make('x', 'fast', 3);
  assert.equal(broken.job.get().error, ERRORS.code); assert.deepEqual(broken.steps(), ['write', 'refine', 'refine', 'write'], 'two repairs, then a fresh start');
  assert.equal(broken.calls[1].body.runError, 'oops'); assert.match(broken.calls[2].body.runError, /^oops\nAfter a first repair there was this error: oops/); assert.equal(broken.calls[2].body.code, 'c2'); assert.notEqual(broken.calls[3].model, broken.calls[0].model, 'by another model');
  const gone = setup({ over: () => { throw new TypeError('fetch failed'); } }); await gone.job.make('x', 'fast', 3); assert.equal(gone.job.get().error, ERRORS.offline);
  assert.equal(troubleOf(502, { error: 'x', debugUpstream: { reason: 'Daily free limit reached (perDay)' } }), 'daily'); assert.equal(troubleOf(502, { code: 'stopped' }), 'slow');
});

test('a loose part: the first drawing is there at once, one repair, used only if it is better, said in plain words', async () => {
  const loose = [{ part: 'handle', wrong: 'floats beside it', fix: 'on the cup' }], blind = (b) => ({ status: 200, data: { blind: { subject: 's', motion: '', unclear: '', ...(b.sets[0][0] === 'c1' ? { loose } : {}) }, apiCalls: 1 } });
  const run = async (compare, more = {}) => { const s = setup({ ...more, over: (p, b) => (b.mode === 'blind' ? blind(b) : b.mode === 'compare' ? compare(b) : undefined) }), seen = []; s.job.subscribe(() => { const g = s.job.get(); if (g.busy && g.step === 'fix') seen.push([g.label, g.drawings.map((d) => d.code).join()]); }); await s.job.make('x', 'fast', 3); return { ...s, seen, state: s.job.get() }; };
  const pick = (code) => (b) => ({ status: 200, data: { verdict: { better: b.sets.findIndex((x) => x[0] === code), clearly: true, why: '' }, apiCalls: 1 } });
  let r = await run(pick('c2')); assert.deepEqual(r.steps(), ['write', 'blind', 'refine', 'compare', 'compare', 'blind']); assert.deepEqual(r.seen[0], ['Putting a loose part in its place…', 'c1'], 'shown while the repair runs');
  assert.equal(r.state.drawings.find((d) => d.id === r.state.picked).code, 'c2'); assert.match(r.state.notice, /was repaired/); assert.deepEqual(r.calls[2].body.problems, loose); assert.equal(r.calls[2].body.code, 'c1');
  r = await run(pick('c1')); assert.equal(r.state.drawings.length, 1, 'a worse repair is never shown'); assert.equal(r.state.drawings[0].code, 'c1'); assert.match(r.state.notice, /did not make it better, so the first drawing is kept/);
  // Something that does not look like what it is: the same single repair, so the same number of calls.
  loose[0] = { part: 'top', wrong: 'looks like stone', fix: 'soft and green', look: true }; r = await run(pick('c2')); assert.deepEqual(r.steps(), ['write', 'blind', 'refine', 'compare', 'compare', 'blind']); assert.equal(r.seen[0][0], 'Making everything look right…'); assert.match(r.state.notice, /did not look right, and it was repaired/);
  r = await run(() => BUSY); assert.equal(r.state.drawings.find((d) => d.id === r.state.picked).code, 'c1'); assert.match(r.state.notice, /could not be repaired just now/); assert.equal(r.state.error, '');
});

test('behind: the job ends with the first picture, check and repair go on without a word, and a new request can begin', async () => {
  const loose = [{ part: 'handle', wrong: 'floats beside it', fix: 'on the cup' }], pick = (code) => (b) => ({ status: 200, data: { verdict: { better: b.sets.findIndex((x) => x[0] === code), clearly: true, why: '' }, apiCalls: 1 } });
  const run = async (compare) => {
    const made = [], s = setup({ render: async (code, quick) => { made.push([code, !!quick]); const all = { look: [code], thumb: 't' }; return { frames: quick ? { look: [], thumb: 't', more: async () => all } : all }; },
      over: async (p, b) => { if (b.mode) await tick(); return b.mode === 'blind' ? { status: 200, data: { blind: { subject: 's', motion: '', unclear: '', ...(b.sets[0][0] === 'c1' ? { loose } : {}) }, apiCalls: 1 } } : b.mode === 'compare' ? compare(b) : undefined; } });
    const behind = await s.job.make('x', 'fast', 3, 'scene', undefined, undefined, { behind: true }); return { ...s, made, behind };
  };
  let r = await run(pick('c2')); assert.deepEqual([r.job.get().busy, r.job.get().drawings[0].code, r.job.get().label], [false, 'c1', '']); assert.ok(!r.steps().includes('refine'), 'nothing was waited for');
  const said = []; r.job.subscribe(() => said.push(r.job.get().busy || r.job.get().notice)); const { better } = await r.behind.done; assert.equal(better.code, 'c2'); assert.deepEqual(said.filter(Boolean), [], 'not a word'); assert.ok(r.made.every(([, quick]) => quick));
  assert.deepEqual(r.steps(), ['write', 'blind', 'refine', 'compare', 'compare', 'blind'], 'the same calls as before');
  r = await run(pick('c1')); assert.equal((await r.behind.done).better, undefined, 'a repair that is not better is not used'); assert.equal(r.job.get().notice, '');
  // Another request while the check still runs; stopping the check asks nothing more.
  r = await run(pick('c2')); const next = r.job.make('y', 'fast', 3); assert.equal(r.job.get().busy, true); r.behind.stop(); assert.equal((await r.behind.done).better, undefined); await next; assert.equal(r.job.get().drawings.length, 2); assert.equal(r.job.get().error, ''); assert.ok(!r.calls.some((c) => c.body.mode === 'compare' && c.body.prompt === 'x'));
  // A change: a note only when something is wrong with it.
  for (const [done, note] of [[true, /^$/], [false, /hard to see/]]) { const s = setup({ over: (p, b) => (b.mode === 'change' ? { status: 200, data: { change: { done, kept: true, why: 'w' }, apiCalls: 1 } } : undefined) }), b = await s.job.change({ id: 'L', code: 'OLD', seconds: 4 }, 'blue', undefined, undefined, true); assert.equal(s.job.get().change.drawing.code, 'c1'); assert.match((await b.done).note, note); }
  // Nothing was drawn: there is no check, and the error is said.
  const none = setup({ over: () => DAILY }); assert.equal(await none.job.make('x', 'fast', 3, 'scene', undefined, undefined, { behind: true }), undefined); assert.equal(none.job.get().error, ERRORS.daily);
});

test('only a backup thinks less, and only when somebody waits for one drawing', async () => {
  const main = FREE_WRITERS[0], over = (p, b) => (p !== '/review' && b.model === main ? BUSY : undefined);
  for (const [mode, backup] of [['fast', 'low'], ['best', 'medium']]) {
    const s = setup({ over }); await s.job.make('x', mode, 3); const writers = s.calls.filter((c) => c.path !== '/review');
    assert.ok(writers.some((c) => c.model !== main)); for (const c of writers) assert.equal(c.body.effort, c.model === main ? 'medium' : backup, mode + ' ' + c.model);
    assert.ok(s.calls.every((c) => c.path !== '/review' || !('effort' in c.body)));
  }
  const s = setup({ over }); await s.job.change({ id: 'l', code: 'c', prompt: 'x', seconds: 3 }, 'blue'); assert.deepEqual(s.calls.filter((c) => c.path === '/refine').slice(0, 2).map((c) => c.body.effort), ['medium', 'low']);
});
test('finished drawings are never lost: writer stops, reviewer fails, a new run, a reload', async () => {
  let writes = 0;
  const stops = setup({ over: (p) => (p === '' && ++writes > 1 ? DAILY : undefined) }); await stops.job.make('x', 'best', 3);
  assert.equal(stops.job.get().drawings.length, 1); assert.equal(stops.job.get().error, '');
  const blind = setup({ over: (p) => (p === '/review' ? BUSY : undefined) }); await blind.job.make('x', 'best', 3);
  assert.equal(blind.job.get().drawings.length, 3); assert.match(blind.job.get().notice, /your drawings are kept/); assert.ok(blind.job.get().picked); assert.equal(blind.job.get().best, undefined, 'not ranked, so nothing is suggested');
  await blind.job.make('y', 'fast', 3); assert.equal(blind.job.get().drawings.length, 4); assert.equal(blind.job.get().drawings[0].prompt, 'y'); assert.equal(blind.store.size, 4);
  const again = setup({ saved: [...blind.store.values()] }); again.job.get(); await tick(); assert.equal(again.job.get().drawings.length, 4);
});

test('20 drawings are kept; a deleted one stays away, also while its run goes on, and can be brought back', async () => {
  const saved = Array.from({ length: 25 }, (_, i) => ({ id: 'old' + i, name: 'x', prompt: 'p' + i, code: 'c', thumb: 't', seconds: 3, createdAt: 100 - i })), many = setup({ saved });
  many.job.get(); await tick(); assert.equal(many.job.get().drawings.length, MAX_KEPT); assert.equal(MAX_KEPT, 20);
  many.job.remove('old3'); assert.ok(!many.store.has('old3')); assert.ok(!many.job.get().drawings.some((d) => d.id === 'old3'));
  many.job.restore(); assert.ok(many.store.has('old3')); assert.equal(many.job.get().drawings[3].id, 'old3', 'back in its place');
  const { job, store } = setup(); let id;
  job.subscribe(() => { const d = job.get().drawings[0]; if (!id && d) { id = d.id; queueMicrotask(() => job.remove(id)); } });
  await job.make('x', 'best', 3); assert.equal(job.get().drawings.length, 2); assert.ok(!store.has(id) && !job.get().drawings.some((d) => d.id === id)); assert.notEqual(job.get().best, id);
  const full = createAnimateJob({ models: async () => ALL, render: async () => ({ frames: { look: ['a'], thumb: 't' } }), post: async (p) => ({ status: 200, data: p ? { blind: { subject: 's' } } : { code: 'c' } }), save: async () => { throw new Error('quota'); } });
  await full.make('x', 'fast', 3); await tick(); assert.equal(full.get().drawings.length, 1); assert.match(full.get().notice, /cannot store/);
});

test('progress: stages and lines come from the stream; its own speed gives the estimate; nothing is invented', async () => {
  const seen = []; let at = 0; const s = setup({ over: (p, b, n, signal, onEvent) => { if (p !== '') return; onEvent({ type: 'sent' }); onEvent({ type: 'thinking', chars: 40 }); onEvent({ type: 'text', text: 'Plan\n```js\n' }); onEvent({ type: 'text', text: 'a;\n'.repeat(50) }); } });
  s.job.subscribe(() => { const w = s.job.get().writing[0]; if (w) seen.push(w.stage); }); await s.job.make('x', 'fast', 3);
  assert.deepEqual([...new Set(seen)], ['waiting', 'thinking', 'writing']); assert.deepEqual(s.job.get().writing, []); assert.equal(s.times()[0].effort, 'medium'); assert.equal(s.job.get().details[0].lines, 53);
  const p = { name: 'x', effort: 'low', stage: 'writing', lines: 100, reply: '', startedAt: 0, writingSince: 60000 }, times = [{ effort: 'low', seconds: 90, lines: 400 }];
  assert.equal(secondsLeft(p, times, 70000), 30); assert.equal(sayLeft(30, 'writing'), 'About 30 seconds left');
  assert.equal(secondsLeft({ ...p, stage: 'thinking', lines: 0, writingSince: undefined }, times, 10000), 80); assert.equal(secondsLeft({ ...p, lines: 0, writingSince: undefined }, times, 200000), null);
  assert.equal(sayLeft(null, 'thinking'), 'Taking longer than usual'); assert.deepEqual(usual('medium', times), USUAL.medium);
});

test('partial code: closed after the last complete statement, missing parts do nothing, errors keep what was painted', async () => {
  const run = (code) => { const log = [], ctx = new Proxy({}, { get: (_, k) => (...a) => { if (k !== 'restore') log.push(k + a.join()); } }); new Function(code + ';return draw')()(ctx, 0, 640, 360); return log; };
  const full = "Plan.\n```js\n// cycle: 1\nconst R = 5, s = '}{', re = /[/}]/g; // }\nfunction draw(ctx,t,w,h){ ctx.fillRect(0,0,w,h); for (let i=0;i<2;i++){ ctx.arc(`${i}}`); body(ctx, {a:[1,2]}); } ctx.fill(); }\nfunction body(ctx,o){ ctx.ellipse(o.a[1]); }\n```";
  assert.equal(roughCode('Thinking about it'), null); assert.equal(roughCode(full.slice(0, full.indexOf('function draw'))), null);
  assert.deepEqual(run(roughCode(full.slice(0, full.indexOf(' for (')))), ['fillRect0,0,640,360']);
  assert.deepEqual(run(roughCode(full.slice(0, full.indexOf('function body')))), ['fillRect0,0,640,360', 'arc0}', 'arc1}', 'fill'], 'body() is not written yet');
  assert.deepEqual(run(roughCode(full)), ['fillRect0,0,640,360', 'arc0}', 'ellipse2', 'arc1}', 'ellipse2', 'fill']);
  assert.deepEqual(run(roughCode('```js\nfunction draw(ctx){ ctx.fill(); missing.x.y; ctx.stroke(); }')), ['fill']);
  assert.equal(closeCode('const a = "'), null); assert.equal(codeSoFar('```js\nlet a;\n```\nnotes'), 'let a;');
  for (const file of ['graphics-gemini/cat/draw-1', 'graphics-gemini/fish/draw-3', 'ai-animate/live/fast-1', 'ai-animate/live/best-4']) { const text = '```js\n' + await readFile(`docs/ai-audit/${file}-code.js`, 'utf8'); for (let i = 1; i <= 60; i++) { const c = roughCode(text.slice(0, text.length * i / 60)); if (c) new Function(c); } }
});

test('a silent model gets company instead of being dropped: whoever finishes first wins, the other is stopped', async () => {
  const later = (ms, r, signal) => new Promise((done, fail) => { const t = setTimeout(() => done(r), ms); signal.addEventListener('abort', () => { clearTimeout(t); stopped++; fail(new Error('stopped')); }); }), ok = (code) => ({ status: 200, data: { code, apiCalls: 1 } }), limits = { start: 40, silent: 80 }; let stopped = 0;
  const run = async (over) => { stopped = 0; const s = setup({ limits, over: (p, b, n, signal, onEvent) => (p === '/review' ? undefined : over(b.model, signal, onEvent)) }), notices = new Set(); s.job.subscribe(() => notices.add(s.job.get().notice)); await s.job.make('x', 'fast', 3); return { ...s.job.get(), notices: [...notices], asked: s.calls.filter((c) => c.path === '').map((c) => c.model) }; };
  let r = await run((m, signal) => (m === W1 ? later(5000, ok('slow'), signal) : ok('backup'))); assert.equal(r.drawings[0].code, 'backup'); assert.equal(stopped, 1); assert.ok(r.notices.includes('The main AI is busy, using a backup.')); assert.equal(r.notice, '', 'the drawing is simply shown');
  r = await run((m, signal) => later(m === W1 ? 120 : 5000, ok('main ' + m), signal)); assert.equal(r.drawings[0].code, 'main ' + W1, 'the slow first one still delivers'); assert.ok(r.asked.length >= 2 && stopped === r.asked.length - 1); assert.deepEqual(r.writing, []);
  r = await run((m, signal) => (m === W1 ? later(150, ok('late'), signal) : BUSY)); assert.equal(r.drawings[0].code, 'late', 'also when every backup is busy'); assert.equal(r.error, '');
  r = await run((m, signal) => (m === W1 ? later(100, BUSY, signal) : m === W2 ? BUSY : DAILY)); assert.equal(r.error, ERRORS.busy, 'busy is said when waiting can help'); assert.equal(r.drawings.length, 0);
  r = await run(async (m, signal, onEvent) => { for (let i = 0; i < 6; i++) { onEvent({ type: 'text', text: 'a\n' }); await later(25, 0, signal); } return ok('steady'); }); assert.deepEqual(r.asked, [W1], 'one that keeps writing is left alone');
});

test('at most two writers are asked while the first is silent; busy ones are remembered, also after a reload', async () => {
  const never = (signal) => new Promise((_, fail) => signal.addEventListener('abort', () => fail(new Error('stopped')))), kept = new Map(), storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } };
  const s = setup({ limits: { start: 20, silent: 5000 }, resting: createResting(storage), over: (p, b, n, signal) => (p ? undefined : never(signal)) }), run = s.job.make('x', 'fast', 3);
  await new Promise((r) => setTimeout(r, 150)); assert.deepEqual(s.calls.map((c) => c.model), [W1, W2]); s.job.cancel(); await run;
  const later = setup({ resting: createResting(storage) }); await later.job.make('x', 'fast', 3); assert.equal(later.calls[0].model, W2, 'the busy one is not waited for again'); assert.equal(later.calls[0].body.effort, 'low');
  let clock = 0; const r = createResting(undefined, () => clock); r.rest('a'); r.rest('b', true); assert.deepEqual(r.order(['a', 'b', 'c']), ['c', 'a', 'b']);
  clock = REST_MS + 1; assert.deepEqual([r.rests('a'), r.rests('b')], [false, true]); r.wake('b'); assert.equal(r.rests('b'), false);
  const broken = createResting({ getItem: () => '{"a":"x","b":9e99}', setItem: () => { throw new Error('full'); } }); assert.equal(broken.rests('a') || broken.rests('b'), false); broken.rest('c'); // no storage is no error
});

test('nobody waits for ever: after the total time the job stops, and a drawing that is there stays', async () => {
  const never = (signal) => new Promise((_, fail) => signal.addEventListener('abort', () => fail(new Error('stopped')))), limits = { start: 5000, silent: 5000, total: 80 };
  const none = setup({ limits, over: (p, b, n, signal) => never(signal) }); await none.job.make('x', 'fast', 3); assert.deepEqual([none.job.get().error, none.job.get().busy], [ERRORS.slow, false]);
  const some = setup({ limits, over: (p, b, n, signal) => (p === '/review' ? never(signal) : undefined) }); await some.job.make('x', 'fast', 3); assert.deepEqual([some.job.get().error, some.job.get().notice, some.job.get().drawings.length], ['', '', 1]);
  const change = setup({ limits, over: (p, b, n, signal) => never(signal) }); await change.job.change({ id: 'l', code: 'old', seconds: 3 }, 'bluer'); assert.deepEqual([change.job.get().error, change.job.get().change], [ERRORS.slow, undefined]);
  // Little time left: nothing new is begun.
  const short = setup({ limits: { ...limits, total: 60000 }, render: async () => ({ error: 'oops' }) }); await short.job.make('x', 'fast', 3); assert.deepEqual(short.steps(), ['write', 'refine']); assert.equal(short.job.get().error, ERRORS.code);
});

test('a small part that does not run: the drawing is shown at once, one call brings the part back', async () => {
  const render = async (code) => ({ frames: { look: [code], thumb: 't' + code }, ...(code === 'c1' ? { missing: ['Line 7, makeThing(3): makeThing is not defined'] } : {}) });
  const run = async (win) => { const s = setup({ render, over: (p, b) => (b.mode === 'compare' ? { status: 200, data: { apiCalls: 1, verdict: { better: b.sets.findIndex((x) => x[0] === win), clearly: true, why: '' } } } : undefined) }), labels = new Set(); s.job.subscribe(() => labels.add(s.job.get().label)); await s.job.make('x', 'fast', 3); return { ...s, labels, state: s.job.get() }; };
  let r = await run('c2'); assert.equal(r.calls.filter((c) => c.path !== '/review').length, 2); assert.match(r.calls.find((c) => c.path === '/refine').body.problems[0].wrong, /makeThing is not defined/); assert.ok(r.labels.has('Adding a missing part…')); assert.equal(r.state.drawings.find((d) => d.id === r.state.picked).code, 'c2'); assert.equal(r.state.notice, '');
  r = await run('c1'); assert.equal(r.state.drawings.find((d) => d.id === r.state.picked).code, 'c1'); assert.match(r.state.notice, /One small part could not be drawn/); assert.equal(r.state.error, '');
  const c = setup({ render }); await c.job.change({ id: 'l', code: 'old', seconds: 3 }, 'bluer'); assert.deepEqual(c.steps(), ['refine', 'change'], 'a change is not repaired for it'); assert.equal(c.job.get().change.drawing.code, 'c1');
});

test('cancel stops at once, asks nothing more and keeps what is finished', async () => {
  let writes = 0, aborted = false, job;
  const s = setup({ over: (p, b, n, signal) => (p === '' && ++writes >= 2 && writes < 4 ? new Promise((_, fail) => { signal.addEventListener('abort', () => { aborted = true; fail(new Error('aborted')); }); setTimeout(() => job.cancel(), 25); }) : undefined) });
  job = s.job; await job.make('x', 'best', 3); const asked = s.calls.length;
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(aborted); assert.equal(s.calls.length, asked); assert.equal(job.get().busy, false); assert.equal(job.get().drawings.length, 1);
  assert.equal(job.get().error, ''); assert.match(job.get().notice, /Stopped/);
  await job.make('z', 'fast', 3); assert.equal(job.get().drawings.length, 2, 'a new run works after a cancel');
});

test('the user can pick another drawing while the job goes on', async () => {
  const { job } = setup(); let chosen;
  job.subscribe(() => { const s = job.get(); if (!chosen && s.drawings.length === 2) { chosen = s.drawings.find((d) => d.name !== 'Drawing 1').id; queueMicrotask(() => job.pick(chosen)); } });
  await job.make('x', 'best', 3); assert.equal(job.get().picked, chosen);
});

test('change: edits the existing code, waits for the user, and says whether it worked', async () => {
  const layer = { id: 'L', code: 'OLD', prompt: 'a ball', seconds: 4 }, { job, calls } = setup();
  await job.change(layer, 'make it blue');
  assert.deepEqual(calls.map((c) => c.path), ['/refine', '/review']);
  assert.deepEqual([calls[0].body.code, calls[0].body.change, calls[0].body.images], ['OLD', 'make it blue', ['OLD']]);
  assert.deepEqual(calls[1].body.sets, [['OLD'], ['c1']]);
  const { change, drawings } = job.get(); assert.equal(change.oldCode, 'OLD'); assert.equal(change.drawing.code, 'c1'); assert.match(change.verdict, /visible/); assert.equal(change.drawing.prompt, 'a ball. make it blue');
  assert.equal(drawings[0].code, 'c1'); job.closeChange(); assert.equal(job.get().change, undefined); assert.equal(job.get().drawings.length, 1, 'refusing keeps the new version in the list');
  const down = setup({ over: () => DAILY }); await down.job.change(layer, 'x'); assert.equal(down.job.get().error, ERRORS.daily); assert.equal(down.job.get().change, undefined);
  const unchecked = setup({ over: (p) => (p === '/review' ? BUSY : undefined) }); await unchecked.job.change(layer, 'x'); assert.match(unchecked.job.get().change.verdict, /could not be checked/); assert.ok(unchecked.job.get().change.drawing);
});

test('routes: a change request reaches the model with the code; the check gets both versions; limits hold', async () => {
  const SET = Array(9).fill('data:image/jpeg;base64,AAAA'), sent = [], realFetch = globalThis.fetch, env = { GEMINI_API_KEY: 'fake-secret', GEMINI_MODELS: 'gemini-4-hydrogen,gemini-3.5-flash-lite', NODE_ENV: 'development', GEMINI_QUOTA_FILE: join(mkdtempSync(join(tmpdir(), 'q-')), 'q.json') }, old = {};
  for (const k in env) { old[k] = process.env[k]; process.env[k] = env[k]; }
  let text = '';
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body); sent.push(JSON.stringify(body)); const out = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }], usageMetadata: {} };
    return String(url).includes('stream') ? new Response('data: ' + JSON.stringify(out) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } }) : Response.json(out);
  };
  const call = async (route, body) => { const r = await route.POST(new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, out: await r.json() }; };
  try {
    text = 'CHANGED 1: blue now\n```js\n// cycle: 1\nfunction draw(ctx,t,w,h){}\n```';
    const base = { prompt: 'a ball', code: 'function draw(){/*old*/}', model: 'gemini::gemini-4-hydrogen' };
    const r = await call(refine, { ...base, change: 'make it blue', images: SET });
    assert.equal(r.status, 200, JSON.stringify(r.out)); assert.deepEqual(r.out.changes, ['blue now']); assert.match(sent[0], /Change the user wants now: make it blue/); assert.match(sent[0], /\/\*old\*\//); assert.match(sent[0], /Make exactly that change/);
    assert.equal((await call(refine, { ...base, change: 'x'.repeat(501) })).status, 400);
    assert.equal((await call(refine, { ...base, model: 'gemini::gemini-4-carbon', change: 'x' })).status, 400);
    text = '{"done":true,"kept":false,"why":"legs moved"}';
    const check = { mode: 'change', reviewer: R1, prompt: 'a ball', change: 'make it blue', sets: [SET, SET] };
    assert.deepEqual((await call(review, check)).out.change, { done: true, kept: false, why: 'legs moved' });
    assert.equal((await call(review, { ...check, change: '' })).status, 400); assert.equal((await call(review, { ...check, sets: [SET] })).status, 400);
    assert.equal(sent.length, 2, 'refused requests never reach the provider');
    // The general check for loose parts: asked for without the request, at most two come back, none is no entry.
    const L = (part) => ({ part, wrong: 'floats', fix: 'join it' }); text = JSON.stringify({ subject: 'a cup', motion: '', unclear: '', loose: [L('a'), L('b'), L('c')] });
    const found = (await call(review, { mode: 'blind', reviewer: R1, prompt: 'SECRET WISH', sets: [SET] })).out.blind; assert.deepEqual(found.loose, [L('a'), L('b')]); assert.match(sent[2], /detached from the thing it belongs to/); assert.ok(!sent[2].includes('SECRET WISH'));
    // Does every main thing look like what it is? Asked in the same call; the answer comes first in the list of repairs.
    assert.match(sent[2], /does it look like what it is, in shape, in colour and in surface/); assert.match(sent[2], /unlike/); const U = { part: 'top', wrong: 'looks like stone', fix: 'soft and green' }; text = JSON.stringify({ subject: 'a cup', loose: [L('a'), L('b')], unlike: [U] });
    assert.deepEqual((await call(review, { mode: 'blind', reviewer: R1, sets: [SET] })).out.blind.loose, [{ ...U, look: true }, L('a')]);
    for (const loose of [[], undefined, 'x', [{}]]) { text = JSON.stringify({ subject: 'a cup', loose }); assert.equal('loose' in (await call(review, { mode: 'blind', reviewer: R1, sets: [SET] })).out.blind, false); }
  } finally { globalThis.fetch = realFetch; for (const k in old) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

test('transparent background: asked for everywhere; a painted backdrop goes back once, then is kept and reported', async () => {
  const draw = (filled) => async (code) => ({ frames: { look: [code], thumb: code, filled: filled(code) } });
  const good = setup({ render: draw((c) => c === 'c1') }); await good.job.make('x', 'fast', 3, 'none');
  assert.deepEqual(good.steps(), ['write', 'refine', 'blind']); assert.equal(good.calls[1].body.effort, 'medium'); assert.match(good.calls[1].body.runError, /must stay transparent/); assert.ok(good.calls.every((c) => c.path === '/refine' || c.body.background === 'none'));
  assert.equal(good.job.get().drawings[0].code, 'c2'); assert.equal(good.job.get().notice, '');
  const stubborn = setup({ render: draw(() => true) }); await stubborn.job.make('x', 'fast', 3, 'none');
  assert.equal(stubborn.job.get().drawings.length, 1); assert.match(stubborn.job.get().notice, /drew a background/);
  const scene = setup({ render: draw(() => true) }); await scene.job.make('x', 'fast', 3); assert.deepEqual(scene.steps(), ['write', 'blind']); assert.equal(scene.calls[0].body.background, 'scene');
});

test('writers get general advice to attach parts, without naming any subject', async () => {
  const { CRAFT } = await import(await mod('app/api/ai/graphics-agent/shared.ts')), advice = CRAFT.split('\n').find((l) => /Attachment/.test(l)); assert.match(advice, /same coordinate system and inside the same transform/);
  for (const word of ['fish', 'cat', 'dog', 'bird', 'car', 'eye', 'fin', 'wing', 'person']) assert.ok(!new RegExp(`\\b${word}s?\\b`, 'i').test(advice), word);
});

test('export: temporal layers only for drawn projects and only where the encoder has them; footage stays as it was', async () => {
  const { pickVideoEncoderConfig } = await import(await mod('src/utils/videoCodecSelect.ts')), old = globalThis.VideoEncoder; let layers = true;
  globalThis.VideoEncoder = { isConfigSupported: async (c) => ({ supported: c.hardwareAcceleration === 'prefer-software' && (!c.scalabilityMode || layers) }) };
  try {
    const footage = await pickVideoEncoderConfig(1280, 720, 30), drawn = await pickVideoEncoderConfig(1280, 720, 30, true); layers = false; const without = await pickVideoEncoderConfig(1280, 720, 30, true);
    assert.equal(footage.scalabilityMode, undefined); assert.ok(!footage.drawn); assert.equal(drawn.scalabilityMode, 'L1T2'); assert.equal(drawn.bitrate, footage.bitrate); assert.equal(drawn.codec, footage.codec);
    assert.equal(without.scalabilityMode, undefined); assert.equal(without.hardwareAcceleration, 'prefer-software');
  } finally { globalThis.VideoEncoder = old; }
});

test('live replies: progress lines, where the time went, the thinking level, and leaving stops the call', async () => {
  const realFetch = globalThis.fetch, env = { GEMINI_API_KEY: 'fake-secret', GEMINI_MODELS: 'gemini-4-hydrogen', NODE_ENV: 'development', GEMINI_QUOTA_FILE: join(mkdtempSync(join(tmpdir(), 'q-')), 'q.json') }, old = {}; for (const k in env) { old[k] = process.env[k]; process.env[k] = env[k]; }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), part = (o) => new TextEncoder().encode('data: ' + JSON.stringify(o) + '\n\n'), sent = []; let hang = false, aborted = 0;
  globalThis.fetch = async (_, init) => { sent.push(JSON.parse(init.body)); if (hang) return new Promise((_, fail) => init.signal.addEventListener('abort', () => { aborted++; fail(init.signal.reason); }));
    return new Response(new ReadableStream({ async start(c) { await wait(30); c.enqueue(part({ candidates: [{ content: { parts: [{ text: 'SECRET THOUGHT', thought: true }] } }] })); await wait(30);
      for (const text of ['```js\nfunction draw(ctx,t,w,h){', 'ctx.fill();}\n```']) { c.enqueue(part({ candidates: [{ content: { parts: [{ text }] } }] })); await wait(20); }
      c.enqueue(part({ candidates: [{ finishReason: 'STOP' }], usageMetadata: { thoughtsTokenCount: 77, candidatesTokenCount: 9 } })); c.close(); } }), { headers: { 'Content-Type': 'text/event-stream' } }); };
  const ask = (more, headers = { Accept: 'application/x-ndjson' }, signal) => route.POST(new Request('http://localhost/api', { method: 'POST', headers, signal, body: JSON.stringify({ prompt: 'a ball', model: W1, ...more }) }));
  try {
    const text = await (await ask({ effort: 'low' })).text(), lines = text.trim().split('\n').map((l) => JSON.parse(l)), done = lines.at(-1), d = done.data.diagnostics;
    assert.deepEqual(lines.map((l) => l.type), ['sent', 'thinking', 'text', 'text', 'done']); assert.ok(!text.includes('SECRET')); assert.equal(lines[1].chars, 14); assert.equal(done.status, 200); assert.equal(done.data.code, 'function draw(ctx,t,w,h){ctx.fill();}');
    assert.ok(d.startMs >= 25 && d.thinkMs >= 25 && d.writeMs >= 15 && d.queueMs < 1000, JSON.stringify(d)); assert.equal(d.thoughtTokens, 77); assert.equal(sent[0].generationConfig.thinkingConfig.thinkingLevel, 'low');
    const plain = await ask({ effort: 'xhigh' }, {}); assert.match(plain.headers.get('content-type'), /application\/json/); assert.equal(sent[1].generationConfig.thinkingConfig.thinkingLevel, 'medium'); assert.equal((await plain.json()).code, done.data.code);
    assert.equal((await route.POST(new Request('http://example.com/api', { method: 'POST', headers: { Accept: 'application/x-ndjson' }, body: '{}' }))).status, 403);
    hang = true; const reader = (await ask({})).body.getReader(); await reader.read(); await wait(20); await reader.cancel(); await wait(20); assert.equal(aborted, 1, 'leaving stops the call to the provider');
  } finally { globalThis.fetch = realFetch; for (const k in old) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

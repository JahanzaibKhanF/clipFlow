import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

// The one prompt box: plan checks, the job, stacking and the route. All model replies are fake.
const require = createRequire(import.meta.url), cache = new Map();
const data = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
async function mod(file) {
  file = resolve(file); if (cache.has(file)) return cache.get(file);
  let code = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/import ['"]server-only['"];?/g, '');
  for (const m of [...code.matchAll(/from ["']([^"']+)["']/g)]) {
    const target = m[1] === 'ollama' ? data('export class Ollama {abort(){}async list(){return {models:[]}}}') : m[1].startsWith('.') ? await mod(resolve(dirname(file), m[1] + '.ts')) : pathToFileURL(require.resolve(m[1])).href;
    code = code.replace(m[0], 'from ' + JSON.stringify(target));
  }
  const url = data(code); cache.set(file, url); return url;
}
const { readPlan, readable, instructionFor, stepWords, editModel, PLANNER_RULES, PLAN_SCHEMA, WHICH } = await import(await mod('src/utils/ai/assistantPlan.ts'));
const { createAssistant, plainError, readEntries, entriesToSave, MAX_SAVED, BAD_PLAN } = await import(await mod('src/utils/ai/assistantJob.ts')), { ERRORS } = await import(await mod('src/utils/ai/animateJob.ts'));
const { behindTitlesZ } = await import(await mod('src/utils/zStack.ts')), { raiseNewLayers } = await import(await mod('src/utils/ai/applyAiDocument.ts'));
const route = await import(await mod('app/api/ai/assistant/route.ts'));
const layer = (ref, kind, name = ref, more = {}) => ({ ref, id: 'id-' + ref, kind, name, start: 0, end: 5, ...more });
const D1 = layer('drawing1', 'drawing', 'a boat'), D2 = layer('drawing2', 'drawing', 'a kite'), T1 = layer('text1', 'text', 'Hello'), V1 = layer('video1', 'video', 'a.mp4');

test('a plan is checked, repaired where that is safe, and refused otherwise', () => {
  const plan = readPlan({ steps: [{ kind: 'draw', what: 'The boat', text: 'a boat on waves' }, { kind: 'edit', doing: 'add', what: 'the title', text: 'Add the title "Hello" at the top' }] }, []);
  assert.deepEqual(plan.steps[0], { kind: 'draw', what: 'the boat', prompt: 'a boat on waves', seconds: 6, start: 0, background: 'scene' });
  assert.equal(stepWords(plan.steps[0], false), 'Drawing the boat'); assert.equal(stepWords(plan.steps[1], true), 'Added the title');
  assert.equal(plan.steps[1].kind, 'edit'); assert.equal(plan.steps[1].layerId, undefined);
  for (const bad of [null, [], {}, { steps: [] }, { steps: 'x' }, { steps: [null] }, { steps: [{ kind: 'fly', text: 'x' }] }, { steps: [{ kind: 'draw' }] }, { steps: [{ kind: 'edit', text: 'x', layer: 'text9' }] }, { steps: Array(5).fill({ kind: 'draw', text: 'x' }) }]) assert.equal(readPlan(bad, [T1]), null, JSON.stringify(bad));
  assert.deepEqual(readPlan({ steps: [], say: 'Choose a photo first.' }, []), { steps: [], say: 'Choose a photo first.' }); assert.equal(readPlan({ steps: [], say: 'I am Gemini.' }, []), null);
  // No absurd numbers, no model names, and the second picture never covers the first.
  const two = readPlan({ steps: [{ kind: 'draw', what: 'Gemini 3 cat', text: 'x', seconds: 9999, start: -3 }, { kind: 'draw', text: 'y' }] }, []).steps;
  assert.deepEqual([two[0].what, two[0].seconds, two[0].start, two[0].background, two[1].background], ['the picture', 60, 0, 'scene', 'none']);
  assert.equal(readPlan({ steps: [{ kind: 'draw', text: 'x' }] }, [V1]).steps[0].background, 'none', 'over a video');
});

test('the right tool for a layer: drawings are redrawn or adjusted, the rest is edited', () => {
  const step = (s, layers = [D1, D2, T1]) => readPlan({ steps: [{ what: 'it', text: 'do it', ...s }] }, layers).steps[0];
  assert.equal(step({ kind: 'change', layer: 'drawing1' }).kind, 'change'); assert.equal(step({ kind: 'change', layer: 'text1' }).kind, 'edit');
  assert.deepEqual([step({ kind: 'edit', layer: 'drawing2', seconds: 10 }).kind, step({ kind: 'edit', layer: 'drawing2', doing: 'remove', text: '' }).kind, step({ kind: 'edit', layer: 'drawing2' }).kind], ['adjust', 'adjust', 'change']);
  assert.equal(step({ kind: 'edit', layer: 'text1', seconds: 10 }).kind, 'edit');
  assert.equal(step({ kind: 'edit', size: 2 }, [D1]).layerId, 'id-drawing1', 'only one layer: no doubt'); assert.equal(step({ kind: 'edit', doing: 'add' }, [D1]).layerId, undefined);
  assert.deepEqual(step({ kind: 'change', among: ['drawing1', 'text1', 'nope'], ask: 'Boat or title?' }).ask, { text: 'Boat or title?', ids: ['id-drawing1', 'id-text1'] });
  assert.equal(step({ kind: 'change', among: ['drawing1', 'drawing2'] }).ask.text, WHICH);
});

/** An assistant whose plans and steps are given by the test. */
function setup(plans, { layers = [D1, D2, T1], run = async () => ({ layers: [] }) } = {}) {
  const asked = [], done = [], project = { layers };
  const a = createAssistant({ pauseMs: 1, layers: () => project.layers, time: () => ({ playhead: 1, total: 5 }), plan: async (r) => { asked.push(r); const p = plans.shift(); return p.status ? p : { status: 200, data: { plan: p } }; }, run: async (step, signal, said) => { const r = await run(step, signal, done.length, said); done.push(step); return r; } });
  return { a, asked, done, project, last: () => a.get().entries.at(-1), states: () => a.get().entries.at(-1).steps.map((s) => s.state) };
}
const draw = (what) => ({ kind: 'draw', what, text: what }), title = { kind: 'edit', doing: 'add', what: 'the title', text: 'Add a title' };

test('steps run in order with plain progress; a failed one can be tried again and finished ones stay', async () => {
  let broken = true; const labels = [], { a, done, last, states, asked } = setup([{ steps: [draw('the boat'), title, draw('the bird')] }, { steps: [title] }], { run: async (s) => { if (s.kind === 'edit' && broken) throw new Error('Daily free limit of 500 calls for gemini-3.5-flash-lite reached.'); return { layers: [s.kind === 'draw' ? 'id-drawing1' : 'id-text1'] }; } });
  a.subscribe(() => labels.at(-1) !== a.get().label && labels.push(a.get().label)); let planned = 0;
  await a.send('  a boat  ', () => { planned++; });
  assert.equal(planned, 1); assert.deepEqual(labels.filter(Boolean), ['Reading your request', 'Drawing the boat, step 1 of 3', 'Adding the title, step 2 of 3']);
  assert.deepEqual(states(), ['done', 'failed', 'waiting']); assert.equal(last().steps[1].error, ERRORS.daily); assert.equal(a.get().busy, false);
  broken = false; await a.retry(last().id); assert.deepEqual(states(), ['done', 'done', 'done']); assert.deepEqual(done.map((s) => s.what), ['the boat', 'the title', 'the bird'], 'the first step ran once');
  await a.send('title bigger'); assert.deepEqual(asked[1].history, [{ said: 'a boat', layers: ['drawing1', 'text1'] }]); assert.ok(!JSON.stringify(asked[1]).includes('id-'), 'ids stay on the page');
});

test('a bad plan, a busy AI or a missing key: a clear sentence, and the words stay in the box', async () => {
  // Four times the same reply: a busy AI is asked again, then two backups.
  for (const [reply, error] of [[{ steps: 5 }, BAD_PLAN], [{ status: 502, data: { code: 'invalid_response' } }, BAD_PLAN], [{ status: 429, data: { code: 'rate_limit', error: 'x' } }, ERRORS.busy], [{ status: 429, data: { code: 'rate_limit', error: 'Daily free limit' } }, ERRORS.daily], [{ status: 503, data: { code: 'configuration' } }, ERRORS.key], [{ steps: [], say: 'Choose a photo first.' }, 'Choose a photo first.']]) {
    const { a } = setup(Array(4).fill(reply)); let planned = 0; await a.send('x', () => { planned++; });
    assert.deepEqual([a.get().error, a.get().entries.length, a.get().busy, planned], [error, 0, false, 0]);
  }
  const a = createAssistant({ layers: () => [], time: () => ({ playhead: 0, total: 0 }), plan: async () => { throw new TypeError('Failed to fetch'); }, run: async () => ({ layers: [] }) });
  await a.send('x'); assert.equal(a.get().error, ERRORS.offline);
});

test('cancel stops at once, keeps finished steps, and can go on later', async () => {
  let hang = true; const { a, states, last } = setup([{ steps: [draw('one'), draw('two')] }], { run: (s, signal, n) => (n === 1 && hang ? new Promise((_, fail) => signal.addEventListener('abort', () => fail(new Error('stopped')))) : Promise.resolve({ layers: [] })) });
  const running = a.send('x'); await new Promise((r) => setTimeout(r, 10)); assert.deepEqual(states(), ['done', 'working']);
  await a.send('second'); assert.equal(a.get().entries.length, 1, 'one request at a time'); a.cancel(); await running;
  assert.deepEqual(states(), ['done', 'stopped']); assert.equal(a.get().busy, false); hang = false; await a.retry(last().id); assert.deepEqual(states(), ['done', 'done']);
  // While the plan is still being made, too, even if the reply never comes.
  const slow = createAssistant({ layers: () => [], time: () => ({ playhead: 0, total: 0 }), plan: () => new Promise(() => {}), run: async () => ({ layers: [] }) }), p = slow.send('x'); slow.cancel(); await p; assert.deepEqual([slow.get().busy, slow.get().error, slow.get().entries.length], [false, '', 0]);
});

test('one short question when the layer is unclear; the answer decides the tool', async () => {
  const vague = { steps: [{ kind: 'change', what: '', text: 'make it blue', among: ['drawing1', 'text1'], ask: 'The boat or the title?' }] };
  const { a, done, last, asked } = setup([vague, vague, { steps: [{ kind: 'change', text: 'blue' }] }]);
  await a.send('make it blue'); assert.deepEqual(last().question, { text: 'The boat or the title?', options: [{ id: 'id-drawing1', name: 'a boat' }, { id: 'id-text1', name: 'Hello' }] }); assert.equal(a.get().busy, false); assert.equal(done.length, 0);
  await a.answer(last().id, 'id-text1'); assert.deepEqual([done[0].kind, done[0].layerId, last().question], ['edit', 'id-text1', undefined]); assert.equal(asked.length, 1, 'no second plan');
  await a.send('again'); const open = last().id; await a.send('a new wish'); assert.equal(a.get().entries.find((e) => e.id === open).question, undefined, 'an old question is over');
  assert.deepEqual(last().question.options.map((o) => o.name), ['a boat', 'a kite'], 'asked even when the planner forgot to');
});

test('a layer that is gone is said, never replaced by another one', async () => {
  const s = setup([{ steps: [{ kind: 'change', layer: 'drawing1', text: 'blue' }] }, { steps: [{ kind: 'change', text: 'blue' }] }], { run: async () => { throw new Error('boom at 0x1'); } });
  await s.a.send('x'); assert.match(s.last().steps[0].error, /did not work/); s.project.layers = [T1]; await s.a.retry(s.last().id); assert.match(s.last().steps[0].error, /no longer in the video/);
  await s.a.send('blue'); assert.match(s.last().steps[0].error, /no drawing/);
});

test('errors are plain and name no model', () => {
  for (const m of ['openrouter/nvidia (HTTP 429)', 'gemini is not configured on this server.', 'No edits applied. Gemini cannot do this.', 'No edits applied. Which text do you mean?', 'The assistant reached the 3-minute limit. Your scene was not changed.', 'Your scene changed while AI was working.', 'TypeError: x is undefined']) assert.ok(!/gemini\b(?!_)|openrouter|nvidia|TypeError|scene/i.test(plainError(m).replace(/GEMINI_\w+/g, '')), plainError(m));
  assert.equal(plainError('No edits applied. Which text do you mean?'), 'Which text do you mean?');
});

test('titles stay readable: a new drawing goes behind them, a new title goes in front of drawings', () => {
  assert.equal(behindTitlesZ([], []), 0); assert.equal(behindTitlesZ([], [2, 5]), 1); assert.equal(behindTitlesZ([-1], []), 0); assert.equal(behindTitlesZ([-1, -3], [0, 4]), -0.5); assert.equal(behindTitlesZ([7], [2]), 1, 'a text that is covered already does not matter');
  const none = { clips: [], texts: [], images: [], blurs: [], shapes: [], brushes: [] }, old = { ...none, texts: [{ id: 'a', zIndex: -1 }] };
  const next = { ...old, texts: [...old.texts, { id: 'b', zIndex: -2 }], shapes: [{ id: 'c', zIndex: -3 }, { id: 'back', zIndex: 50 }] }, r = raiseNewLayers(old, next, [{ zIndex: -8 }]);
  assert.equal(r.texts[0].zIndex, -1); assert.ok(r.texts[1].zIndex < -8 && r.shapes[0].zIndex < r.texts[1].zIndex); assert.equal(r.shapes[1].zIndex, 50, 'placed at the back on purpose'); assert.equal(raiseNewLayers(old, next, []), next);
});

test('edits use a free model, the small one first', () => {
  assert.equal(editModel(['openai::gpt', 'gemini::gemini-4-hydrogen', 'gemini::gemini-3.5-flash-lite', 'qwen2.5:7b']), 'gemini::gemini-3.5-flash-lite');
  assert.equal(editModel(['openai::gpt', 'openrouter::a/b', 'openrouter::a/b:free']), 'openrouter::a/b:free'); assert.equal(editModel(['anthropic::x', 'qwen2.5:7b']), 'qwen2.5:7b'); assert.equal(editModel(['openai::gpt', 'gemini::paid']), undefined);
});

test('route: this computer only, one call to the small free model, only checked plans come back', async () => {
  const realFetch = globalThis.fetch, sent = [], env = { GEMINI_API_KEY: 'fake-secret', GEMINI_MODELS: 'gemini-3.5-flash-lite', NODE_ENV: 'development', GEMINI_QUOTA_FILE: join(mkdtempSync(join(tmpdir(), 'q-')), 'q.json') }, old = {}; for (const k in env) { old[k] = process.env[k]; process.env[k] = env[k]; }
  let answer = { steps: [draw('the boat')] };
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return Response.json({ candidates: [{ content: { parts: [{ text: typeof answer === 'string' ? answer : JSON.stringify(answer) }] }, finishReason: 'STOP' }], usageMetadata: {} }); };
  const ask = async (body, url = 'http://localhost:3000/api/ai/assistant') => { const r = await route.POST(new Request(url, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })); return { status: r.status, text: await r.text() }; };
  const { id: _, ...T } = T1, good = { said: 'a boat', layers: [T], history: [{ said: 'before', layers: ['text1'] }], playhead: 2, total: 5 };
  try {
    const ok = await ask(good); assert.equal(ok.status, 200, ok.text); assert.deepEqual(JSON.parse(ok.text), { plan: { steps: [{ ...draw('the boat'), dimension: '3d' }] }, apiCalls: 1 }, 'the style is always there');
    assert.match(sent[0].url, /models\/gemini-3\.5-flash-lite:generateContent/); const message = JSON.parse(sent[0].body.contents[0].parts[0].text); assert.deepEqual([message.request, message.layers[0].name, message.latestRequests[0].said, message.playhead], ['a boat', 'Hello', 'before', 2]);
    assert.ok(!ok.text.includes('fake-secret')); assert.ok(sent[0].body.generationConfig.responseJsonSchema, 'the shape is enforced');
    for (const bad of ['no json', '[]', { steps: [] }, { steps: [{ kind: 'edit', text: 'x', layer: 'text7' }] }]) { answer = bad; const r = await ask(good); assert.deepEqual([r.status, JSON.parse(r.text).code], [502, 'invalid_response'], JSON.stringify(bad)); }
    const before = sent.length; for (const bad of ['{', {}, { ...good, said: ' ' }, { ...good, said: 'x'.repeat(1001) }, { ...good, layers: Array(41).fill(T) }]) assert.equal((await ask(bad)).status, 400);
    assert.equal((await ask(good, 'http://example.com/api/ai/assistant')).status, 403); process.env.NODE_ENV = 'production'; assert.equal((await ask(good)).status, 404); assert.equal(sent.length, before, 'nothing was sent for refused requests');
  } finally { globalThis.fetch = realFetch; for (const k in old) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

test('AI Director: Gemini calls stay on the free list and count towards the free limits', async () => {
  const director = await import(await mod('app/api/ai/director/route.ts')), { readFile: read } = await import('node:fs/promises');
  const realFetch = globalThis.fetch, file = join(mkdtempSync(join(tmpdir(), 'q-')), 'q.json'), env = { GEMINI_API_KEY: 'fake-secret', GEMINI_MODELS: 'gemini-3.5-flash-lite,gemini-paid', NODE_ENV: 'development', GEMINI_QUOTA_FILE: file }, old = {}; for (const k in env) { old[k] = process.env[k]; process.env[k] = env[k]; }
  let calls = 0; globalThis.fetch = async () => { calls++; return Response.json({ candidates: [{ content: { parts: [{ text: '{"version":1,"summary":"x","operations":[]}' }] }, finishReason: 'STOP' }], usageMetadata: {} }); };
  const scene = { video: [], image: [], text: [], blur: [], shape: [], brush: [], audio: [] }, ask = async (model) => (await director.POST(new Request('http://localhost:3000/api/ai/director', { method: 'POST', body: JSON.stringify({ model, input: { prompt: 'Add the title Hello', scene, canvas: { width: 1280, height: 720 }, totalTime: 5, selectedIds: [] } }) }))).text();
  try {
    assert.match(await ask('gemini::gemini-3.5-flash-lite'), /"type":"result"/); assert.equal(calls, 1); assert.equal(JSON.parse(await read(file, 'utf8')).count['gemini-3.5-flash-lite'], 1);
    assert.match(await ask('gemini::gemini-paid'), /free list/); assert.equal(calls, 1, 'a model that is not free is never called');
  } finally { globalThis.fetch = realFetch; for (const k in old) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

test('an edit step always becomes a complete instruction, whatever the planner wrote into "text"', () => {
  const step = (s, layers = [T1]) => readPlan({ steps: [{ kind: 'edit', doing: 'add', what: 'the title', ...s }] }, layers).steps[0];
  // What really happened: the planner returned only the word to show.
  assert.equal(instructionFor(step({ text: 'Hello' })), 'Add something new: the title.\nDetails: Hello');
  assert.equal(instructionFor(step({ text: 'Hello', words: 'Hello', position: 'top', start: 1, seconds: 4 })), 'Add something new: the title.\nExact words to show: "Hello"\nPosition: top\nStarts at: 1 seconds\nLength: 4 seconds');
  assert.equal(instructionFor(step({ words: 'Say "hi"' })), 'Add something new: the title.\nExact words to show: \u201cSay "hi"\u201d', 'text may even be missing');
  assert.equal(instructionFor(step({ doing: 'change', text: 'Make it bigger', layer: 'text1' }), T1), 'Change the title (the existing layer of kind text named "Hello"; it is selected).\nDetails: Make it bigger');
  assert.equal(instructionFor(step({ doing: 'remove', layer: 'text1', text: '' }), T1).split('\n')[1], 'Details: Remove this layer.');
  const item = PLAN_SCHEMA.properties.steps.items; assert.ok(item.required.includes('doing') && item.properties.words && item.properties.position); assert.match(PLANNER_RULES, /Never only the words to show/);
});

test('the AI Director gets the whole request as background and is told to do one step', async () => {
  const { editorMessages } = await import(await mod('src/utils/ai/editorProtocol.ts')), input = { prompt: 'Add something new: the title.\nDetails: Hello', canvas: { width: 1280, height: 720 }, totalTime: 5, selectedIds: [], scene: {} };
  const user = (i) => editorMessages(i).at(-1).content, full = 'a kite, with the title "Hello" on top';
  assert.match(user(input), /\nRequest: Add something new/); assert.ok(!user(input).includes('Background'));
  const text = user({ ...input, fullRequest: full }); assert.ok(text.includes(JSON.stringify(full))); assert.match(text, /Do ONLY the one step/); assert.ok(text.endsWith('Request: ' + input.prompt));
  // Every run, also after "Try again", hears the request the step came from.
  const heard = []; let broken = true; const { a, last } = setup([{ steps: [title] }], { run: async (s, _, n, said) => { heard.push([said, s.text]); if (broken) throw new Error('x'); return { layers: [] }; } });
  await a.send(full); broken = false; await a.retry(last().id); assert.deepEqual(heard, [[full, 'Add a title'], [full, 'Add a title']]);
});

test('labels like "Clarification request" are never shown; a real question is shown as a question', async () => {
  for (const bad of ['Clarification request', 'Clarification needed.', 'Missing details', 'No operations could be created for this.', 'The targetId is unknown here.', 'Hello?', 'OK.', '']) {
    assert.equal(readable(bad), '', bad); const said = plainError(`No edits applied. ${bad}`); assert.ok(!bad || !said.includes(bad), said); assert.match(said, /^(I am not sure|Nothing had)/);
  }
  for (const good of ['Where should the title go?', 'There is no sound in this video.', '\u0622\u067e \u06a9\u0648\u0646 \u0633\u0627 \u0639\u0646\u0648\u0627\u0646 \u0686\u0627\u06c1\u062a\u06d2 \u06c1\u06cc\u06ba\u061f']) assert.equal(plainError(`No edits applied. ${good}`), good);
  assert.equal(readPlan({ steps: [], say: 'Clarification request' }, []), null); assert.equal(readPlan({ steps: [{ kind: 'change', text: 'x', among: ['drawing1', 'drawing2'], ask: 'Clarification request' }] }, [D1, D2]).steps[0].ask.text, WHICH);
  const { a, last, asked } = setup([{ steps: [title] }, { steps: [title] }], { run: async () => { throw new Error('No edits applied. What should the title say?'); } });
  await a.send('a title'); assert.deepEqual([last().steps[0].asks, last().steps[0].error], [true, 'What should the title say?']);
  await a.send('Hello'); assert.deepEqual(asked[1].history, [{ said: 'a title', layers: [], notDone: ['the title'], asked: 'What should the title say?' }], 'the answer can be understood');
  const down = setup([{ steps: [title] }], { run: async () => { throw new TypeError('Failed to fetch'); } }); await down.a.send('x'); assert.equal(down.last().steps[0].asks, false, 'an error with a question mark is still an error');
});

test('undone steps are marked, the mark goes on redo, and the planner does not count them as done', async () => {
  let n = 0; const { a, last, asked } = setup([{ steps: [draw('the boat'), title] }, { steps: [title] }, { steps: [title] }], { run: async (s) => ({ layers: [s.kind === 'draw' ? 'id-drawing1' : 'id-text1'], change: ++n }) }), marks = () => a.get().entries[0].steps.map((s) => !!s.undone);
  await a.send('x'); a.markUndone(new Set([2])); assert.deepEqual(marks(), [false, true]);
  await a.send('y'); assert.deepEqual(asked[1].history, [{ said: 'x', layers: ['drawing1'], notDone: ['the title'] }]);
  a.markUndone(new Set()); assert.deepEqual(marks(), [false, false]); await a.send('z'); assert.equal(asked[2].history[0].notDone, undefined);
  a.markUndone(new Set([1])); const saved = JSON.parse(JSON.stringify(entriesToSave(a.get().entries))); assert.ok(!JSON.stringify(saved).includes('"change":')); const later = setup([]); later.a.restore(readEntries(saved)); later.a.markUndone(new Set()); assert.deepEqual(later.a.get().entries[0].steps.map((s) => !!s.undone), [true, false], 'kept after a reload'); assert.equal(last().said, 'z');
});

test('the list can be kept: small, nothing left running, and only what this version understands', async () => {
  const step = { step: { kind: 'edit', doing: 'add', what: 'the title', text: 'Hi' }, layers: [] }, e = (said, state, more) => ({ id: 1, said, steps: [{ ...step, state }], ...more });
  assert.equal(readEntries(Array.from({ length: 50 }, (_, i) => e('r' + i, 'done'))).length, MAX_SAVED); assert.equal(readEntries(Array.from({ length: 50 }, (_, i) => e('r' + i, 'done'))).at(-1).said, 'r49');
  assert.deepEqual(entriesToSave([e('a', 'working'), e('b', 'waiting'), e('c', 'waiting', { question: { text: 'Which one?', options: [] } })]).map((x) => x.steps[0].state), ['stopped', 'stopped', 'waiting']);
  for (const bad of [undefined, null, 'x', {}, [null], [{ said: 'x' }], [{ said: 1, steps: [] }], [e('x', 'flying')], [{ said: 'x', steps: [{ state: 'done', layers: [], step: { kind: 'dance', what: 'x' } }] }], [e('x', 'done', { question: { text: 'x' } })]]) assert.deepEqual(readEntries(bad), [], JSON.stringify(bad));
  const { a, done } = setup([{ steps: [title] }]); await a.send('new'); a.restore(readEntries([e('old', 'stopped')])); assert.deepEqual(a.get().entries.map((x) => x.said), ['old', 'new']); assert.equal(new Set(a.get().entries.map((x) => x.id)).size, 2);
  await a.retry(a.get().entries[0].id); assert.equal(done.at(-1).text, 'Hi', 'it can go on after a reload');
  const { rowsToDrop, goneRows } = await import(await mod('src/utils/projectLocalStore.ts')), row = (owner, project, at) => ({ owner, project, at }), H = 3600000;
  assert.deepEqual(rowsToDrop([row('a', '1', 5), row('a', '2', 9), row('a', '3', 1)], 2).map((r) => r.project), ['3']);
  assert.deepEqual(goneRows([row('a', 'kept', 0), row('a', 'gone', 0), row('b', 'other', 0), row('a', 'fresh', 9.5 * H)], 'a', ['kept'], 10 * H).map((r) => r.project), ['gone'], 'never of another account, never a new project');
});

test('the planner is told rules, not subjects', () => { for (const word of ['cat', 'dog', 'fish', 'bird', 'car', 'butterfly', 'person', 'tree']) assert.ok(!new RegExp(`\\b${word}s?\\b`, 'i').test(PLANNER_RULES), word); });

const { createResting } = await import(await mod('src/utils/ai/resting.ts'));
const { askWithBackup, backupModels, busyReason, TRYING } = await import(await mod('src/utils/ai/busyRetry.ts'));
const BUSY = { status: 502, data: { code: 'provider_request', error: 'gemini request failed (HTTP 503). Check model and structured-output compatibility.' } }, DAILY = { status: 429, data: { code: 'rate_limit', error: 'Daily free limit of 500 calls for x reached.' } };

test('a busy AI: short wait, once more, then free backups; anything else fails at once', async () => {
  assert.deepEqual(['gemini request failed (HTTP 503).', 'x (HTTP 429). Rate or quota limit reached.', 'openrouter reported an error (code 429).', 'Daily free limit of 500', 'x (HTTP 400)', 'x (HTTP 401)', 'Provider returned no usable text.'].map((m) => busyReason(m)), ['busy', 'busy', 'busy', 'daily', null, null, null]);
  // Never a big Gemini model, never a paid one.
  assert.deepEqual(backupModels(['gemini::gemini-4-hydrogen', 'openrouter::a/paid', 'openrouter::a/b:free', 'openrouter::openrouter/free', 'openai::gpt', 'openrouter::c/d:free', 'openrouter::e/f:free']), ['openrouter::a/b:free', 'openrouter::c/d:free']);
  assert.deepEqual(backupModels(['openrouter::a/b:free'], 'openrouter::a/b:free'), []);
  const run = async (answers) => { const asked = []; let busy = 0; const signal = new AbortController().signal; const out = await askWithBackup(['main', 'b1', 'b2'], async (m) => { asked.push(m); const a = answers.shift(); if (a !== 'ok') throw new Error(a); return m; }, (e) => busyReason(e.message), { signal, onBusy: () => busy++, pauseMs: 1 }).catch((e) => e.message); return [asked.join(), out, busy]; };
  assert.deepEqual(await run(['ok']), ['main', 'main', 0]); assert.deepEqual(await run(['HTTP 503', 'ok']), ['main,main', 'main', 1]); assert.deepEqual(await run(['HTTP 503', 'HTTP 503', 'ok']), ['main,main,b1', 'b1', 1]);
  assert.deepEqual(await run(['Daily limit', 'ok']), ['main,b1', 'b1', 1], 'waiting does not help today'); assert.deepEqual(await run(['HTTP 503', 'HTTP 429', 'HTTP 429', 'broken']), ['main,main,b1,b2', 'HTTP 503', 1]); assert.deepEqual(await run(['HTTP 401']), ['main', 'HTTP 401', 0]);
  const c = new AbortController(), waiting = askWithBackup(['main', 'b1'], async () => { throw new Error('HTTP 503'); }, (e) => busyReason(e.message), { signal: c.signal, pauseMs: 60000 }); setTimeout(() => c.abort(), 10); await assert.rejects(waiting, { name: 'AbortError' });
});

test('the planner: "The AI is busy, trying again", then a backup plans; one time limit; Cancel works while waiting', async () => {
  const make = (replies, more = {}) => { const asked = [], labels = []; const a = createAssistant({ layers: () => [], time: () => ({ playhead: 0, total: 0 }), plan: async (r) => { asked.push(r); const p = replies.shift(); return p.status ? p : { status: 200, data: { plan: p } }; }, run: async () => ({ layers: [] }), pauseMs: 1, ...more }); a.subscribe(() => labels.at(-1) !== a.get().label && labels.push(a.get().label)); return { a, asked, labels }; };
  const { a, asked, labels } = make([BUSY, BUSY, { steps: [draw('the boat')] }]); await a.send('a boat');
  assert.deepEqual(asked.map((r) => r.backup ?? 0), [0, 0, 1]); assert.deepEqual(labels.filter(Boolean), ['Reading your request', TRYING, 'Drawing the boat']); assert.equal(a.get().entries.length, 1); assert.equal(TRYING, 'The AI is busy, trying again');
  let clock = 0; const timed = make([BUSY, BUSY, BUSY, BUSY], { now: () => (clock += 5000) }); await timed.a.send('x'); const left = timed.asked.map((r) => r.timeoutMs); assert.equal(left.length, 4); assert.ok(left[0] <= 60000 && left.every((t, i) => !i || t < left[i - 1]), left.join()); assert.equal(timed.a.get().error, ERRORS.busy);
  const daily = make([DAILY, { status: 503, data: { code: 'no_backup', error: 'x' } }, { status: 503, data: { code: 'no_backup', error: 'x' } }]); await daily.a.send('x'); assert.deepEqual([daily.asked.map((r) => r.backup ?? 0), daily.a.get().error], [[0, 1, 2], ERRORS.daily]);
  const slow = make([BUSY], { pauseMs: 60000 }), sent = slow.a.send('x'); await new Promise((r) => setTimeout(r, 20)); assert.equal(slow.a.get().label, TRYING); slow.a.cancel(); await sent; assert.deepEqual([slow.a.get().busy, slow.a.get().error, slow.asked.length], [false, '', 1]);
  // For some minutes a busy planner is not waited for; when no backup answers, it is asked after all.
  const resting = createResting(), again = make([BUSY, BUSY, { steps: [draw('the boat')] }, { steps: [draw('the boat')] }, { status: 503, data: { code: 'no_backup', error: 'x' } }, { status: 503, data: { code: 'no_backup', error: 'x' } }, { steps: [draw('the boat')] }], { resting }); for (let i = 0; i < 3; i++) await again.a.send('a boat');
  assert.deepEqual(again.asked.map((r) => r.backup ?? 0), [0, 0, 1, 1, 1, 2, 0]); assert.equal(again.a.get().error, '');
  // The same words while a step waits for its AI.
  const step = make([{ steps: [title] }], { run: async (s, _signal, _said, onBusy) => { onBusy(); return { layers: [] }; } }); await step.a.send('x'); assert.ok(step.labels.includes(TRYING));
});

test('route: the backup is a configured ":free" model, never a big Gemini one, and nothing is asked without one', async () => {
  const realFetch = globalThis.fetch, sent = [], env = { GEMINI_API_KEY: 'g', GEMINI_MODELS: 'gemini-4-hydrogen,gemini-3.5-flash-lite', OPENROUTER_API_KEY: 'o', OPENROUTER_MODELS: 'paid/model,a/b:free', NODE_ENV: 'development', GEMINI_QUOTA_FILE: join(mkdtempSync(join(tmpdir(), 'q-')), 'q.json') }, old = {}; for (const k in env) { old[k] = process.env[k]; process.env[k] = env[k]; }
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return Response.json({ choices: [{ message: { content: JSON.stringify({ steps: [draw('the boat')] }) }, finish_reason: 'stop' }] }); };
  const ask = async (backup) => { const r = await route.POST(new Request('http://localhost:3000/api/ai/assistant', { method: 'POST', body: JSON.stringify({ said: 'a boat', layers: [], history: [], playhead: 0, total: 0, backup, timeoutMs: 5000 }) })); return { status: r.status, data: await r.json() }; };
  try {
    const ok = await ask(1); assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.match(sent[0].url, /openrouter\.ai/); assert.deepEqual([sent[0].body.model, sent[0].body.reasoning], ['a/b:free', { max_tokens: 2000 }]);
    for (const none of [2, 'x', -1, 1e9]) assert.equal((await ask(none)).data.code, 'no_backup'); assert.equal(sent.length, 1);
  } finally { globalThis.fetch = realFetch; for (const k in old) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

test('AI Director: a busy step goes to a backup inside its own time limit; the panel keeps the model that was chosen', async () => {
  const { LocalDirector } = await import(await mod('src/utils/ai/localDirector.ts')), realFetch = globalThis.fetch, bodies = []; let replies;
  const line = (o) => new Response(JSON.stringify(o) + '\n'), busyLine = () => line({ type: 'error', message: 'gemini request failed (HTTP 503). Check model. Your scene was not changed.' }), good = () => line({ type: 'result', text: JSON.stringify({ version: 1, summary: 'x', operations: [] }) });
  globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(init.body)); return replies.shift()(); }; const info = console.info, warn = console.warn, err = console.error; console.info = console.warn = console.error = () => {};
  const input = { prompt: 'x', canvas: { width: 1280, height: 720 }, totalTime: 5, selectedIds: [], scene: {}, model: 'gemini::small' }, go = (more, signal = new AbortController().signal, validate) => new LocalDirector().generate(input, signal, () => {}, validate, undefined, more);
  try {
    let busy = 0, wrong = true; replies = [busyLine, busyLine, good, good];
    // The backup's first answer is invalid: it gets the correction, because calls without an answer do not count.
    await go({ models: ['openrouter::a/b:free'], onBusy: () => busy++ }, undefined, () => { if (wrong) { wrong = false; throw new Error('bad'); } });
    assert.deepEqual(bodies.map((b) => [b.model, !!b.backup, !!b.correction]), [['gemini::small', false, false], ['gemini::small', false, false], ['openrouter::a/b:free', true, false], ['openrouter::a/b:free', true, true]]); assert.equal(busy, 1); assert.ok(bodies.every((b, i) => b.timeoutMs <= 180000 && (!i || b.timeoutMs < bodies[i - 1].timeoutMs)));
    bodies.length = 0; replies = [busyLine]; await assert.rejects(go({}), /HTTP 503/); assert.equal(bodies.length, 1);
    bodies.length = 0; replies = [good]; await go({ models: ['openrouter::a/b:free'] }); assert.deepEqual(bodies.map((b) => b.model), ['openrouter::a/b:free'], 'for some minutes the backup is asked first');
    input.model = 'gemini::other'; bodies.length = 0; replies = [busyLine]; const c = new AbortController(); setTimeout(() => c.abort(), 50); await assert.rejects(go({ models: ['openrouter::a/b:free'] }, c.signal)); assert.equal(bodies.length, 1, 'cancelled while waiting');
  } finally { globalThis.fetch = realFetch; console.info = info; console.warn = warn; console.error = err; }
});

test('a title with a harmless slip is accepted; missing, unknown or contradictory values are still refused', async () => {
  const { parseEditorResponse, editorMessages } = await import(await mod('src/utils/ai/editorProtocol.ts')), canvas = { width: 1280, height: 720 };
  const place = { relativeTo: 'canvas', vertical: 'bottom', horizontal: 'center' }, read = (layout, op = {}, values = {}) => parseEditorResponse(JSON.stringify({ mode: 'edit', version: 1, summary: 'x', operations: [{ action: 'add', layer: 'text', ...(layout ? { layout } : {}), values: { text: 'Hello', textColor: '#FFFFFF', ...values }, ...op }] }), canvas).operations[0];
  const clean = read(place); assert.deepEqual(clean.layout, { relativeTo: 'canvas', anchor: 'bottom-center' });
  for (const more of [{ motion: 'none', duration: 0 }, { duration: 0 }, { motion: 'none', duration: 6 }, { motion: null, duration: null, margin: null }, { anchor: 'bottom-center' }, { horizontal: 'middle' }]) { const { motion, ...rest } = read({ ...place, ...more }).layout; assert.deepEqual(rest, clean.layout, JSON.stringify(more)); }
  assert.equal(read({ ...place, vertical: 'center' }).layout.anchor, 'center'); assert.deepEqual(read({ vertical: 'bottom', horizontal: 'center' }).layout, clean.layout);
  assert.deepEqual(read(undefined, {}, { layout: place }), clean); assert.deepEqual(read(place, { targetId: null }, { fontSize: null }), clean); assert.deepEqual(read(place, { targetId: '' }), clean);
  assert.equal(read({ ...place, motion: 'left-to-right', duration: 2 }).layout.duration, 2, 'the time of a real movement stays');
  for (const [layout, op, values] of [[{ ...place, motion: 'left-to-right', duration: 0 }], [{ ...place, anchor: 'top-left' }], [{ relativeTo: 'canvas', vertical: 'bottom' }], [{ ...place, vertical: 'above' }], [{ ...place, margin: 40 }], [place, { targetId: 'x1' }], [place, {}, { textColor: 'white' }], [place, {}, { glow: 1 }], [place, { action: 'update', targetId: 't' }, { fontSize: null }]])
    assert.throws(() => { const op1 = read(layout, op, values); if (op1.targetId === 'x1') throw new Error('refused when it is applied'); }, JSON.stringify([layout, op, values]));
  assert.throws(() => read({ ...place, vertical: 'above' }), /operations\[0\]\.layout\.vertical: unsupported value; use one of "top", "middle", "bottom"/, 'the correction hears where and what');
  assert.match(editorMessages({ prompt: 'x', canvas, totalTime: 5, selectedIds: [], scene: {} })[0].content, /text that stays in place has motion:"none" and no duration/);
});

test('prompt box: after two refused answers one clean start, inside the same time limit; the panel does not get one', async () => {
  const { LocalDirector } = await import(await mod('src/utils/ai/localDirector.ts')), realFetch = globalThis.fetch, bodies = [], log = [console.info, console.warn, console.error]; console.info = console.warn = console.error = () => {};
  const good = JSON.stringify({ version: 1, summary: 'x', operations: [] }); let replies;
  globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(init.body)); const r = replies.shift(); if (r instanceof Error) return new Response(JSON.stringify({ type: 'error', message: r.message }) + '\n'); return new Response(JSON.stringify({ type: 'result', text: r }) + '\n'); };
  const input = { prompt: 'x', canvas: { width: 1280, height: 720 }, totalTime: 5, selectedIds: [], scene: {}, model: 'gemini::small' }, go = (list, again = true) => { bodies.length = 0; replies = list; return new LocalDirector().generate(input, new AbortController().signal, () => {}, undefined, undefined, { again }); }, kinds = () => bodies.map((b) => (b.correction ? 'correction' : 'clean'));
  try {
    await go([good]); assert.deepEqual(kinds(), ['clean']); await go(['{}', good]); assert.deepEqual(kinds(), ['clean', 'correction']);
    await go(['{}', '{}', good]); assert.deepEqual(kinds(), ['clean', 'correction', 'clean']); assert.ok(bodies[2].timeoutMs < bodies[0].timeoutMs && bodies[0].timeoutMs <= 180000);
    await assert.rejects(go(['{}', '{}', '{}', good]), /could not produce a valid edit/); assert.equal(bodies.length, 3, 'only one clean start');
    await assert.rejects(go(['{}', '{}', good], false), /could not produce a valid edit/); assert.equal(bodies.length, 2, 'the AI Director panel is as before');
    await assert.rejects(go([new Error('Key not accepted.'), good]), /Key not accepted/); assert.equal(bodies.length, 1, 'other errors are not asked again');
  } finally { globalThis.fetch = realFetch; [console.info, console.warn, console.error] = log; }
});

test('"a dark box behind the title": the plan names the layer and the side, for every kind of layer', () => {
  const step = (s, layers = [D1, T1, V1]) => readPlan({ steps: [{ kind: 'edit', doing: 'add', what: 'a dark box', text: 'Add a dark box', ...s }] }, layers).steps[0];
  for (const l of [T1, D1, V1]) { const s = step({ layer: l.ref, place: 'behind' }); assert.deepEqual([s.kind, s.layerId, s.place], ['edit', l.id, 'behind']); assert.equal(stepWords(s, true), 'Added a dark box'); }
  assert.equal(step({ kind: 'change', layer: 'drawing1', place: 'front' }).kind, 'edit', 'the drawing itself is not drawn again');
  assert.equal(step({ layer: 'text1', text: 'Put a dark box behind the title' }).place, 'behind', 'the planner forgot the field'); assert.equal(step({ doing: 'change', layer: 'drawing1', place: 'behind' }).kind, 'change', 'only for new things');
  assert.deepEqual(step({ place: 'behind' }).ask.ids, [D1.id, T1.id, V1.id], 'not guessed'); assert.equal(step({ place: 'behind' }, [T1, layer('audio1', 'audio')]).layerId, T1.id);
  assert.equal(instructionFor(step({ layer: 'text1', place: 'behind' }), T1), 'Add something new: a dark box, behind the existing layer of kind text named "Hello".\nDetails: Add a dark box');
  assert.ok(PLAN_SCHEMA.properties.steps.items.properties.place); assert.match(PLANNER_RULES, /"place":"behind"/);
});

test('the check for missing text looks at what is asked for, not at where it goes', async () => {
  const { assertRequestedOutcomes } = await import(await mod('src/utils/ai/conversation.ts')), doc = { clips: [], texts: [], images: [], blurs: [], shapes: [], brushes: [], audio: [], effects: [] };
  const check = (prompt, op = 'shape') => () => assertRequestedOutcomes({ prompt, selectedIds: [], scene: {} }, { version: 1, summary: '', operations: [{ action: 'add', layer: op }] }, doc, doc);
  for (const fine of ['Add a dark box behind the title', 'add a line under my title', 'Insert a circle in front of the existing text']) assert.doesNotThrow(check(fine), fine);
  for (const missing of ['Add the title "Hello"', 'add a title behind the box', 'Add a box behind the title and add a title at the top', 'write some text over the video']) { assert.throws(check(missing), /requested text/, missing); assert.doesNotThrow(check(missing, 'text')); }
});

test('something new behind or in front of a layer: order, size, place, time and movement', async () => {
  const { placeBeside, boxAround, besideWords } = await import(await mod('src/utils/ai/placeBeside.ts')), canvas = { width: 1280, height: 720 }, box = { x: 500, y: 40, width: 280, height: 60 };
  const T = { id: 't', zIndex: -2 }, before = { clips: [{ id: 'v', zIndex: 0 }], texts: [T], images: [{ id: 'i', zIndex: -1 }], blurs: [], shapes: [], brushes: [], audio: [], effects: [], totalTime: 10 }, drawings = [{ zIndex: -1.5 }, { zIndex: -4 }];
  const fit = boxAround(box, canvas), good = { id: 's', x: 480, y: 30, width: 320, height: 80, zIndex: -9, startTime: 0, endTime: 10 }, at = (o) => ({ x: o.x, y: o.y, width: o.width, height: o.height });
  const put = (shapes, more = {}) => placeBeside(before, { ...before, shapes, texts: [T, ...(more.texts ?? [])] }, { kind: 'text', name: 'Hello', place: 'behind', box, zIndex: -2, start: 2, end: 6, ...more.beside }, drawings, canvas);
  assert.ok(fit.x < box.x && fit.y < box.y && fit.x + fit.width > 780 && fit.y + fit.height > 100); assert.deepEqual(boxAround({ x: 0, y: 0, width: 1280, height: 720 }, canvas), { x: 0, y: 0, width: 1280, height: 720 });
  const kept = put([good]).shapes[0]; assert.ok(kept.zIndex > -2 && kept.zIndex < -1.5, 'behind the title, in front of the drawing'); assert.deepEqual(at(kept), at(good), 'a sensible size stays'); assert.deepEqual([kept.startTime, kept.endTime], [2, 6]);
  // Far away, hidden behind the layer, or never chosen: it gets a border around the layer.
  for (const wrong of [{ x: 0, y: 600, width: 100, height: 50 }, { x: 520, y: 50, width: 100, height: 20 }, { x: 512, y: 288, width: 256, height: 144 }]) assert.deepEqual(at(put([{ ...good, ...wrong }]).shapes[0]), fit);
  const two = put([{ ...good, x: 0, y: 600, width: 100, height: 50 }, { ...good, id: 's2', zIndex: -10, x: 25, y: 610, width: 50, height: 30 }]).shapes; assert.ok(two[0].zIndex > two[1].zIndex && two[1].zIndex > -2); assert.ok(two[1].x > two[0].x && two[1].width < two[0].width, 'parts keep their places');
  const front = put([{ ...good, startTime: 3, endTime: 4 }], { beside: { place: 'front' } }).shapes[0]; assert.ok(front.zIndex < -2 && front.zIndex > -4); assert.deepEqual([front.startTime, front.endTime], [3, 4], 'a chosen time stays');
  assert.ok(put([], { texts: [{ id: 'new', zIndex: -3, startTime: 0, endTime: 10 }], beside: { place: 'front' } }).texts[1].zIndex < -4, 'new words are never covered');
  const motion = [{ prop: 'x', keys: [{ id: 'k', t: 2, value: 0 }, { id: 'l', t: 6, value: 100 }] }, { prop: 'opacity', keys: [{ id: 'o', t: 2, value: 0 }] }], moved = put([good], { beside: { motion } }).shapes[0].keyframes; assert.deepEqual([moved.length, moved[0].keys[1].value, moved[0].keys[0].id !== 'k'], [1, 100, true]);
  assert.equal(put([]).texts[0], T, 'nothing new: nothing is touched'); assert.match(besideWords({ kind: 'text', name: 'Hello', place: 'behind', box, zIndex: 0, start: 2, end: 6 }, canvas), new RegExp(`x ${fit.x}, y ${fit.y}, width ${fit.width}`));
});

test('words that were not sent are kept with the list; older rows still open', async () => {
  const { readKept } = await import(await mod('src/utils/projectLocalStore.ts'));
  assert.deepEqual(readKept([1]), { entries: [1], text: '', added: '' }); assert.deepEqual(readKept(undefined), { entries: undefined, text: '', added: '' }); assert.deepEqual(readKept({ entries: [], text: 'a kite', added: 'Added.' }), { entries: [], text: 'a kite', added: 'Added.' });
});

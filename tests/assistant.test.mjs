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
  const a = createAssistant({ layers: () => project.layers, time: () => ({ playhead: 1, total: 5 }), plan: async (r) => { asked.push(r); const p = plans.shift(); return p.status ? p : { status: 200, data: { plan: p } }; }, run: async (step, signal, said) => { const r = await run(step, signal, done.length, said); done.push(step); return r; } });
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
  for (const [reply, error] of [[{ steps: 5 }, BAD_PLAN], [{ status: 502, data: { code: 'invalid_response' } }, BAD_PLAN], [{ status: 429, data: { code: 'rate_limit', error: 'x' } }, ERRORS.busy], [{ status: 429, data: { code: 'rate_limit', error: 'Daily free limit' } }, ERRORS.daily], [{ status: 503, data: { code: 'configuration' } }, ERRORS.key], [{ steps: [], say: 'Choose a photo first.' }, 'Choose a photo first.']]) {
    const { a } = setup([reply]); let planned = 0; await a.send('x', () => { planned++; });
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
    const ok = await ask(good); assert.equal(ok.status, 200, ok.text); assert.deepEqual(JSON.parse(ok.text), { plan: answer, apiCalls: 1 });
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

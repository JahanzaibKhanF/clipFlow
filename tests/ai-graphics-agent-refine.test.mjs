import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Same TS -> ESM (data: URL) loader as tests/ai-providers.test.mjs / ai-graphics-agent.test.mjs.
const require = createRequire(import.meta.url), cache = new Map();
const data = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const ollama = data(`export class Ollama {abort(){}async list(){return {models:[]}}async show(){return {capabilities:[]}}async *chat(){throw Error('Unexpected Ollama call')}}`);
async function mod(file) {
  file = resolve(file);
  if (cache.has(file)) return cache.get(file);
  let code = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/import ['"]server-only['"];?/g, '');
  for (const m of [...code.matchAll(/from ["']([^"']+)["']/g)]) {
    const name = m[1];
    const replacement = name === 'ollama' ? ollama : name.startsWith('.') ? await mod(resolve(dirname(file), name + '.ts')) : pathToFileURL(require.resolve(name)).href;
    code = code.replace(m[0], 'from ' + JSON.stringify(replacement));
  }
  const url = data(code); cache.set(file, url); return url;
}

const route = await import(await mod('app/api/ai/graphics-agent/refine/route.ts'));
const configs = { OPENROUTER_API_KEY: 'fake-openrouter-secret', OPENROUTER_MODELS: 'nvidia/nemotron-3.5-super-vl:free', NODE_ENV: 'development' };
async function configured(fn, extra = {}) {
  const merged = { ...configs, ...extra }, old = {};
  for (const [k, v] of Object.entries(merged)) { old[k] = process.env[k]; process.env[k] = v; }
  try { return await fn(); } finally { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
const openrouterChoice = (content, reason = 'stop') => ({ choices: [{ message: { content }, finish_reason: reason }], usage: { prompt_tokens: 60, completion_tokens: 20 }, model: 'nvidia/nemotron-3.5-super-vl:free' });
const GOOD_CODE = 'function draw(ctx,t,w,h){ctx.fillRect(0,0,w,h);}';
const IMPROVED_CODE = 'function draw(ctx,t,w,h){ctx.fillStyle="#333";ctx.fillRect(0,0,w,h);}';
const SMALL_SHEET = 'data:image/jpeg;base64,' + Buffer.from('fake-small-jpeg-bytes').toString('base64');
const baseBody = () => ({ prompt: 'a cartoon cat running across a meadow', code: GOOD_CODE, image: SMALL_SHEET, model: 'openrouter::nvidia/nemotron-3.5-super-vl:free' });
const req = (body) => new Request('http://localhost:3000/api/ai/graphics-agent/refine', { method: 'POST', body: JSON.stringify(body) });

test('valid reply: returns critique/satisfied/code, sends the image in OpenRouter image_url format, no secret leaks', () => configured(async () => {
  let calls = 0, sentBody;
  globalThis.fetch = async (url, init) => { calls++; sentBody = JSON.parse(init.body); assert.ok(!init.body.includes('secret')); return Response.json(openrouterChoice(JSON.stringify({ critique: 'The cat is too small.', satisfied: false, code: IMPROVED_CODE }))); };
  try {
    const res = await route.POST(req(baseBody()));
    const out = await res.json();
    assert.equal(res.status, 200);
    assert.equal(out.code, IMPROVED_CODE);
    assert.equal(out.satisfied, false);
    assert.equal(out.critique, 'The cat is too small.');
    assert.ok(!JSON.stringify(out).includes('secret'));
    assert.equal(calls, 1);
    assert.equal(sentBody.max_tokens, 12000);
    assert.deepEqual(sentBody.reasoning, { enabled: false });
    // Diagnosed fix: this route alone opts out of strict provider routing (the Director and
    // every other caller still default to require_parameters:true — see ai-providers.test.mjs).
    assert.deepEqual(sentBody.provider, { require_parameters: false });
    // Image sent as a user message content array in the OpenAI/OpenRouter-compatible shape.
    const userMsg = sentBody.messages.find((m) => m.role === 'user');
    assert.ok(Array.isArray(userMsg.content));
    const imagePart = userMsg.content.find((p) => p.type === 'image_url');
    assert.ok(imagePart, 'expected an image_url content part');
    assert.equal(imagePart.image_url.url, SMALL_SHEET);
    const textPart = userMsg.content.find((p) => p.type === 'text');
    assert.match(textPart.text, /Original request/);
    assert.match(textPart.text, /Current code/);
  } finally { delete globalThis.fetch; }
}));

test('satisfied:true round keeps the same code unchanged, per the model', () => configured(async () => {
  globalThis.fetch = async () => Response.json(openrouterChoice(JSON.stringify({ critique: 'Looks good.', satisfied: true, code: GOOD_CODE })));
  try {
    const res = await route.POST(req(baseBody()));
    const out = await res.json();
    assert.equal(res.status, 200);
    assert.equal(out.satisfied, true);
    assert.equal(out.code, GOOD_CODE);
  } finally { delete globalThis.fetch; }
}));

test('empty reply: retries exactly once and succeeds on the second attempt', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return calls === 1 ? Response.json(openrouterChoice('')) : Response.json(openrouterChoice(JSON.stringify({ critique: 'Better now.', satisfied: false, code: IMPROVED_CODE }))); };
  try {
    const res = await route.POST(req(baseBody()));
    const out = await res.json();
    assert.equal(res.status, 200);
    assert.equal(out.diagnostics.retried, true);
    assert.equal(calls, 2);
  } finally { delete globalThis.fetch; }
}));

test('empty reply twice: fails cleanly after exactly one retry, never loops', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json(openrouterChoice('')); };
  try {
    const res = await route.POST(req(baseBody()));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'empty');
    assert.equal(calls, 2);
  } finally { delete globalThis.fetch; }
}));

test('invalid JSON: rejected with no retry', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json(openrouterChoice('not valid json')); };
  try {
    const res = await route.POST(req(baseBody()));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'invalid_response');
    assert.equal(calls, 1);
  } finally { delete globalThis.fetch; }
}));

test('a prose reply (the model ignoring JSON mode entirely) is rejected as invalid_response, never accepted as a result', () => configured(async () => {
  // Realistic failure mode now that requireParameters:false allows looser upstream routing:
  // a provider that doesn't honor response_format could return plain conversational text
  // instead of JSON. This must still be rejected outright, not parsed-around or half-accepted.
  globalThis.fetch = async () => Response.json(openrouterChoice("Sure! Here's a description of the cat animation: it shows a small orange cat running through a green field under a blue sky."));
  try {
    const res = await route.POST(req(baseBody()));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'invalid_response');
    assert.equal(out.critique, undefined);
    assert.equal(out.satisfied, undefined); // no partial/garbled success fields leak through either
  } finally { delete globalThis.fetch; }
}));

test('oversize image: rejected before any provider contact', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw Error('must not be called'); };
  try {
    const big = 'data:image/jpeg;base64,' + 'A'.repeat(300001);
    const res = await route.POST(req({ ...baseBody(), image: big }));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'size');
    assert.equal(calls, 0);
  } finally { delete globalThis.fetch; }
}));

test('oversize code (the CURRENT code being refined): rejected before any provider contact', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw Error('must not be called'); };
  try {
    const res = await route.POST(req({ ...baseBody(), code: 'x'.repeat(20001) }));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'size');
    assert.equal(calls, 0);
  } finally { delete globalThis.fetch; }
}));

test('oversize code returned by the model: rejected even though the JSON itself was valid', () => configured(async () => {
  globalThis.fetch = async () => Response.json(openrouterChoice(JSON.stringify({ critique: 'ok', satisfied: false, code: 'x'.repeat(20001) })));
  try {
    const res = await route.POST(req(baseBody()));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'size');
  } finally { delete globalThis.fetch; }
}));

test('no key: never contacts the provider', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw Error('must not be called'); };
  delete process.env.OPENROUTER_API_KEY;
  try {
    const res = await route.POST(req(baseBody()));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'configuration');
    assert.equal(calls, 0);
  } finally { delete globalThis.fetch; }
}));

test('request validation (missing prompt/code/image) never contacts a provider', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw Error('must not be called'); };
  try {
    for (const bad of [{ ...baseBody(), prompt: '' }, { ...baseBody(), code: '' }, { ...baseBody(), image: 'not-a-data-url' }]) {
      const res = await route.POST(req(bad));
      assert.equal(res.status, 400);
    }
    assert.equal(calls, 0);
  } finally { delete globalThis.fetch; }
}));

test('dev-only debugUpstream surfaces a safe, truncated upstream summary on an HTTP failure; debugImage reports MIME/size/dimensions; neither ever contains the key', () => configured(async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'Provider returned error', code: 503, metadata: { provider_name: 'NVIDIA', raw: 'y'.repeat(400) } } }), { status: 503 });
  try {
    const res = await route.POST(req({ ...baseBody(), imageWidth: 320, imageHeight: 180 }));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'provider_request');
    assert.equal(out.debugUpstream.message, 'Provider returned error');
    assert.equal(out.debugUpstream.code, 503);
    assert.equal(out.debugUpstream.providerName, 'NVIDIA');
    assert.equal(out.debugUpstream.raw.length, 300); // truncated, not the full 400
    assert.equal(out.debugImage.mimeType, 'image/jpeg');
    assert.equal(out.debugImage.sizeKB, Math.round((SMALL_SHEET.length / 1024) * 10) / 10);
    assert.equal(out.debugImage.width, 320);
    assert.equal(out.debugImage.height, 180);
    assert.ok(!JSON.stringify(out).includes('secret'));
  } finally { delete globalThis.fetch; }
}));

test('debugImage reports width/height as absent when the caller does not send them, and is also present on a successful response', () => configured(async () => {
  globalThis.fetch = async () => Response.json(openrouterChoice(JSON.stringify({ critique: 'Looks fine.', satisfied: true, code: GOOD_CODE })));
  try {
    const res = await route.POST(req(baseBody())); // no imageWidth/imageHeight sent
    const out = await res.json();
    assert.equal(res.status, 200);
    assert.equal(out.diagnostics.debugImage.mimeType, 'image/jpeg');
    assert.equal(out.diagnostics.debugImage.sizeKB, Math.round((SMALL_SHEET.length / 1024) * 10) / 10);
    assert.equal(out.diagnostics.debugImage.width, undefined);
    assert.equal(out.diagnostics.debugImage.height, undefined);
    assert.ok(!JSON.stringify(out).includes('secret'));
  } finally { delete globalThis.fetch; }
}));

test('the provider reason is surfaced without the key, echoed prompt/code, or image data', () => configured(async () => {
  const body = { ...baseBody(), code: 'function draw(ctx,t,w,h){ /* a distinctive line of the current drawing code */ }' };
  const nested = JSON.stringify({ error: { message: `No capacity. key=fake-openrouter-secret Authorization: Bearer abc123 image ${SMALL_SHEET} got: ${body.code}` } });
  for (const reply of [
    () => new Response(JSON.stringify({ error: { message: 'Provider returned error', code: 503, metadata: { provider_name: 'NVIDIA', raw: nested } } }), { status: 503 }),
    () => Response.json({ error: { message: 'Provider returned error', code: 503, metadata: { provider_name: 'NVIDIA', raw: nested } } }),
  ]) {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return reply(); };
    try {
      const res = await route.POST(req(body));
      const text = await res.text(), out = JSON.parse(text);
      assert.ok(!res.ok);
      assert.equal(calls, 1); // no retry
      assert.match(out.debugUpstream.reason, /^No capacity\./);
      for (const leak of ['secret', 'abc123', 'base64', 'distinctive line']) assert.ok(!text.includes(leak), leak);
    } finally { delete globalThis.fetch; }
  }
}));

const PLAN = { subject: 'thing', view: 'side', facing: 'right', travel: 'right', heightFraction: 0.5, aspect: 2, features: ['x'], parts: [{ name: 'core', shape: 'oval', x: 0.5, y: 0.5, w: 1, h: 1, attachedTo: null, color: '#cc4400', motion: '' }], layerOrder: ['core'], background: { description: 'sky', colors: ['#ffffff'] } };
test('measured round: sends numbers, plan and code but no image, and is labelled as measured', () => configured(async () => {
  let sent; globalThis.fetch = async (_, init) => { sent = init.body; return Response.json(openrouterChoice(JSON.stringify({ critique: 'Bigger.', satisfied: false, code: IMPROVED_CODE }))); };
  try {
    const { image, ...rest } = baseBody();
    const res = await route.POST(req({ ...rest, plan: PLAN, measurements: 'Subject too small: 18%' })), out = await res.json();
    assert.equal(res.status, 200); assert.equal(out.feedback, 'measured'); assert.equal(out.apiCalls, 1);
    assert.ok(!sent.includes('image_url')); assert.match(sent, /Subject too small: 18%/); assert.match(sent, /can NOT see the picture/); assert.match(sent, /Subject box/);
  } finally { delete globalThis.fetch; }
}));
test('maxCalls:1 forbids the empty-answer retry, and every provider request is counted', () => configured(async () => {
  globalThis.fetch = async () => Response.json(openrouterChoice(''));
  try {
    assert.equal((await (await route.POST(req({ ...baseBody(), maxCalls: 1 }))).json()).apiCalls, 1);
    assert.equal((await (await route.POST(req(baseBody()))).json()).apiCalls, 2);
    assert.equal((await (await route.POST(req({ ...baseBody(), plan: { nope: 1 } }))).json()).apiCalls, 0); // rejected before any call
  } finally { delete globalThis.fetch; }
}));
const planRoute = await import(await mod('app/api/ai/graphics-agent/plan/route.ts')), codeRoute = await import(await mod('app/api/ai/graphics-agent/route.ts'));
test('plan route returns a validated plan and rejects a bad one; the code route receives it as pixel geometry', () => configured(async () => {
  const model = baseBody().model; let sent, reply = PLAN;
  globalThis.fetch = async (_, init) => { sent = init.body; return Response.json(openrouterChoice(JSON.stringify(reply))); };
  try {
    const out = await (await planRoute.POST(req({ prompt: 'x', model }))).json();
    assert.equal(out.plan.parts[0].name, 'core'); assert.equal(out.apiCalls, 1);
    reply = { ...PLAN, parts: [] }; const bad = await planRoute.POST(req({ prompt: 'x', model }));
    assert.equal(bad.status, 502); assert.match((await bad.json()).error, /1 to 20 parts/);
    reply = { code: GOOD_CODE }; assert.equal((await codeRoute.POST(req({ prompt: 'x', model, plan: PLAN }))).status, 200);
    assert.match(sent, /Subject box: 360x180 px/);
  } finally { delete globalThis.fetch; }
}));

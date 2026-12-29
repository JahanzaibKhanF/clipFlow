import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Same TS -> ESM (data: URL) loader as tests/ai-providers.test.mjs, so this test imports
// the real route handler and provider code, unmodified, with a mocked fetch — no network.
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

const route = await import(await mod('app/api/ai/graphics-agent/route.ts'));
const configs = { OPENROUTER_API_KEY: 'fake-openrouter-secret', OPENROUTER_MODELS: 'nvidia/nemotron-3.5-super-vl:free', NODE_ENV: 'development' };
async function configured(fn, extra = {}) {
  const merged = { ...configs, ...extra }, old = {};
  for (const [k, v] of Object.entries(merged)) { old[k] = process.env[k]; process.env[k] = v; }
  try { return await fn(); } finally { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
const openrouterChoice = (content, reason = 'stop') => ({ choices: [{ message: { content }, finish_reason: reason }], usage: { prompt_tokens: 40, completion_tokens: 12 }, model: 'nvidia/nemotron-3.5-super-vl:free' });
const req = (body) => new Request('http://localhost:3000/api/ai/graphics-agent', { method: 'POST', body: JSON.stringify(body) });
const GOOD_CODE = 'function draw(ctx,t,w,h){ctx.fillStyle="#fff";ctx.fillRect(0,0,w,h);}';

test('valid reply: returns the code, gives the writer room (reasoning on, high limit, no forced JSON), no secret leaks', () => configured(async () => {
  let calls = 0, body;
  globalThis.fetch = async (url, init) => { calls++; body = JSON.parse(init.body); assert.ok(!init.body.includes('secret')); return Response.json(openrouterChoice(JSON.stringify({ code: GOOD_CODE }))); };
  try {
    const res = await route.POST(req({ prompt: 'a cartoon cat running across a meadow', model: 'openrouter::nvidia/nemotron-3.5-super-vl:free' }));
    const out = await res.json();
    assert.equal(res.status, 200);
    assert.equal(out.code, GOOD_CODE);
    assert.equal(out.diagnostics.retried, false);
    assert.ok(!JSON.stringify(out).includes('secret'));
    assert.equal(calls, 1);
    assert.equal(body.max_tokens, 32000);
    assert.deepEqual(body.reasoning, { max_tokens: 4000 });
    assert.equal(body.response_format, undefined);
    assert.ok(!/compact|JSON/i.test(body.messages[0].content));
  } finally { delete globalThis.fetch; }
}));

test('empty reply: retries exactly once and succeeds on the second attempt', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return calls === 1 ? Response.json(openrouterChoice('')) : Response.json(openrouterChoice(JSON.stringify({ code: GOOD_CODE }))); };
  try {
    const res = await route.POST(req({ prompt: 'a cartoon cat', model: 'openrouter::nvidia/nemotron-3.5-super-vl:free' }));
    const out = await res.json();
    assert.equal(res.status, 200);
    assert.equal(out.code, GOOD_CODE);
    assert.equal(out.diagnostics.retried, true);
    assert.equal(calls, 2);
  } finally { delete globalThis.fetch; }
}));

test('empty reply twice: fails cleanly after exactly one retry, never loops', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json(openrouterChoice('')); };
  try {
    const res = await route.POST(req({ prompt: 'a cartoon cat', model: 'openrouter::nvidia/nemotron-3.5-super-vl:free' }));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'empty');
    assert.equal(calls, 2);
  } finally { delete globalThis.fetch; }
}));

test('invalid JSON: rejected with no retry', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json(openrouterChoice('not valid json at all')); };
  try {
    const res = await route.POST(req({ prompt: 'a cartoon cat', model: 'openrouter::nvidia/nemotron-3.5-super-vl:free' }));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'invalid_response');
    assert.equal(calls, 1);
  } finally { delete globalThis.fetch; }
}));

test('oversize code: rejected even though the JSON itself was valid', () => configured(async () => {
  globalThis.fetch = async () => Response.json(openrouterChoice(JSON.stringify({ code: 'x'.repeat(60001) })));
  try {
    const res = await route.POST(req({ prompt: 'a cartoon cat', model: 'openrouter::nvidia/nemotron-3.5-super-vl:free' }));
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
    const res = await route.POST(req({ prompt: 'a cartoon cat', model: 'openrouter::nvidia/nemotron-3.5-super-vl:free' }));
    const out = await res.json();
    assert.ok(!res.ok);
    assert.equal(out.code, 'configuration');
    assert.equal(calls, 0);
  } finally { delete globalThis.fetch; }
}));

test('request validation never contacts a provider', () => configured(async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw Error('must not be called'); };
  try {
    for (const bad of [{ prompt: '', model: 'openrouter::nvidia/nemotron-3.5-super-vl:free' }, { prompt: 'ok', model: '' }, '{bad']) {
      const res = await route.POST(typeof bad === 'string' ? new Request('http://localhost:3000/api/ai/graphics-agent', { method: 'POST', body: bad }) : req(bad));
      assert.equal(res.status, 400);
    }
    assert.equal(calls, 0);
  } finally { delete globalThis.fetch; }
}));

// The guarded second try for 3D code: what is changed in the code, and that it means the same. No browser, no model calls.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
const load = async (file) => import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64'));
const { ACORN_URL, SOFTEN_WORKER } = await load('src/utils/ai/threeSoften.ts'), { MISTAKES, CAMERA, LIGHT, CLEAR } = await import('./three-scenes.mjs'), { PROOF } = await import('./library-scenes.mjs');
const source = await readFile('public' + ACORN_URL, 'utf8'), acorn = {}; new Function('exports', 'module', source)(acorn, {});
const soften = new Function(SOFTEN_WORKER + ';return soften')();
const run = (code) => { const r = soften(acorn, code), skipped = []; return { value: new Function('skip$', r.code)((i, e) => skipped.push(`${r.places[i].line} ${e.message}`)), skipped }; };

test('the parser keeps its licence and its name has the version', () => { assert.match(source, /MIT License/); assert.equal(acorn.version, /acorn-([\d.]+)\.js/.exec(ACORN_URL)[1]); });

test('correct code means the same with guards', () => {
  const code = `'use strict';
    const {a, b = 2, ...rest} = {a: 1, c: 3}, [x, , y = 7] = [5]; let u, v = 1; var w;
    const fns = []; for (let i = 0; i < 3; i++) { const j = i * 2; fns.push(() => i + j); }
    outer: for (const p of [1, 2, 3]) { for (const q of [1, 2]) { if (q === 2) continue outer; if (p === 3) break outer; v += p * q } }
    const pick = (n) => { switch (n) { case 1: { return 'one' } case 2: const k = 'two'; return k; default: return 'more' } };
    class P { constructor(n) { this.n = n } get twice() { return this.n * 2 } }
    class Q extends P { constructor() { super(4); this.m = 1 } }
    function* three() { yield 1; yield 2 } do { v++ } while (v < 10)
    const later = function () { if (u) return 1; else return 2 }; let t = 0; while (t < 3) t++
    try { throw new Error('mine') } catch (e) { u = e.message } finally { w = 1 }
    return JSON.stringify([a, b, rest, x, y, u, v, w, fns.map((f) => f()), [1, 2, 3].map(pick), new P(3).twice, new Q().n + new Q().m, [...three()], later(), t, pick.name])`;
  const r = run(code); assert.equal(r.value, new Function(code)()); assert.deepEqual(r.skipped, []);
});

test('only the wrong statement is left out', () => {
  const r = run("const out = []; out.push(1)\nmissing.call()\nconst bad = nothing.here, good = 2; out.push(good)\nfor (const i of [1, 2]) { nope(i); out.push(i * 10) }\nconst f = (n) => { wrong(); return n }; out.push(f(5)); if (bad) out.push('never'); else out.push(typeof bad); return out");
  assert.deepEqual(r.value, [1, 2, 10, 20, 5, 'undefined']); assert.deepEqual([...new Set(r.skipped)], ['2 missing is not defined', '3 nothing is not defined', '4 nope is not defined', '5 wrong is not defined']);
  assert.throws(() => soften(acorn, 'function build( {'), SyntaxError);
});

test('every scene of the tests stays valid code', () => { for (const code of [CAMERA, LIGHT, CLEAR, ...Object.values(MISTAKES), ...Object.values(PROOF).flatMap((p) => p.slice(0, 2))]) new Function('skip$', soften(acorn, code).code); });

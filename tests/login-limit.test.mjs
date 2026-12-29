import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
const source = (await readFile(new URL('../src/lib/loginLimit.ts', import.meta.url), 'utf8')).replace(/^import .*"(next\/server|\.\/db)";$/gm, '');
const { clientAddress } = await import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText).toString('base64'));

test('the address of a visitor cannot be made up with x-forwarded-for', () => {
  const of = (h) => clientAddress(new Headers(h));
  assert.equal(of({ 'x-nf-client-connection-ip': '9.9.9.9', 'x-forwarded-for': '1.1.1.1' }), '9.9.9.9');
  assert.equal(of({ 'x-forwarded-for': 'made-up, 2.2.2.2' }), '2.2.2.2'); assert.equal(of({}), 'unknown');
});

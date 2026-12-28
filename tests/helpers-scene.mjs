// Loads a TypeScript module with its relative imports, for node --test.
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import ts from 'typescript';
const cache = new Map();
async function url(file) {
  file = resolve(file); if (cache.has(file)) return cache.get(file);
  let code = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/import ['"]server-only['"];?/g, '');
  for (const m of [...code.matchAll(/from ["']([^"']+)["']/g)]) {
    const to = m[1].startsWith('.') ? await url(resolve(dirname(file), m[1] + '.ts')) : m[1].startsWith('node:') ? m[1] : import.meta.resolve(m[1]);
    code = code.replace(m[0], 'from ' + JSON.stringify(to));
  }
  const out = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64'); cache.set(file, out); return out;
}
export const loadTs = async (file) => import(await url(file));

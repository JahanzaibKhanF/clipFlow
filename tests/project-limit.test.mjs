// How many projects an account may have: PROJECT_LIMIT, or 3. The real route with a stand-in database; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = ts.transpileModule(await readFile('app/api/projects/route.ts', 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const stubs = `const { sql, NextResponse } = globalThis.__projects, getCurrentUser = async () => ({ id: 'u' }), deleteOldCloudCopies = async () => {}, markCloudCopies = async () => {}, ownBgPublicIds = () => [];\n`;
const db = { count: 0, inserted: 0 };
globalThis.__projects = {
  NextResponse: { json: (data, init) => ({ status: init?.status ?? 200, data }) },
  sql: async (strings) => { const q = strings.join('?'); if (q.includes('COUNT(*)')) return [{ count: db.count }]; if (q.includes('INSERT INTO projects')) { db.inserted++; return [{ id: 'new' }]; } return []; },
};
let n = 0;
/** The limit is read when the server starts, so every value gets a fresh copy of the route. */
async function route(limit) {
  const before = process.env.PROJECT_LIMIT; if (limit === undefined) delete process.env.PROJECT_LIMIT; else process.env.PROJECT_LIMIT = limit;
  try { return await import('data:text/javascript;base64,' + Buffer.from(stubs + source.replace(/^import .*$/gm, '') + `\n// ${++n}`).toString('base64')); }
  finally { if (before === undefined) delete process.env.PROJECT_LIMIT; else process.env.PROJECT_LIMIT = before; }
}
const create = (r, count) => { db.count = count; return r.POST({ json: async () => ({ name: 'x' }) }); };

test('the project limit is PROJECT_LIMIT, and 3 when it is missing or no number', async () => {
  for (const [value, limit] of [[undefined, 3], ['', 3], ['many', 3], ['0', 3], ['5', 5], ['20', 20]]) assert.equal((await (await route(value)).GET({})).data.limit, limit, String(value));
});
test('a new project is refused exactly at the limit, and the message names it', async () => {
  for (const [value, limit] of [[undefined, 3], ['5', 5]]) {
    const r = await route(value); db.inserted = 0;
    assert.equal((await create(r, limit - 1)).status, 201); assert.equal(db.inserted, 1);
    const refused = await create(r, limit); assert.equal(refused.status, 403); assert.match(refused.data.error, new RegExp(`the ${limit}-project limit`)); assert.equal(db.inserted, 1, 'nothing is stored');
  }
});

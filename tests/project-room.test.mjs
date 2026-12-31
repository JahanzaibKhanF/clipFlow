// The rules when all projects of an account are used. No network, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const code = ts.transpileModule(await readFile('src/utils/projectRoom.ts', 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { createProjectRoom } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const tick = () => new Promise((r) => setTimeout(r, 5));
function setup(ids, { limit = 3 } = {}) {
  const s = { ids: [...ids], calls: [], saved: 0, fail: null };
  s.room = createProjectRoom({ onRoom: () => { s.saved++; }, fetch: async (path, init) => {
    s.calls.push(`${init?.method ?? 'GET'} ${path}`); if (s.fail) { if (s.fail === 'offline') throw new Error('x'); return { ok: false, status: s.fail, json: async () => ({}) }; }
    if (init?.method === 'DELETE') { s.ids = s.ids.filter((i) => !path.endsWith('/' + i)); return { ok: true, status: 200, json: async () => ({}) }; }
    return { ok: true, status: 200, json: async () => ({ projects: s.ids.map((id) => ({ id, name: id })), limit }) };
  } });
  s.deleted = () => s.calls.filter((c) => c.startsWith('DELETE')); return s;
}

test('with room, or when the list cannot be read, work starts without a question', async () => {
  const s = setup(['a', 'b']); assert.equal(await s.room.before('u'), true); assert.equal(s.room.get().asking, null);
  for (const fail of [500, 401, 'offline']) { const f = setup(['a', 'b', 'c']); f.fail = fail; assert.equal(await f.room.before('u'), true, String(fail)); }
  const old = setup(['a', 'b', 'c'], { limit: null }); assert.equal(await old.room.before('u'), true);
});

test('without room the work waits for the choice, and only the picked project is deleted', async () => {
  const s = setup(['a', 'b', 'c']); let went; const work = s.room.before('u').then((g) => { went = g; }); assert.equal(s.room.before('u'), s.room.before('u'), 'two clicks are one question');
  await tick(); assert.equal(s.room.get().asking, 'before'); assert.equal(went, undefined); assert.deepEqual(s.deleted(), []);
  await s.room.remove('unknown'); assert.deepEqual(s.deleted(), []);
  await s.room.remove('b'); await work; assert.equal(went, true); assert.deepEqual(s.deleted(), ['DELETE /api/projects/b']); assert.deepEqual(s.ids, ['a', 'c']); assert.equal(s.room.get().asking, null);
});

test('cancel starts nothing and asks again; going on without saving is asked once per account', async () => {
  const s = setup(['a', 'b', 'c']), first = s.room.before('u'); await tick(); s.room.cancel(); assert.equal(await first, false);
  const second = s.room.before('u'); await tick(); s.room.decline(); assert.equal(await second, true); assert.equal(await s.room.before('u'), true);
  await s.room.later('u'); assert.equal(s.room.get().asking, null, 'a refused save does not nag'); await s.room.later('u', true); assert.equal(s.room.get().asking, 'later', 'the user can ask for it');
  s.room.cancel(); assert.equal(s.room.get().asking, 'later'); s.room.decline(); await s.room.later('someone else'); assert.equal(s.room.get().asking, 'later'); assert.deepEqual(s.deleted(), []);
});

test('a refused save: deleting makes room and saves the open work; a failed delete changes nothing', async () => {
  const s = setup(['a', 'b', 'c']); await s.room.later('u'); s.fail = 500; await s.room.remove('a'); assert.match(s.room.get().error, /Nothing was changed/); assert.equal(s.room.get().projects.length, 3); assert.equal(s.saved, 0);
  s.fail = null; await s.room.remove('a'); assert.equal(s.saved, 1); assert.equal(s.room.get().asking, null);
  const gone = setup(['a', 'b', 'c']); await gone.room.later('u'); gone.fail = 404; await gone.room.remove('a'); assert.equal(gone.saved, 1, 'already deleted elsewhere');
});

test('more projects than allowed: it stays open until there is room; room made elsewhere saves at once', async () => {
  const s = setup(['a', 'b', 'c', 'd']); await s.room.later('u'); await s.room.remove('a'); assert.equal(s.room.get().asking, 'later'); assert.equal(s.saved, 0); await s.room.remove('b'); assert.equal(s.saved, 1);
  const e = setup(['a', 'b']); await e.room.later('u'); assert.deepEqual([e.room.get().asking, e.saved], [null, 1]);
  const o = setup(['a', 'b', 'c']); o.fail = 'offline'; await o.room.later('u'); assert.match(o.room.get().error, /still open here/); o.fail = null; await o.room.reload(); assert.equal(o.room.get().projects.length, 3); assert.equal(o.room.get().error, '');
});

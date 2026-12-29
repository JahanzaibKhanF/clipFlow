import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
const load = async (path) => import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(await readFile(new URL('../' + path, import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText).toString('base64'));
const { createProjectSaver, SAVE_AFTER_MS, RETRY_AFTER_MS } = await load('src/utils/projectSaver.ts'), { keepMedia } = await load('src/utils/keepMedia.ts'), { ownBgPublicIds } = await load('src/lib/bgRemovedAssets.ts');
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
/** A server with one project; `answer` can take over a request. */
function setup({ signedIn = true } = {}) {
  const s = { doc: ['a'], calls: [], events: [], answer: null, stamp: 0 };
  const ports = { signedIn, snapshot: () => ({ aspectRatio: '16:9', hasContent: s.doc.length > 0, projectJson: { texts: [...s.doc], fps: s.fps } }),
    fetch: async (path, init) => { const call = { path, method: init.method, keepalive: init.keepalive, body: JSON.parse(init.body) }; s.calls.push(call); const own = await s.answer?.(call); const [status, data] = own ?? [200, { project: { id: 'p1', updated_at: 'v' + ++s.stamp } }]; return { ok: status < 300, status, json: async () => data }; },
    onCreated: (id) => { s.events.push('created ' + id); }, onLimit: () => { s.events.push('limit'); }, onSignedOut: () => { s.events.push('signed out'); }, onGone: () => { s.events.push('gone'); }, onConflict: () => { s.events.push('conflict'); } };
  s.saver = createProjectSaver(ports); s.edit = (...doc) => { s.doc = doc; s.saver.changed(); }; s.last = () => s.calls.at(-1)?.body.projectJson.texts; return s;
}
const quiet = (t) => { t.mock.timers.enable({ apis: ['setTimeout'] }); t.mock.method(console, 'error', () => {}); return async (ms) => { t.mock.timers.tick(ms); await tick(); }; };

test('an edit made while a save runs is saved afterwards, and "saved" is only said when it is true', async (t) => {
  const pass = quiet(t), s = setup(); let release; s.answer = () => new Promise((r) => { release = () => r(undefined); });
  s.edit('a'); assert.equal(s.saver.get().status, 'unsaved'); await pass(SAVE_AFTER_MS); assert.equal(s.saver.get().status, 'saving'); assert.equal(s.calls.length, 1);
  s.edit('a', 'b'); await pass(SAVE_AFTER_MS); assert.equal(s.calls.length, 1, 'never two saves at once');
  s.answer = null; release(); await tick(); assert.equal(s.saver.get().status, 'unsaved'); await pass(SAVE_AFTER_MS);
  assert.deepEqual(s.last(), ['a', 'b']); assert.equal(s.calls[1].method, 'PUT', 'the new id is known at once: no second project'); assert.equal(s.saver.get().status, 'saved'); assert.deepEqual(s.events, ['created p1']);
});
test('a failed save is tried again without a new edit', async (t) => {
  const pass = quiet(t), s = setup(); s.answer = () => [500, { error: 'no database' }]; s.edit('a'); await pass(SAVE_AFTER_MS); assert.deepEqual([s.saver.get().status, s.saver.get().error], ['error', 'no database']);
  s.answer = null; await pass(RETRY_AFTER_MS); assert.equal(s.saver.get().status, 'saved'); assert.equal(s.saver.get().error, null);
});
test('a project that was emptied is saved as empty; an empty new one is not created; an unchanged one is not saved', async (t) => {
  const pass = quiet(t), s = setup(); s.edit(); await pass(SAVE_AFTER_MS); assert.equal(s.calls.length, 0);
  s.doc = ['a']; s.saver.opened('p9', 'v0'); s.fps = 30; s.edit('a'); await pass(SAVE_AFTER_MS); assert.equal(s.calls.length, 0, 'opening is not editing');
  s.edit(); await pass(SAVE_AFTER_MS); assert.deepEqual(s.last(), []); assert.equal(s.calls[0].path, '/api/projects/p9'); assert.equal(s.calls[0].body.baseUpdatedAt, 'v0');
});
test('closing the page: small projects are sent along, everything that cannot be saved is asked about', async (t) => {
  const pass = quiet(t), s = setup(); assert.equal(s.saver.leaving(), true, 'never saved yet'); s.edit('a'); await pass(SAVE_AFTER_MS); assert.equal(s.saver.leaving(), false); assert.equal(s.calls.length, 1, 'nothing to send');
  s.edit('b'); assert.equal(s.saver.leaving(false), true, 'offline'); assert.equal(s.saver.leaving(), false); assert.equal(s.calls[1].keepalive, true); await tick(); assert.equal(s.saver.dirty(), false, 'the user stayed: nothing is sent twice');
  s.edit('x'.repeat(70000)); assert.equal(s.saver.leaving(), true, 'too large for a closing page');
  const guest = setup({ signedIn: false }); assert.equal(guest.saver.leaving(), true); assert.equal(await guest.saver.save(), false); guest.doc = []; assert.equal(guest.saver.leaving(), false); assert.equal(guest.calls.length, 0);
});
test('project limit, ended session, deleted project and a newer version elsewhere never overwrite or lose work', async (t) => {
  const pass = quiet(t), s = setup(); s.answer = () => [403, { error: 'limit' }]; s.edit('a'); await pass(SAVE_AFTER_MS); assert.equal(s.saver.get().limitReached, true); s.answer = null; s.saver.slotFreed(); await tick(); assert.equal(s.saver.get().status, 'saved');
  s.answer = () => [401, {}]; s.edit('b'); await pass(SAVE_AFTER_MS); assert.equal(s.saver.get().status, 'error'); s.answer = null; assert.equal(await s.saver.save(), true); assert.deepEqual(s.last(), ['b']);
  s.answer = (c) => (c.method === 'PUT' ? [404, { error: 'not found' }] : [201, { project: { id: 'p2', updated_at: 'n' } }]); s.edit('c'); await pass(SAVE_AFTER_MS); assert.equal(s.saver.get().projectId, 'p2'); assert.deepEqual(s.last(), ['c']);
  s.answer = () => [409, { error: 'newer' }]; s.edit('d'); await pass(SAVE_AFTER_MS); const n = s.calls.length; s.edit('e'); await pass(RETRY_AFTER_MS); assert.equal(s.calls.length, n, 'paused until the user chooses'); assert.equal(s.saver.leaving(), true);
  s.answer = null; assert.equal(await s.saver.keepMine(), true); assert.deepEqual(s.last(), ['e']); assert.equal(s.calls.at(-1).body.baseUpdatedAt, undefined); assert.deepEqual(s.events, ['limit', 'created p1', 'signed out', 'gone', 'created p2', 'conflict']);
});
test('undo keeps files linked; only own cloud files are named for deletion', () => {
  const doc = keepMedia({ clips: [{ id: 'c', src: '' }, { id: 'd', src: 'old' }, { id: 'e', src: '' }], images: [{ id: 'i', src: '' }] }, { clips: new Map([['c', 'blob:c'], ['d', 'blob:d']]), images: new Map([['i', { src: 'blob:i', image: 'file' }]]) });
  assert.deepEqual(doc.clips.map((c) => c.src), ['blob:c', 'old', '']); assert.deepEqual(doc.images[0], { id: 'i', src: 'blob:i', image: 'file' });
  const clip = (publicId) => ({ bgRemoved: { publicId } }); assert.deepEqual(ownBgPublicIds({ clips: [clip('clipflow/bg-removed/u1/a'), clip('clipflow/bg-removed/u11/b'), clip('clipflow/bg-removed/u2/c'), clip(5), null, {}] }, 'u1'), ['clipflow/bg-removed/u1/a']); assert.deepEqual(ownBgPublicIds(null, 'u1'), []);
});

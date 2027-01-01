// The hidden library of 3D drawings: its files, its licenses, and which files a drawing loads. No network, no browser.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import ts from 'typescript';
const js = async (name) => ts.transpileModule(await readFile(`src/utils/ai/${name}.ts`, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const { LIBRARY_FILES } = await import(url(await js('libraryList')));

test('every library file exists, is unchanged, and nothing else lies there', async () => {
  const listed = Object.values(LIBRARY_FILES).map((f) => f.file).sort(); assert.deepEqual((await readdir('public/library')).sort(), listed);
  let all = 0;
  for (const [name, f] of Object.entries(LIBRARY_FILES)) {
    const bytes = await readFile('public/library/' + f.file); all += bytes.length;
    assert.equal(f.file, `${name}.${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.bin`); assert.equal(f.bytes, bytes.length);
    const raw = gunzipSync(bytes), head = raw.readUInt32LE(0); JSON.parse(raw.subarray(4, 4 + head).toString());
  }
  assert.ok(all < 25 * 1048576, 'at most 25 MB');
});
test('pictures are at most 1024 px', async () => {
  for (const f of Object.values(LIBRARY_FILES)) {
    const raw = gunzipSync(await readFile('public/library/' + f.file)); let seen = 0;
    for (let at = raw.indexOf('RIFF'); at >= 0; at = raw.indexOf('RIFF', at + 4)) { // every picture is a WebP file of its own
      if (raw.toString('latin1', at + 8, at + 12) !== 'WEBP') continue; const kind = raw.toString('latin1', at + 12, at + 16), d = at + 20; seen++;
      const size = kind === 'VP8X' ? [raw.readUIntLE(d + 4, 3) + 1, raw.readUIntLE(d + 7, 3) + 1] : kind === 'VP8L' ? [(raw.readUInt32LE(d + 1) & 0x3fff) + 1, ((raw.readUInt32LE(d + 1) >> 14) & 0x3fff) + 1] : [raw.readUInt16LE(d + 6) & 0x3fff, raw.readUInt16LE(d + 8) & 0x3fff];
      assert.ok(size[0] <= 1024 && size[1] <= 1024, f.file + ' ' + size);
    }
    if (f.kind !== 'model') assert.ok(seen >= 1, f.file);
  }
});
test('every item is named in the license list with its source and CC0', async () => {
  const rows = (await readFile('docs/library/LICENSES.md', 'utf8')).split('\n').filter((l) => l.startsWith('| `'));
  for (const name of Object.keys(LIBRARY_FILES)) { const row = rows.find((l) => l.split('|')[1].includes('`' + name + '`')); assert.ok(row, name); assert.match(row, /CC0 \|$/, name); }
});
test('the library has what was asked for', () => {
  const of = (kind) => Object.entries(LIBRARY_FILES).filter(([, f]) => f.kind === kind);
  assert.equal(of('material').length, 12); assert.deepEqual(of('environment').map(([n]) => n), ['day', 'sunset', 'night', 'studio']);
  const moving = of('model').filter(([, f]) => f.moves); assert.equal(moving.length, 3); for (const [n, f] of moving) assert.ok(f.moves.walk > 0 || f.moves.swim > 0, n);
  for (const [n, f] of of('model')) { assert.equal(f.size.length, 3, n); assert.match(f.color, /^#[0-9a-f]{6}$/, n); }
});

const names = async () => import(url((await js('library')).replace(/"\.\/libraryList"/, JSON.stringify(url(await js('libraryList')))).replace(/"\.\/libraryWorker"/, JSON.stringify(url(await js('libraryWorker')))).replace(/"\.\/generatedCanvasSandbox"/, JSON.stringify(url(await js('generatedCanvasSandbox'))))));
test('only files of the list are loaded, and only for code that uses LIB', async () => {
  const { libraryNames, libraryFor, usesLibrary } = await names();
  assert.deepEqual(libraryNames("function build(THREE){ const a = 'bark', b = 'car_1'; }"), []); assert.equal(await libraryFor('function build(THREE){}'), undefined); assert.equal(usesLibrary('const LIBRARY = 1'), false);
  assert.deepEqual(libraryNames("LIB.material('bark'); LIB.model(\"car_1\"); LIB.copies(`fern`, x)"), ['bark', 'car_1', 'fern']);
  assert.deepEqual(libraryNames("LIB.model('tree_' + i)"), ['tree_1', 'tree_2', 'tree_3']); assert.deepEqual(libraryNames('LIB.model(`car_${i}`)'), ['car_1', 'car_2']);
  assert.deepEqual(libraryNames("const kinds = ['horse', 'fish']; LIB.model(kinds[i])"), ['horse', 'fish']); assert.deepEqual(libraryNames("LIB.model('rock_1')"), ['rock', 'rock_1']); // it wears that material
  assert.deepEqual(libraryNames('LIB.environment(scene)'), ['day']); assert.deepEqual(libraryNames("LIB.model('../../api/secret'); LIB.model('http://x.y/car_1'); LIB.model('constructor')"), []);
});
test('files: asked twice, kept for the page, and a missing one stays empty', async () => {
  const { libraryFor } = await names(), bytes = await readFile('public/library/' + LIBRARY_FILES.fern.file), asked = []; let fail = 1; const old = globalThis.fetch;
  globalThis.fetch = async (u) => { asked.push(u); if (u.includes('bush')) return new Response('', { status: 404 }); if (fail-- > 0) throw new Error('offline'); return new Response(bytes); };
  try {
    const code = "LIB.model('fern'); LIB.model('bush')", a = await libraryFor(code); assert.ok(a.items.fern.data.byteLength > 1000); assert.equal(a.items.bush.data, undefined); assert.equal(a.items.bush.info.kind, 'model');
    const n = asked.filter((u) => u.includes('fern')).length; assert.ok(n <= 2); await libraryFor(code); assert.equal(asked.filter((u) => u.includes('fern')).length, n); assert.ok(asked.every((u) => u.startsWith('/library/')));
  } finally { globalThis.fetch = old; }
});

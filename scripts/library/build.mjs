// Makes public/library and src/utils/ai/libraryList.ts from the downloaded CC0 originals. Only needed to add or change a
// library file; the results are committed. No AI, no database. docs/library/LICENSES.md names every original.
//   PLAYWRIGHT_MODULE=.../playwright/index.mjs node scripts/library/build.mjs <folder with the originals> <node_modules with meshoptimizer> [names]
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [from, tools, only] = process.argv.slice(2).map((a, i) => (i < 2 ? path.resolve(a) : a.split(','))), out = 'public/library', list = 'src/utils/ai/libraryList.ts';
const N = '/src/x/nature/glTF/', CARS = '/src/x/cars/Realistic Car Pack - Nov 2018/FBX/';
const ph = (n, size) => ['material', { dir: '/src/src/', files: [`${n}_color.jpg`, `${n}_normal.jpg`, `${n}_rough.jpg`], size }], acg = (n, id, size) => ['material', { dir: `/src/src/${n}/${id}_1K-JPG_`, files: ['Color.jpg', 'NormalGL.jpg', 'Roughness.jpg'], size }];
const BARK = { map: 'Bark_NormalTree.png', normal: 'Bark_NormalTree_Normal.png', color: '#5d4a3a' }, TWISTED = { map: 'Bark_TwistedTree.png', normal: 'Bark_TwistedTree_Normal.png', color: '#5a4d42' };
const plant = (name, height, more) => ['plant', { file: `${N}${name}.gltf`, dir: N, height, ...more }];
const flat = (color, rough, more) => ({ color, rough, metal: 0, ...more });
const ALL = {
  grass: acg('grass', 'Grass001', 1.4), soil: ph('soil', 2), sand: ph('sand', 1.8), rock: ph('rock', 1.5), bark: ph('bark', 1), leaves: ph('leaves', 1.26), wood: ph('wood', 1.7), metal: acg('metal', 'Metal009', 1), concrete: ph('concrete', 2.7), asphalt: ph('asphalt', 3), brick: ph('brick', 1), fabric: acg('fabric', 'Fabric030', 0.5),
  day: ['environment', { file: '/src/src/day.hdr', clamp: 12 }], sunset: ['environment', { file: '/src/src/sunset.hdr', clamp: 12, to: [-0.65, -0.76] }], night: ['environment', { file: '/src/src/night.hdr', clamp: 6, to: [-0.6, 0.5] }], studio: ['environment', { file: '/src/src/studio.hdr', clamp: 40, to: [-0.6, 0.75] }],
  car_1: ['car', { file: CARS + 'SUV.fbx', length: 4.6, turn: 1, paint: '#b81414' }], car_2: ['car', { file: CARS + 'SportsCar.fbx', length: 4.4, turn: 1, paint: '#1d5fb8' }],
  tree_1: plant('CommonTree_1', 8, { mats: { Bark_NormalTree: BARK, Leaves_NormalTree: { map: 'Leaves_NormalTree_C.png', leaf: 1 } }, trunk: 1100, far: { trunk: 160, leaves: 0.25, grow: 1.75 } }),
  tree_2: plant('Pine_4', 11, { mats: { Bark_NormalTree: BARK, Leaves_Pine: { map: 'Leaf_Pine_C.png', leaf: 1 } }, trunk: 900, far: { trunk: 120, leaves: 0.4, grow: 1.4 } }),
  tree_3: plant('TwistedTree_1', 12, { mats: { Bark_TwistedTree: TWISTED, Leaves_TwistedTree: { map: 'Leaves_TwistedTree_C.png', leaf: 1 } }, trunk: 1500, far: { trunk: 240, leaves: 0.25, grow: 1.75 }, tint: '#4f6b24' }),
  bush: plant('Bush_Common', 1.4, { mats: { Leaves_TwistedTree: { map: 'Leaves_TwistedTree.png', leaf: 1 } }, far: { trunk: 0, leaves: 0.3, grow: 1.6 }, tint: '#466b22' }),
  fern: plant('Fern_1', 0.9, { mats: { Leaves: { map: 'Leaves.png', leaf: 1 } }, far: { trunk: 0, leaves: 0.6, grow: 1.2 } }),
  grass_tuft: plant('Grass_Common_Short', 0.45, { mats: { Grass: { map: 'Grass.png', leaf: 1 } }, leaf: 256, shown: '#5f8f35', far: { trunk: 0, leaves: 0.35, grow: 1.5 } }),
  rock_1: plant('Rock_Medium_1', 1.2, { mats: { Rocks: { library: 'rock', color: '#8d8579' } } }),
  person: ['person', { file: '/src/x/ubc/Exports/Godot - UE/Male.glb', moves: '/src/x/ual/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb', dir: '/src/x/ubc/Exports/Textures/', height: 1.8, take: { walk: 'Walk_Loop', run: 'Jog_Fwd_Loop', idle: 'Idle_Loop', sit: 'Sitting_Idle_Loop', dance: 'Dance_Loop' } }],
  horse: ['animal', { file: '/src/x/farm/FBX/Horse.fbx', length: 2.4, names: { 'Material.003': 'coat', 'Material.006': 'mane' }, mats: { coat: flat('#6b3d22', 0.62, { main: 1 }), mane: flat('#15110f', 0.7) }, take: { walk: 'Walk', run: 'Run', idle: 'Idle' }, feet: /foot|hoof|leg.*end|toe/i, round: 2 }],
  fish: ['animal', { file: '/src/x/fish/FBX/Fish1.fbx', length: 0.5, names: { Top: 'body', Bottom: 'belly', Fins: 'fins' }, mats: { body: flat('#d9622b', 0.3, { main: 1, coat: 0.6 }), belly: flat('#e9e2cf', 0.3, { coat: 0.6 }), fins: flat('#e0a24a', 0.45, { double: 1 }) }, take: { swim: 'Swim' }, speed: { swim: 0.6 }, round: 1 }],
};
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/bin/google-chrome', args: ['--no-sandbox'] }), type = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg' };
const open = async () => { const page = await browser.newPage(); page.on('pageerror', (e) => console.log(e.message)); page.on('console', (m) => m.type() === 'log' && console.log(m.text().slice(0, 600)));
  await page.route('http://library.local/**', async (r) => { const u = decodeURIComponent(new URL(r.request().url()).pathname), file = u.startsWith('/nm/') ? path.join('node_modules', u.slice(4)) : u.startsWith('/tools/') ? path.join(tools, u.slice(7)) : u.startsWith('/src/') ? path.join(from, u.slice(5)) : 'scripts/library/page.js';
    if (u === '/') return r.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="importmap">{"imports":{"three":"/nm/three/build/three.module.js","three/addons/":"/nm/three/examples/jsm/"}}</script>' });
    await readFile(file).then((body) => r.fulfill({ contentType: type[path.extname(file)] ?? 'application/octet-stream', body }), () => { console.log('not found:', file); return r.fulfill({ status: 404, body: '' }); }); });
  await page.goto('http://library.local/'); return page; };
await mkdir(out, { recursive: true });
const old = Object.fromEntries([...(await readFile(list, 'utf8').catch(() => '')).matchAll(/^  ("?)(\w+)\1: (\{.*\}),$/gm)].map((m) => [m[2], JSON.parse(m[3])])), todo = Object.entries(ALL).filter(([n]) => !only || only.includes(n)), made = {};
await Promise.all([0, 1, 2].map(async () => { const page = await open(); for (let job; (job = todo.shift());) { const [name, [kind, spec]] = job;
  const r = await page.evaluate(async ([kind, spec]) => (await import('/page.js'))[kind](spec), [kind, spec]).catch((e) => { console.log(name, 'FAILED', e.message.slice(0, 500)); process.exitCode = 1; }); if (!r) continue;
  const bytes = Buffer.from(r.data, 'base64'), hash = createHash('sha256').update(bytes).digest('hex').slice(0, 8), { bonesNamed, ...info } = r.info; if (bonesNamed) console.log(name, bonesNamed);
  for (const f of await readdir(out)) if (f.replace(/\.\w+\.bin$/, '') === name) await rm(path.join(out, f)); await writeFile(path.join(out, `${name}.${hash}.bin`), bytes);
  made[name] = { kind: kind === 'material' || kind === 'environment' ? kind : 'model', file: `${name}.${hash}.bin`, bytes: bytes.length, ...info }; console.log(name, Math.round(bytes.length / 1024) + ' KB', JSON.stringify(info)); } }));
await browser.close();
const rows = Object.keys(ALL).map((n) => [n, made[n] ?? old[n]]).filter(([, v]) => v);
await writeFile(list, `// Made by scripts/library/build.mjs. Do not edit by hand. Originals, authors and licenses: docs/library/LICENSES.md\nexport type LibraryItem = { kind: "material" | "environment" | "model"; file: string; bytes: number; size?: number | number[]; color?: string; mean?: number[]; rough?: number; sun?: number[]; light?: number; triangles?: number; far?: number; moves?: Record<string, number> };\nexport const LIBRARY_FILES: Record<string, LibraryItem> = {\n${rows.map(([n, v]) => `  ${n}: ${JSON.stringify(v)},`).join('\n')}\n};\n`);
console.log('total', (rows.reduce((n, [, v]) => n + v.bytes, 0) / 1048576).toFixed(1), 'MB');

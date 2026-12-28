import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function moduleUrl(file, replacements = {}) {
  let code = ts.transpileModule(await readFile(new URL(file, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const [from, to] of Object.entries(replacements)) code = code.replaceAll(from, to);
  return `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
}

const stub = 'data:text/javascript;base64,' + Buffer.from(
  'export const computeAnimState=()=>({tx:0,ty:0,scale:1,scaleX:1,scaleY:1,rotation:0,opacity:1,blur:0,visible:true});' +
  'export const computeTransition=()=>null;' +
  'export const evalKeyframes=()=>({});' +
  'export const applyKfOverride=(a)=>a;' +
  'export const brushPath=()=>"";' +
  'export const revealedBrushPath=()=>"";' +
  'export const buildCanvasFilterString=()=>"none";' +
  'export const applyChromaKey=()=>{};' +
  'export const applyEdgeThin=()=>{};' +
  'export const wrapTextLines=()=>[];',
).toString('base64');

const replacements = { './AnimationEngine': stub, './keyframes': stub, './brushPath': stub, './colorAdjustments': stub, './chromaKey': stub, './measureText': stub };
replacements['function drawGeneratedCanvasLayer('] = 'export function drawGeneratedCanvasLayer(';
replacements['function drawGeneratedCanvasPlaceholder('] = 'export function drawGeneratedCanvasPlaceholder(';

const { compositeFrame, drawGeneratedCanvasLayer, drawGeneratedCanvasPlaceholder } =
  await import(await moduleUrl('../src/utils/compositeFrame.ts', replacements));

function mockCtx() {
  const calls = [];
  return {
    calls,
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    clearRect() {}, fillRect(...a) { calls.push(['fillRect', ...a]); },
    strokeRect(...a) { calls.push(['strokeRect', ...a]); },
    setLineDash() {}, drawImage(...a) { calls.push(['drawImage', ...a]); },
    get fillStyle() { return this._fs; }, set fillStyle(v) { this._fs = v; },
    get strokeStyle() { return this._ss; }, set strokeStyle(v) { this._ss = v; },
    get lineWidth() { return this._lw ?? 1; }, set lineWidth(v) { this._lw = v; },
    get filter() { return this._f; }, set filter(v) { this._f = v; },
    get globalAlpha() { return this._ga; }, set globalAlpha(v) { this._ga = v; },
  };
}

const baseGc = { id: 'gc-1', code: 'function draw(){}', x: 10, y: 20, width: 100, height: 60, startTime: 0, endTime: 5 };

test('drawGeneratedCanvasLayer draws the sandbox frame via drawImage when a frame is available', () => {
  const ctx = mockCtx();
  const fakeFrame = { __fake: 'bitmap' };
  drawGeneratedCanvasLayer(ctx, baseGc, 1, 30, 1280, 720, () => fakeFrame);
  assert.ok(ctx.calls.some(c => c[0] === 'drawImage' && c[1] === fakeFrame));
  assert.equal(ctx.calls.some(c => c[0] === 'strokeRect'), false);
});

test('drawGeneratedCanvasLayer falls back to a clear placeholder when no frame is available yet', () => {
  const ctx = mockCtx();
  drawGeneratedCanvasLayer(ctx, baseGc, 1, 30, 1280, 720, () => null);
  assert.ok(ctx.calls.some(c => c[0] === 'fillRect'));
  assert.ok(ctx.calls.some(c => c[0] === 'strokeRect'));
  assert.equal(ctx.calls.some(c => c[0] === 'drawImage'), false);
});

test('drawGeneratedCanvasLayer falls back to the placeholder, and never throws, when drawImage itself throws', () => {
  const ctx = mockCtx();
  ctx.drawImage = () => { throw new Error('decode failed'); };
  assert.doesNotThrow(() => drawGeneratedCanvasLayer(ctx, baseGc, 1, 30, 1280, 720, () => ({})));
});

test('drawGeneratedCanvasLayer tolerates a missing getGeneratedFrame accessor entirely (pre-Milestone-3 callers)', () => {
  const ctx = mockCtx();
  assert.doesNotThrow(() => drawGeneratedCanvasLayer(ctx, baseGc, 1, 30, 1280, 720, undefined));
});

test('compositeFrame draws a generated-canvas layer without crashing alongside every other empty layer array', () => {
  const ctx = mockCtx();
  const fakeFrame = { __fake: 'bitmap' };
  compositeFrame({
    ctx, width: 1280, height: 720, t: 1, fps: 30,
    clips: [], texts: [], images: [], blurs: [],
    generatedCanvases: [baseGc],
    imageEls: {}, layerOrder: [],
    getVideoDrawable: () => null,
    getGeneratedFrame: (id) => id === baseGc.id ? fakeFrame : null,
  });
  assert.ok(ctx.calls.some(c => c[0] === 'drawImage' && c[1] === fakeFrame));
});

// The timeline's top row must be the layer drawn last. Compares the real layerStack
// order with the real compositor's draw order, including equal zIndexes.
const { buildMergedEntries } = await import(await moduleUrl('../src/utils/layerStack.ts'));
const { allLayerZs, frontmostZ } = await import(await moduleUrl('../src/utils/zStack.ts'));
const at = { startTime: 0, endTime: 5, x: 0, y: 0, width: 10, height: 10, animation: 'none' };
function drawnOrder(shapes, gcs) {
  const order = [], ctx = new Proxy({}, { get: (o, k) => o[k] ?? (() => {}), set: (o, k, v) => { if (k === 'fillStyle' && String(v).startsWith('shape')) order.push(v); return true; } });
  compositeFrame({ ctx, width: 100, height: 100, t: 1, fps: 30, clips: [], texts: [], images: [], blurs: [], shapes, generatedCanvases: gcs, imageEls: {}, layerOrder: [], getVideoDrawable: () => null, getGeneratedFrame: (id) => { order.push(id); return null; } });
  return order;
}
for (const [name, zs] of Object.entries({ 'all tied': [undefined, undefined, undefined, undefined], 'graphic in front': [0, 1, -1, 2], 'shape in front': [-3, 1, 0, 1] })) {
  test(`timeline rows top-to-bottom are the compositor draw order reversed: ${name}`, () => {
    const shapes = [{ ...at, id: 'shape-a', fill: 'shape-a', kind: 'rectangle', zIndex: zs[0] }, { ...at, id: 'shape-b', fill: 'shape-b', kind: 'rectangle', zIndex: zs[1] }];
    const gcs = [{ ...at, id: 'gc-a', code: '', zIndex: zs[2] }, { ...at, id: 'gc-b', code: '', zIndex: zs[3] }];
    const rows = buildMergedEntries([], [], [], [], shapes, [], gcs).map((e) => e.id);
    assert.deepEqual(rows, drawnOrder(shapes, gcs).reverse());
  });
}
test('a new layer lands in front of every existing layer type', () => {
  const empty = { clipsDetails: [], imagesDetails: [], textsDetails: [], blursDetails: [], shapesDetails: [], brushesDetails: [], generatedCanvasesDetails: [] };
  for (const key of Object.keys(empty)) assert.equal(frontmostZ(allLayerZs({ ...empty, [key]: [{ zIndex: -4 }] })), -5, key);
  assert.equal(frontmostZ(allLayerZs({ ...empty, generatedCanvasesDetails: [{}] })), -1);
});

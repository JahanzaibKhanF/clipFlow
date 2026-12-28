// Renders the REAL TimeLine component (with its real layerStack helper) to static
// markup; only the context and unrelated child components are stubbed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const dataUrl = (js) => 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
const compile = async (file) => ts.transpileModule(await readFile(new URL(file, import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

const stubs = {
  'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'),
  react: import.meta.resolve('react'),
  '../../context/useAppContext': dataUrl('export const useAppDetailsContext=()=>globalThis.__app;export const useEngineControls=()=>({seekTo(){}});'),
  '../../utils/formatVideoDuration': dataUrl('export const formatVideoDuration=String;'),
  './TimeLineZoom': dataUrl('export default ()=>null;'),
  './TemplateBar': dataUrl('export default ()=>null;'),
  '../layers/Layers': dataUrl('export const ROW_H=36,ROW_GAP=3;export default ()=>null;'),
  '@/utils/icons': dataUrl('const I=()=>null;export {I as Lock,I as VolumeX,I as Volume2};'),
  '../../utils/layerStack': dataUrl(await compile('../src/utils/layerStack.ts')),
};
const code = (await compile('../src/components/timeline/TimeLine.tsx'))
  .replace(/from\s+"([^"]+)"/g, (all, id) => (stubs[id] ? `from "${stubs[id]}"` : all));
const { default: TimeLine } = await import(dataUrl(code));

const EMPTY_HINT = 'Import media or add a text/shape layer to get started';
const graphic = { id: 'gc-1', code: '', prompt: 'a running cat', x: 0, y: 0, width: 640, height: 360, startTime: 0, endTime: 5 };

function render(overrides = {}) {
  globalThis.__app = {
    videos: [], clipsDetails: [], audioDetails: [], textsDetails: [], imagesDetails: [], blursDetails: [],
    shapesDetails: [], brushesDetails: [], generatedCanvasesDetails: [], activeTemplate: null,
    totalTime: 5, timelineZoom: 1, seekTime: 0,
    setTimelineZoom() {}, setCurrentTime() {}, setSeekTime() {}, setAudioDetails() {}, ...overrides,
  };
  return renderToStaticMarkup(createElement(TimeLine));
}

test('an empty project shows the empty-state hint', () => {
  assert.ok(render().includes(EMPTY_HINT));
});

test('a project whose only layer is a generated canvas shows the timeline, not the empty-state hint', () => {
  assert.ok(!render({ generatedCanvasesDetails: [graphic] }).includes(EMPTY_HINT));
});

test('the LAYERS column labels a generated-canvas row, using its prompt as the subtitle', () => {
  const html = render({
    generatedCanvasesDetails: [graphic],
    textsDetails: [{ id: 't', text: 'Hello', zIndex: 1, startTime: 0, endTime: 5 }],
  });
  assert.match(html, />Graphic</);
  assert.match(html, />a running cat</);
  assert.match(html, />Text</);
});

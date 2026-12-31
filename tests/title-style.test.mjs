// The look of titles made by the prompt box. No network, no model calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const url = async (file, swap = {}) => {
  let code = ts.transpileModule(await readFile(new URL(file, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const [from, to] of Object.entries(swap)) code = code.replaceAll(`"${from}"`, JSON.stringify(to));
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
};
// Letters are half as wide as they are high; JetBrains Mono is wider.
globalThis.document = { createElement: () => ({ getContext: () => ({ font: '', measureText(s) { return { width: s.length * parseFloat(this.font.match(/([\d.]+)px/)[1]) * (this.font.includes('JetBrains') ? .62 : .5) }; } }) }) };
const measure = await url('../src/utils/measureText.ts'), layout = await url('../src/utils/ai/textLayout.ts', { '../measureText': measure });
const editor = await url('../src/utils/ai/editorPlan.ts', { './textLayout': layout }), { applyPlan } = await import(editor);
const { applyWithTitles, closestNote } = await import(await url('../src/utils/ai/titleStyle.ts', { '../measureText': measure, './editorPlan': editor }));
const { computeAnimState } = await import(await url('../src/utils/AnimationEngine.ts'));
const empty = { clips: [], texts: [], images: [], blurs: [], shapes: [], brushes: [], audio: [], effects: [], totalTime: 5, layerOrder: [] };
const WIDE = { width: 1280, height: 720 }, TALL = { width: 720, height: 1280 }, SQUARE = { width: 1080, height: 1080 };
const plan = (...operations) => ({ version: 1, summary: 'Done.', operations });
const add = (values = {}, more = { layout: { relativeTo: 'canvas', anchor: 'center' } }) => plan({ action: 'add', layer: 'text', values: { text: 'Summer Sale', ...values }, ...more });
const made = (prompt, p = add(), canvas = WIDE, doc = empty) => applyWithTitles(doc, p, canvas, prompt);
const title = (...args) => made(...args).doc.texts.at(-1);
const change = (values) => plan({ action: 'update', layer: 'text', targetId: 'old', values });
const hand = { id: 'old', text: 'Hello', textX: 540, textY: 300, width: 200, height: 78, fontSize: 60, lineHeight: 1.2, fontFamily: 'Arial', textColor: '#FFFFFF', textAlign: 'center', startTime: 0, endTime: 5, zIndex: 0, animation: 'none' };
const old = { ...empty, texts: [hand] };

test('a title without a wished style gets the good look, in every video shape', () => {
  for (const canvas of [WIDE, TALL, SQUARE]) for (const words of ['Hi', 'Summer Sale', 'Everything you need to know about our new shop']) for (const anchor of ['center', 'top-left', 'bottom-right']) {
    const t = title('Add the title', add({ text: words }, { layout: { relativeTo: 'canvas', anchor } }), canvas), short = Math.min(canvas.width, canvas.height), edge = short * .08 - 1;
    assert.equal(t.fontFamily, 'Space Grotesk'); assert.equal(t.isBold, true); assert.equal(t.animation, 'fadeInOut');
    assert.ok(t.shadowBlur > 0 && t.shadowColor.startsWith('#000000')); assert.ok(t.fontSize >= short * .04 && t.fontSize <= short * .1 + 1, `${words} ${t.fontSize}`);
    assert.ok(t.textX >= edge && t.textY >= edge && t.textX + t.width <= canvas.width - edge && t.textY + t.height <= canvas.height - edge);
  }
});
test('what the user asks for wins over the look', () => {
  const t = title('a red title in Anton, size 40, no animation', add({ fontFamily: 'Anton', textColor: '#FF0000', fontSize: 40, isBold: false, animation: 'none', shadowColor: '#00FF00', shadowBlur: 3 }));
  assert.deepEqual([t.fontFamily, t.textColor, t.fontSize, t.isBold, t.animation, t.shadowColor, t.shadowBlur], ['Anton', '#FF0000', 40, false, 'none', '#00FF00', 3]);
  assert.equal(title('a title in Arial', add({ fontFamily: 'Arial' })).fontFamily, 'Arial'); assert.equal(title('a title', add({ fontFamily: 'Arial' })).fontFamily, 'Space Grotesk');
  assert.equal(title('a title without shadow').shadowColor, 'transparent'); assert.equal(title('a title that zooms in', add({ animation: 'zoomIn' })).animation, 'zoomIn');
  assert.ok(title('a black title', add({ textColor: '#000000' })).shadowColor.startsWith('#FFFFFF'));
});
test('style words use existing fonts, glows and animations', () => {
  const neon = title('a neon title'); assert.ok(neon.shadowBlur > 20 && neon.strokeWidth > 0 && neon.shadowColor === '#FF2BD6');
  assert.equal(title('a green neon title', add({ textColor: '#39FF14' })).shadowColor, '#39FF14');
  assert.equal(title('an elegant title').fontFamily, 'Times New Roman');
  const typed = made('a typewriter title'); assert.equal(typed.doc.texts[0].fontFamily, 'JetBrains Mono'); assert.equal(typed.doc.texts[0].animation, 'typewriter'); assert.match(typed.note, /^Letters cannot appear one by one/);
  assert.equal(made('a neon title').note, undefined);
  for (const [from, animation] of [['left', 'slideIn'], ['the right', 'slideInRight'], ['the top', 'slideDown'], ['below', 'slideUp']]) assert.equal(title(`a title that slides in from ${from}`).animation, animation);
  // The AI chose a journey through the whole picture: "slide in" ends at its place.
  const slid = title('slide in from the left', add({}, { layout: { relativeTo: 'canvas', anchor: 'center', motion: 'left-to-right' } })); assert.equal(slid.animation, 'slideIn'); assert.equal(slid.keyframes.length, 0);
});
test('words that are shown are not wishes', () => {
  const t = made('Add something new: the title.\nExact words to show: "Neon Typewriter"', add({ text: 'Neon Typewriter' }));
  assert.equal(t.doc.texts[0].fontFamily, 'Space Grotesk'); assert.ok(t.doc.texts[0].shadowColor.startsWith('#000000')); assert.equal(t.note, undefined);
  assert.equal(title('a title, not neon').shadowColor, '#000000B3');
});
test('a change touches only what was asked', () => {
  const neon = title('make it neon', change({ textColor: '#00E5FF' }), WIDE, old);
  assert.deepEqual([neon.fontFamily, neon.fontSize, neon.textX, neon.textY, neon.animation, neon.shadowColor], ['Arial', 60, 540, 300, 'none', '#00E5FF']); assert.ok(neon.shadowBlur > 15);
  assert.deepEqual(title('make it red', change({ textColor: '#FF0000' }), WIDE, old), { ...hand, textColor: '#FF0000' });
  const other = { ...hand, id: 'other' }, both = made('add a neon title', add(), WIDE, { ...empty, texts: [other] }).doc.texts; assert.deepEqual(both[0], other);
  assert.equal(title('let it slide in from the left', change({ animation: 'none' }), WIDE, old).animation, 'slideIn');
});
test('another font keeps the number of lines, the middle and the picture', () => {
  for (const canvas of [WIDE, TALL]) {
    const doc = { ...empty, texts: [{ ...hand, text: 'Opening today', textX: canvas.width / 2 - 195, width: 391 }] }, t = title('typewriter please', change({ isBold: false }), canvas, doc);
    assert.equal(t.fontFamily, 'JetBrains Mono'); assert.ok(Math.abs(t.textX + t.width / 2 - canvas.width / 2) < 2, JSON.stringify(t)); assert.ok(t.textX >= 0 && t.textX + t.width <= canvas.width); assert.ok(13 * t.fontSize * .62 <= t.width + 1);
  }
});
test('the plan of the AI Director panel and its default text stay as they were', () => {
  const t = applyPlan(empty, add(), WIDE).texts[0];
  assert.deepEqual([t.fontFamily, t.isBold, t.animation, t.shadowColor], ['Inter', false, 'none', 'transparent']); assert.ok(t.fontSize <= 47);
});
test('the fade goes in and out, also after the title was moved or made shorter', () => {
  const at = (t, start, end) => computeAnimState('fadeInOut', t, start, end, 30, 0, 0, 1280, 720).opacity;
  for (const [start, end] of [[0, 5], [7, 9], [2, 2.4]]) { assert.ok(at(start, start, end) < .01); assert.equal(at((start + end) / 2, start, end), 1); assert.ok(at(end - .02, start, end) < .25); }
});
test('the sentence about the closest style', () => {
  assert.equal(closestNote('Closest: I used a silver colour change instead of real chrome.'), 'I used a silver colour change instead of real chrome.'); assert.equal(closestNote('Added a title.'), undefined);
});

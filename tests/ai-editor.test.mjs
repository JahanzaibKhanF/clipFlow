import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function moduleUrl(file, replacements = {}) {
  let code = ts.transpileModule(await readFile(new URL(file, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  if (code.includes('"./conversation"')) code = code.replaceAll('./conversation', await moduleUrl('../src/utils/ai/conversation.ts', {'./editorPlan': await moduleUrl('../src/utils/ai/editorPlan.ts')}));
  if (code.includes('"./simpleCommands"')) code = code.replaceAll('./simpleCommands', await moduleUrl('../src/utils/ai/simpleCommands.ts', {'./editorPlan': await moduleUrl('../src/utils/ai/editorPlan.ts')}));
  if (code.includes('"./placeBeside"')) code = code.replaceAll("./placeBeside", await moduleUrl("../src/utils/ai/placeBeside.ts"));
  if (code.includes('"./busyRetry"')) code = code.replaceAll("./busyRetry", await moduleUrl("../src/utils/ai/busyRetry.ts", {"./graphicsLoop": await moduleUrl("../src/utils/ai/graphicsLoop.ts", {"./geminiFree": await moduleUrl("../src/utils/ai/geminiFree.ts"), "./generatedCanvasSandbox": await moduleUrl("../src/utils/ai/generatedCanvasSandbox.ts")})}));
  if (code.includes('"./resting"')) code = code.replaceAll("./resting", await moduleUrl("../src/utils/ai/resting.ts"));
  if (code.includes('"./intentRouting"')) code = code.replaceAll("./intentRouting", await moduleUrl("../src/utils/ai/intentRouting.ts", {"./editorPlan": await moduleUrl("../src/utils/ai/editorPlan.ts")}));
  if (code.includes('"./textLayout"')) code = code.replaceAll("./textLayout", await moduleUrl("../src/utils/ai/textLayout.ts"));
  if (code.includes('"../measureText"')) code = code.replaceAll("../measureText", await moduleUrl("../src/utils/measureText.ts"));
  if (code.includes('/directorLimits')) {
    const limitsUrl = await moduleUrl('../src/utils/ai/directorLimits.ts');
    code = code.replaceAll('../../../../src/utils/ai/directorLimits', limitsUrl).replaceAll('./directorLimits', limitsUrl);
  }
  if(code.includes('../../../../src/server/ai/geminiQuota')) code=code.replaceAll('../../../../src/server/ai/geminiQuota', await moduleUrl('../src/server/ai/geminiQuota.ts', {'../../utils/ai/geminiFree': await moduleUrl('../src/utils/ai/geminiFree.ts'), "'./providers'": JSON.stringify(await moduleUrl('../src/server/ai/providers.ts', replacements))}));
  if(code.includes('../../../../src/server/ai/providers')) code=code.replaceAll('../../../../src/server/ai/providers', await moduleUrl('../src/server/ai/providers.ts', replacements));
  code=code.replace('import "server-only";', '').replace("import 'server-only';", '');
  for (const [from, to] of Object.entries(replacements)) code = code.replaceAll(from, to);
  return `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
}
const editorUrl = await moduleUrl('../src/utils/ai/editorPlan.ts');
const { applyPlan, parsePlan, sceneForModel, FIELD_SCHEMAS } = await import(editorUrl);
const drawingUrl = await moduleUrl('../src/utils/ai/drawingCompiler.ts');
const { editorMessages, editorCapabilities, parseEditorResponse, extractJsonObject } = await import(await moduleUrl('../src/utils/ai/editorProtocol.ts', { './drawingCompiler': drawingUrl, './editorPlan': editorUrl }));
const canvas = { width: 1280, height: 720 };
const empty = () => ({ clips: [], texts: [], images: [], blurs: [], shapes: [], brushes: [], audio: [], effects: [], layerOrder: [], totalTime: 5 });
const plan = operations => ({ version: 1, summary: 'Edit', operations });
const clipDoc = () => ({ ...empty(), clips: [{ id: 'clip-1', src: 'blob:private', video: 'private-file', sourceFileName: 'private.mp4', duration: 10, startTime: 0, endTime: 10, startPosition: 0, endPosition: 10, x: 0, y: 0, width: 1280, height: 720, scale: 1, transition: 'crossDissolve', zIndex: 8 }], audio: [{ id: 'audio-1', clipId: 'clip-1', name: 'Audio', startTime: 0, endTime: 10, muted: false, volume: 0.8 }], totalTime: 10 });

test('animated shapes become native editable layers; source is unchanged', () => {
  const doc = empty();
  const result = applyPlan(doc, plan([{ action: 'add', layer: 'shape', values: { kind: 'ellipse', x: 80, y: 100, width: 120, height: 80, fill: '#FF9900', startTime: 0, endTime: 5, keyframes: [{ prop: 'x', keys: [{ t: 5, value: 800 }, { t: 0, value: 0 }] }] } }]), canvas);
  assert.equal(doc.shapes.length, 0);
  assert.equal(result.shapes.length, 1);
  assert.ok(result.shapes[0].id);
  assert.deepEqual(result.shapes[0].keyframes[0].keys.map(k => k.t), [0, 5]);
  assert.deepEqual(result.shapes[0].keyframes[0].keys[0].ease, [0, 0, 1, 1]);
});
test('rejects the whole batch when a later operation is invalid', () => {
  const doc = empty();
  assert.throws(() => applyPlan(doc, plan([{ action: 'add', layer: 'shape', values: { fill: '#FFFFFF' } }, { action: 'update', layer: 'shape', targetId: 'invented', values: { x: 2 } }]), canvas), /no longer exists/);
  assert.deepEqual(doc, empty());
});
test('rejects prose, unknown keys, prototype payloads, bad types and timing', () => {
  assert.throws(() => parsePlan('Here is JSON: {}'), /valid JSON/);
  assert.throws(() => parsePlan('{"version":1,"summary":"","operations":[],"__proto__":{}}'), /unsupported field/);
  for (const values of [{ src: 'https://untrusted.test/file' }, { x: '10' }, { x: 1e99 }, { fill: 'url(https://bad)' }, { endTime: 0 }, { sides: 2.5 }]) {
    assert.throws(() => applyPlan(empty(), plan([{ action: 'add', layer: 'shape', values }]), canvas));
  }
});
test('validates keyframe values, duplicate tracks and duplicate times', () => {
  for (const tracks of [
    [{ prop: 'opacity', keys: [{ t: 0, value: 2 }] }],
    [{ prop: 'scale', keys: [{ t: 0, value: -1 }] }],
    [{ prop: 'x', keys: [{ t: 0, value: 0 }, { t: 0, value: 2 }] }],
    [{ prop: 'x', keys: [{ t: 0, value: 0 }] }, { prop: 'x', keys: [{ t: 1, value: 1 }] }],
  ]) assert.throws(() => applyPlan(empty(), plan([{ action: 'add', layer: 'shape', values: { keyframes: tracks } }]), canvas));
});
test('split preserves source, track, outgoing transition and linked audio', () => {
  const doc = clipDoc();
  const result = applyPlan(doc, plan([{ action: 'split', layer: 'video', targetId: 'clip-1', at: 4 }]), canvas);
  assert.equal(result.clips.length, 2);
  assert.equal(result.clips[0].endTime, 4);
  assert.equal(result.clips[1].startTime, 4);
  assert.equal(result.clips[0].transition, 'none');
  assert.equal(result.clips[1].transition, 'crossDissolve');
  assert.equal(result.clips[1].zIndex, 8);
  assert.equal(result.clips[1].src, doc.clips[0].src);
  assert.equal(result.audio[1].clipId, result.clips[1].id);
  assert.equal(result.audio[0].endTime, 4);
  assert.equal(doc.clips.length, 1);
});
test('mute, move, trim, and delete keep paired audio consistent', () => {
  const muted = applyPlan(clipDoc(), plan([{ action: 'update', layer: 'video', targetId: 'clip-1', values: { muted: true } }]), canvas);
  assert.equal(muted.audio[0].muted, true);
  const moved = applyPlan(muted, plan([{ action: 'move', layer: 'video', targetId: 'clip-1', at: 2 }]), canvas);
  assert.equal(moved.audio[0].startTime, 2);
  assert.equal(moved.totalTime, 12);
  const trimmed = applyPlan(moved, plan([{ action: 'trim', layer: 'video', targetId: 'clip-1', sourceStart: 2, sourceEnd: 5 }]), canvas);
  assert.equal(trimmed.clips[0].endPosition, 5);
  assert.equal(trimmed.audio[0].endTime, 5);
  const removed = applyPlan(trimmed, plan([{ action: 'delete', layer: 'video', targetId: 'clip-1' }]), canvas);
  assert.equal(removed.audio.length, 0);
  assert.equal(removed.clips.length, 0);
});
test('rejects impossible source trims and cuts of speed-ramped clips', () => {
  assert.throws(() => applyPlan(clipDoc(), plan([{ action: 'trim', layer: 'video', targetId: 'clip-1', sourceStart: 0, sourceEnd: 12 }]), canvas), /source range/);
  const doc = clipDoc(); doc.clips[0].speed = 2;
  assert.throws(() => applyPlan(doc, plan([{ action: 'split', layer: 'video', targetId: 'clip-1', at: 4 }]), canvas), /normal-speed/);
});
test('model context excludes media URLs and local filenames', () => {
  const scene = JSON.stringify(sceneForModel(clipDoc()));
  assert.ok(scene.includes('clip-1'));
  assert.ok(!scene.includes('blob:private'));
  assert.ok(!scene.includes('private.mp4'));
  assert.ok(!scene.includes('private-file'));
});
test('moving and trimming clips cannot leave inverted detached audio ranges', () => {
  const doc = clipDoc();
  doc.clips[0].startPosition = 8; doc.clips[0].endPosition = 18;
  doc.audio[0].startTime = 1; doc.audio[0].endTime = 3;
  const moved = applyPlan(doc, plan([{ action: 'move', layer: 'video', targetId: 'clip-1', at: 0 }]), canvas);
  assert.equal(moved.audio.length, 0);
  const trimmed = applyPlan(doc, plan([{ action: 'trim', layer: 'video', targetId: 'clip-1', sourceStart: 2, sourceEnd: 5 }]), canvas);
  assert.equal(trimmed.audio.length, 0);
});
test('adding a motion track preserves other existing tracks and supports explicit clearing', () => {
  const doc = applyPlan(empty(), plan([{ action: 'add', layer: 'shape', values: { keyframes: [{ prop: 'x', keys: [{ t: 0, value: 0 }, { t: 5, value: 100 }] }] } }]), canvas);
  const id = doc.shapes[0].id;
  const modified = applyPlan(doc, plan([{ action: 'update', layer: 'shape', targetId: id, values: { keyframes: [{ prop: 'rotation', keys: [{ t: 0, value: 0 }, { t: 5, value: 360 }] }] } }]), canvas);
  assert.deepEqual(modified.shapes[0].keyframes.map(t => t.prop), ['x', 'rotation']);
  assert.deepEqual(modified.shapes[0].keyframes[0], doc.shapes[0].keyframes[0]);
  const cleared = applyPlan(modified, plan([{ action: 'update', layer: 'shape', targetId: id, values: { keyframes: [] } }]), canvas);
  assert.equal(cleared.shapes[0].keyframes.length, 0);
});
test('text response with redundant kind and familiar aliases becomes red bold native text', () => {
  const raw = JSON.stringify(plan([{ action: 'add', layer: 'text', values: { kind: 'text', text: 'welcome', color: 'red', bold: true, x: 200, y: 250 } }]));
  const parsed = parsePlan(raw);
  const doc = applyPlan(empty(), parsed, canvas);
  assert.equal(doc.texts[0].text, 'welcome');
  assert.equal(doc.texts[0].textColor, '#FF0000');
  assert.equal(doc.texts[0].isBold, true);
  assert.equal(doc.texts[0].textX, 200);
  assert.ok(doc.texts[0].width >= 700);
  assert.equal(doc.shapes.length, 0);
  assert.equal(parsed.operations[0].values.kind, undefined);
});
test('layer-specific schema rejects mixed properties and ambiguous repairs', () => {
  for (const op of [
    { action: 'add', layer: 'shape', values: { kind: 'text', text: 'welcome' } },
    { action: 'add', layer: 'text', values: { kind: 'rectangle', text: 'welcome' } },
    { action: 'add', layer: 'text', values: { text: 'welcome', src: 'https://example.com' } },
    { action: 'add', layer: 'text', values: { text: 'welcome', bold: true, isBold: false } },
  ]) assert.throws(() => parsePlan(JSON.stringify(plan([op]))));
});

test('shared brush path preserves legacy lines and supports smooth closed contours', async () => {
 const {brushPath}=await import(await moduleUrl('../src/utils/brushPath.ts'));
 const points=[{x:0,y:0},{x:50,y:100},{x:100,y:0}];
 assert.equal(brushPath(points),'M 0 0 L 50 100 L 100 0');
 assert.match(brushPath(points,true),/^M 0 0 Q 50 100 75 50 L 100 0$/);
 assert.match(brushPath(points,true,true),/^M 50 0 Q .* Z$/);
 assert.equal(brushPath([{x:0,y:0}]),'');
});

test('all requests use identical instructions and a complete generated capability guide and retain original instructions', () => {
 const prompts=['create a flower','create cat by brush','add purple text says hi buddy','add laghing emojee and 10 hearts','write hi 50 times'];
 const systems=prompts.map(prompt=>editorMessages({prompt,canvas,totalTime:5,scene:{},selectedIds:[]}));
 assert.ok(systems.every(m=>m[0].content===systems[0][0].content));
 systems.forEach((m,i)=>assert.ok(m[1].content.endsWith(prompts[i])));
 const ref=JSON.parse(editorCapabilities());
 for(const layer of ['text','shape','brush','blur','image','video','audio']) assert.ok(ref.layers[layer]);
 assert.ok(ref.layers.text.gradientColorStart);assert.ok(ref.layers.text.isBold);
 assert.ok(ref.layers.brush.points);assert.ok(ref.layers.video.transition);
 for(const fields of Object.values(ref.layers)) for(const type of Object.values(fields)) assert.ok(ref.definitions[type]);
 for(const [layer,fields] of Object.entries(FIELD_SCHEMAS)) {
  assert.deepEqual(Object.keys(ref.layers[layer]),Object.keys(fields));
  for(const [field,schema] of Object.entries(fields)) assert.deepEqual(ref.definitions[ref.layers[layer][field]],schema);
 }
});

test('native AI payloads retain model choices and cannot invoke old shortcuts', () => {
 const payload=plan([{action:'add',layer:'text',values:{text:'hello',textColor:'#FFFF00',isBold:true}},{action:'add',layer:'brush',values:{points:[{x:0.2,y:0.4},{x:0.8,y:0.9}],color:'#800080'}}]);
 assert.deepEqual(parseEditorResponse(JSON.stringify(payload)),payload);
 for(const kind of ['cat','badge','title','drawing'])assert.throws(()=>parseEditorResponse(JSON.stringify({kind})));
 assert.throws(()=>parseEditorResponse(JSON.stringify(plan([{action:'add',layer:'text',values:{text:'hello',color:'red'}}]))));
});
test('JSON extraction accepts surrounding prose but rejects malformed and ambiguous data', () => {
 const payload=JSON.stringify(plan([{action:'add',layer:'text',values:{text:'hello {world}'}}]));
 assert.deepEqual(parseEditorResponse('```json\n'+payload+'\n```'),JSON.parse(payload));
 assert.equal(extractJsonObject('{"version":1'),null);
 assert.throws(()=>parseEditorResponse(payload+payload));
 assert.throws(()=>parseEditorResponse('[ '+payload+' ]'));
});
test('correction messages contain the exact validation error and original request', () => {
 const m=editorMessages({prompt:'draw a flower',canvas,totalTime:5,selectedIds:[],scene:{}},{response:'bad reply',error:'response.operations[0].values.kind: unsupported value'});
 assert.equal(m[2].content,'bad reply');assert.match(m[3].content,/values.kind: unsupported value/);
 assert.ok(m[1].content.endsWith('draw a flower'));
});

test('editor instructions preserve every field without subject-specific routing', async () => {
 const {compactCapabilities}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const guide=compactCapabilities();
 for(const [layer,fields] of Object.entries(FIELD_SCHEMAS)) {
  const line=guide.split('\n').find(line=>line.startsWith(layer+': '));assert.ok(line);
  for(const key of Object.keys(fields))assert.ok(line.includes(key+':'),`${layer}.${key}`);
 }
 const m=editorMessages({prompt:'a new idea',canvas,totalTime:5,selectedIds:[],scene:{}});
 assert.ok(m[0].content.length<6500);assert.ok(m[0].content.includes('inspect'));
});


test('model can inspect complete tool schemas without canned prompt interpretation', async () => {
 const {inspectCapabilities}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 assert.equal(inspectCapabilities(JSON.stringify(plan([]))),null);
 assert.deepEqual(JSON.parse(inspectCapabilities('{"inspect":["brush","text"]}')),{brush:FIELD_SCHEMAS.brush,text:FIELD_SCHEMAS.text});
 assert.throws(()=>inspectCapabilities('{"inspect":["flower"]}'));
 assert.throws(()=>inspectCapabilities('{"inspect":["text"],"code":"alert(1)"}'));
});

test('decoder schema exposes native fields with complete action-specific payloads', async () => {
 const {EDITOR_RESPONSE_SCHEMA}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const branches=EDITOR_RESPONSE_SCHEMA.anyOf[0].properties.operations.items.anyOf;
 const additions=branches.filter(s=>s.properties.action.enum[0]==='add');
 assert.deepEqual(additions.map(s=>s.properties.layer.enum[0]).sort(),['blur','brush','shape','text']);
 for(const branch of branches) {
  const {action,layer,values}=branch.properties;
  if(values)assert.deepEqual(values.properties,FIELD_SCHEMAS[layer.enum[0]]);
  if(action.enum[0]==='add')assert.ok(branch.required.includes('values'));
  else assert.ok(branch.required.includes('targetId'));
  if(action.enum[0]==='delete')assert.equal(values,undefined);
 }
 const brush=additions.find(s=>s.properties.layer.enum[0]==='brush');
 assert.deepEqual(brush.properties.values.required,['points','x','y','width','height','color','strokeWidth']);
 assert.deepEqual(EDITOR_RESPONSE_SCHEMA.anyOf.find(branch=>branch.properties?.inspect).properties.inspect.items.enum,Object.keys(FIELD_SCHEMAS));
});

test('every exposed field and nested property has semantic documentation', () => {
  function check(fields) {
    for (const [name, schema] of Object.entries(fields)) {
      assert.ok(schema.title?.length > 0, name);
      assert.ok(schema.description?.length > 15, name);
      if (schema.properties) check(schema.properties);
      if (schema.items?.properties) check(schema.items.properties);
    }
  }
  Object.values(FIELD_SCHEMAS).forEach(check);
  assert.match(FIELD_SCHEMAS.text.textColor.description, /displayed letters/);
  assert.match(FIELD_SCHEMAS.text.backgroundColor.description, /not the letter/);
  assert.match(FIELD_SCHEMAS.brush.points.items.properties.x.description, /Normalized/);
  assert.match(FIELD_SCHEMAS.shape.x.description, /canvas pixels/);
  assert.match(FIELD_SCHEMAS.text.keyframes.items.properties.keys.items.properties.t.description, /Absolute timeline/);
});

test('instructions distinguish literal content, style, motion and missing text without subject routing', () => {
  const requests = ['add green bold text animate from left to right', 'draw a flying cat', 'create a flower'];
  const messages = requests.map(prompt => editorMessages({prompt,canvas,totalTime:5,selectedIds:[],scene:{}}));
  assert.ok(messages.every(m => m[0].content === messages[0][0].content));
  const instructions = messages[0][0].content;
  assert.match(instructions, /NOT display text/);
  assert.match(instructions, /ask the user what it should say/);
  assert.match(instructions, /Quoted words are literal/);
  assert.match(instructions, /actual keyframes/);
  assert.match(instructions, /TIMELINE placement/);
  assert.match(instructions, /titles, descriptions, units and limits/);
});

test('local director reports generation progress, preserves selected model and validates only the completed result', async () => {
 const browserUrl=await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl});
 const {LocalDirector,draftSummary}=await import(await moduleUrl('../src/utils/ai/localDirector.ts',{'./editorProtocol':browserUrl}));
 assert.equal(draftSummary('{"summary":"Hello\\n\\u0041'), 'Hello\nA');
 const originalFetch=globalThis.fetch, progress=[];
 let checked=0;
 const output=JSON.stringify(plan([{action:'add',layer:'text',values:{text:'Hello',textColor:'#008000'}}]));
 globalThis.fetch=async (_url,options)=>{
   assert.equal(JSON.parse(options.body).model,'llama3.2:latest');
   return new Response(new ReadableStream({start(controller){
     const events=[{type:'delta',text:'{"summary":"Draft'}, {type:'result',text:output}].map(e=>JSON.stringify(e)+'\n').join('');
     const bytes=new TextEncoder().encode(events);
     controller.enqueue(bytes.slice(0,17));controller.enqueue(bytes.slice(17));controller.close();
   }}));
 };
 try {
   const result=await new LocalDirector().generate({prompt:'write Hello',model:'llama3.2:latest',canvas,totalTime:5,scene:{},selectedIds:[]},new AbortController().signal,p=>{assert.equal(checked,p.label==='Validation complete. Waiting to apply…'?1:0);progress.push(p);},p=>{applyPlan(empty(),p,canvas);checked++;});
   assert.equal(result.operations[0].values.text,'Hello'); assert.equal(checked,1);
   assert.ok(progress.some(p=>p.label.includes('characters received'))); assert.ok(progress.every(p=>!p.preview));
 } finally {globalThis.fetch=originalFetch;}
});

test('local director corrects invalid payload once and never validates partial or cancelled streams', async () => {
 const browserUrl=await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl});
 const {LocalDirector}=await import(await moduleUrl('../src/utils/ai/localDirector.ts',{'./editorProtocol':browserUrl}));
 const originalFetch=globalThis.fetch;const input={prompt:'write Hello',model:'llama3.2:latest',canvas,totalTime:5,scene:{},selectedIds:[]};
 let calls=0, checked=0;
 try {
   globalThis.fetch=async (_url,options)=>{
     calls++; if(calls===2) assert.ok(JSON.parse(options.body).correction.error);
     return new Response(JSON.stringify({type:'result',text:calls===1?'{}':JSON.stringify(plan([]))})+'\n');
   };
   await new LocalDirector().generate(input,new AbortController().signal,()=>{},()=>checked++);
   assert.equal(calls,2);assert.equal(checked,1);
   globalThis.fetch=async()=>new Response(JSON.stringify({type:'delta',text:'{"summary":"Unfinished'})+'\n');
   await assert.rejects(new LocalDirector().generate(input,new AbortController().signal,()=>{},()=>checked++),/stopped before finishing/);
   assert.equal(checked,1);
   globalThis.fetch=async (_url,options)=>{if(options.signal.aborted) throw new DOMException('Stopped','AbortError');return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError'))));};
   const controller=new AbortController();const director=new LocalDirector();
   const pending=director.generate(input,controller.signal,()=>{},()=>checked++);director.dispose();
   await assert.rejects(pending,{name:'AbortError'});assert.equal(checked,1);
 }finally{globalThis.fetch=originalFetch;}
});

test('local route lists installed models and rejects missing/cloud models, other origins and production', async () => {
 const browserUrl=await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl});
 const mock='data:text/javascript;base64,'+Buffer.from(`export class Ollama { async show({model}){return {capabilities:model==='embed'?['embedding']:['completion']};} async list(){return {models:[{name:'embed',size:5},{name:'local:7b',size:123},{name:'remote:cloud',size:0,remote_host:'cloud'}]};} abort(){} }`).toString('base64');
 const route=await import(await moduleUrl('../app/api/ai/director/route.ts',{'"ollama"':JSON.stringify(mock),'../../../../src/utils/ai/editorProtocol':browserUrl}));
 const previous=process.env.NODE_ENV;
 try {
   process.env.NODE_ENV='development';
   const response=await route.GET(new Request('http://localhost:3000/api/ai/director'));
   assert.deepEqual((await response.json()).models,[{name:'local:7b',size:123}]);
   const input={prompt:'write Hello',canvas,totalTime:5,scene:{},selectedIds:[]};
   for(const model of ['missing:7b','remote:cloud','embed']) {
     const denied=await route.POST(new Request('http://localhost:3000/api/ai/director',{method:'POST',body:JSON.stringify({input,model})}));
     assert.equal(denied.status,409);
   }
   assert.equal((await route.GET(new Request('http://localhost:3000/api/ai/director',{headers:{Origin:'https://other.test'}}))).status,403);
   process.env.NODE_ENV='production';
   assert.equal((await route.GET(new Request('http://localhost:3000/api/ai/director'))).status,404);
 } finally {if(previous===undefined) delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
});

test('assistant preview shows at most six generated words and suppresses echoed input', async () => {
 const browserUrl=await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl});
 const {assistantPreview}=await import(await moduleUrl('../src/utils/ai/localDirector.ts',{'./editorProtocol':browserUrl}));
 assert.equal(assistantPreview('{"summary":"Draw a blue outline"}','Draw a blue outline'), '');
 assert.equal(assistantPreview('{"summary":"Draw a blue','Draw a blue outline'), '');
 assert.equal(assistantPreview('{"summary":"I am preparing the outline with a smooth upward movement"}','Draw a blue outline'), 'outline with a smooth upward movement');
 assert.equal(assistantPreview('{"operations":[]}', 'Draw a blue outline'), '');
});

test('malformed JSON passes through route to one correction before any document validation', async () => {
 const browserUrl=await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl});
 const mock='data:text/javascript;base64,'+Buffer.from(`let calls=0;export class Ollama {
 async show(){return {capabilities:["completion"]};}
 async list(){return {models:[{name:'test:local',size:123}]};} abort(){}
 async *chat(request){
 const serialized=JSON.parse(JSON.stringify(request));
 if(!serialized.format || typeof serialized.format!=='object' || !Array.isArray(serialized.format.anyOf))throw new Error('Missing serialized schema object');
 if(!serialized.format.anyOf[0].properties.operations.items.anyOf.every(op=>op.properties.action.enum[0]==='add'))throw new Error('Schema must match the empty scene');
 calls++;if(calls===2 && !request.messages.some(m=>m.content.includes('could not be applied')))throw new Error('Missing correction');yield {done:true,done_reason:'stop',message:{content:calls===1?'{"version":1,"summary":"Draft",oops}':'{"version":1,"summary":"Prepared a title.","operations":[{"action":"add","layer":"text","values":{"text":"Hello"}}]}'}};}
 }`).toString('base64');
 const route=await import(await moduleUrl('../app/api/ai/director/route.ts',{'"ollama"':JSON.stringify(mock),'../../../../src/utils/ai/editorProtocol':browserUrl}));
 const {LocalDirector}=await import(await moduleUrl('../src/utils/ai/localDirector.ts',{'./editorProtocol':browserUrl}));
 const originalFetch=globalThis.fetch, previous=process.env.NODE_ENV;let calls=0,checked=0;
 try {
 process.env.NODE_ENV='development';
 globalThis.fetch=async (_url,options)=>{calls++;return route.POST(new Request('http://localhost:3000/api/ai/director',options));};
 const result=await new LocalDirector().generate({prompt:'write Hello',model:'test:local',canvas,totalTime:5,scene:{},selectedIds:[]},new AbortController().signal,()=>{},p=>{checked++;applyPlan(empty(),p,canvas);});
 assert.equal(calls,2);assert.equal(checked,1);assert.equal(result.operations[0].values.text,'Hello');
 }finally{globalThis.fetch=originalFetch;if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
});

test('Ollama grammar avoids expanded repetition limits without weakening final validation', async () => {
 const {EDITOR_RESPONSE_SCHEMA,OLLAMA_RESPONSE_SCHEMA}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 function compare(native,grammar){
   if(Array.isArray(native)){assert.equal(grammar.length,native.length);native.forEach((v,i)=>compare(v,grammar[i]));return;}
   if(!native||typeof native!=='object'){assert.deepEqual(grammar,native);return;}
   for(const [key,value] of Object.entries(native)){
     if(['maxItems','maxLength','title','description'].includes(key))assert.equal(Object.hasOwn(grammar,key),false);
     else compare(value,grammar[key]);
   }
 }
 compare(EDITOR_RESPONSE_SCHEMA,OLLAMA_RESPONSE_SCHEMA);
 assert.equal(EDITOR_RESPONSE_SCHEMA.anyOf[0].properties.operations.maxItems,80);
 assert.throws(()=>parseEditorResponse(JSON.stringify(plan(Array.from({length:81},()=>({action:'add',layer:'text',values:{text:'x'}}))))),/too few or too many/);
 assert.throws(()=>parseEditorResponse(JSON.stringify(plan([{action:'add',layer:'text',values:{text:'x'.repeat(2001)}}]))),/too long/);
 assert.throws(()=>parseEditorResponse(JSON.stringify(plan([{type:'add',layer:'Line',values:{}}]))),/unsupported/);
});

test('development diagnostics include partial responses when a stream fails', async () => {
 const protocolUrl=await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl});
 const {LocalDirector}=await import(await moduleUrl('../src/utils/ai/localDirector.ts',{'./editorProtocol':protocolUrl}));
 const originalFetch=globalThis.fetch, previous=process.env.NODE_ENV, originalError=console.error,originalInfo=console.info;
 const logged=[];
 try{
 process.env.NODE_ENV='development';console.error=(...args)=>logged.push(args);console.info=()=>{};
 globalThis.fetch=async()=>new Response(JSON.stringify({type:'delta',text:'{"summary":"Partial assistant answer'})+'\n'+JSON.stringify({type:'error',message:'Disconnected'})+'\n');
 await assert.rejects(new LocalDirector().generate({prompt:'draw',model:'test:local',canvas,totalTime:5,scene:{},selectedIds:[]},new AbortController().signal,()=>{}),/Disconnected/);
 assert.ok(logged.some(args=>args.includes('{"summary":"Partial assistant answer')));
 }finally{globalThis.fetch=originalFetch;console.error=originalError;console.info=originalInfo;if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
});

test('scene-constrained generation cannot invent existing targets and keeps motion after content', async () => {
 const {responseSchemaForScene,OLLAMA_RESPONSE_SCHEMA}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const input={contextPolicy:'selective',prompt:'edit',canvas,totalTime:5,scene:{},selectedIds:[]};
 const emptySchema=responseSchemaForScene(input),emptyOps=emptySchema.anyOf[0].properties.operations.items.anyOf;
 assert.ok(emptyOps.every(op=>op.properties.action.enum[0]==='add'));
 const text=emptyOps.find(op=>op.properties.layer.enum[0]==='text');
 assert.equal(Object.keys(text.properties.values.properties).at(-1),'keyframes');
 const populated=responseSchemaForScene({...input,scene:{text:[{id:'text-real'}]}}).anyOf[0].properties.operations.items.anyOf;
 const targetOps=populated.filter(op=>op.properties.targetId);
 assert.ok(targetOps.length>0);targetOps.forEach(op=>assert.deepEqual(op.properties.targetId.enum,['text-real']));
 assert.ok(OLLAMA_RESPONSE_SCHEMA.anyOf[0].properties.operations.items.anyOf.some(op=>op.properties.targetId&&!op.properties.targetId.enum));
});

test('shared compositor paints underlines for wrapped and curved text only when enabled', async () => {
 const stub='data:text/javascript;base64,'+Buffer.from('export const computeAnimState=()=>({});export const computeTransition=()=>({});export const evalKeyframes=()=>({});export const applyKfOverride=()=>({});export const brushPath=()=>{};export const revealedBrushPath=()=>{};export const buildCanvasFilterString=()=>"";export const applyChromaKey=()=>{};export const applyEdgeThin=()=>{};').toString('base64');
 const replacements={'function drawWrappedText(':'export function drawWrappedText(','function drawCurvedText(':'export function drawCurvedText(','./measureText':await moduleUrl('../src/utils/measureText.ts')};
 for(const path of ['./AnimationEngine','./keyframes','./brushPath','./colorAdjustments','./chromaKey'])replacements[path]=stub;
 const {drawWrappedText,drawCurvedText}=await import(await moduleUrl('../src/utils/compositeFrame.ts',replacements));
 const rectangles=[];const ctx={font:'bold 32px Arial',textAlign:'left',textBaseline:'top',measureText:t=>({width:t.length*16,actualBoundingBoxDescent:30}),fillText(){},strokeText(){},fillRect(...args){rectangles.push(args);},save(){},restore(){},translate(){},rotate(){}};
 drawWrappedText(ctx,'hello world',0,0,90,40,false,false);assert.equal(rectangles.length,0);
 drawWrappedText(ctx,'hello world',0,0,90,40,false,true);assert.equal(rectangles.length,2);assert.equal(rectangles[0][2],80);assert.equal(rectangles[1][1]-rectangles[0][1],40);
 rectangles.length=0;drawCurvedText(ctx,'hello',30,false,200,true);assert.equal(rectangles.length,5);assert.equal(ctx.font,'bold 32px Arial');
});

test('unselected layers retain geometry and style for relative edits without exposing asset URLs', () => {
 const m=editorMessages({prompt:'move it beside the other layer',canvas,totalTime:5,selectedIds:[],scene:{image:[{id:'image-real',imageX:120,imageY:50,width:300,height:100,rotation:25,src:'blob:private'}]}});
 const scene=JSON.parse(m[1].content.split('\nRequest:')[0].slice(7));
 assert.equal(scene.layers[0].imageX,120);assert.equal(scene.layers[0].rotation,25);
 assert.equal(scene.layers[0].width,300);assert.ok(!('src' in scene.layers[0]));
});
test('AI exposes only rendered per-layer animation tracks', () => {
 assert.deepEqual(FIELD_SCHEMAS.blur.keyframes.items.properties.prop.enum,['x','y','blur']);
 assert.ok(!FIELD_SCHEMAS.shape.keyframes.items.properties.prop.enum.includes('curve'));
 assert.ok(FIELD_SCHEMAS.text.keyframes.items.properties.prop.enum.includes('curve'));
 assert.throws(()=>applyPlan(empty(),plan([{action:'add',layer:'blur',values:{keyframes:[{prop:'rotation',keys:[{t:0,value:0},{t:2,value:90}]}]}}]),canvas),/unsupported/);
});
test('new static layers reject redundant motion without changing the source document', () => {
 const doc=empty();
 assert.throws(()=>applyPlan(doc,plan([{action:'add',layer:'text',values:{text:'Hello',keyframes:[{prop:'y',keys:[{t:0,value:300},{t:5,value:300}]}]}}]),canvas),/constant/);
 assert.deepEqual(doc,empty());
});
test('brush reveal follows pixel arc length, supports smooth closed curves, and preserves complete geometry', async () => {
 const {brushPath,revealedBrushPath}=await import(await moduleUrl('../src/utils/brushPath.ts'));
 const p=[{x:0,y:0},{x:200,y:0},{x:200,y:100}];
 assert.equal(revealedBrushPath(p,false,false,0),'');
 assert.equal(revealedBrushPath(p,false,false,0.5),'M 0 0 L 150 0');
 assert.equal(revealedBrushPath(p,false,false,1),brushPath(p));
 assert.equal(revealedBrushPath(p,true,true,1),brushPath(p,true,true));
 assert.ok(!revealedBrushPath(p,true,true,0.5).endsWith('Z'));
 const doc=applyPlan(empty(),plan([{action:'add',layer:'brush',values:{points:[{x:0,y:0},{x:1,y:1}],animation:'drawIn',drawDuration:3,endTime:5}}]),canvas);
 assert.equal(doc.brushes[0].drawDuration,3);
});
test('capability lookup is unavailable after the one permitted inspection', async () => {
 const {responseSchemaForScene}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const schema=responseSchemaForScene({prompt:'draw',canvas,totalTime:5,scene:{},selectedIds:[]},false);
 assert.equal(schema.anyOf.length,2);assert.ok(schema.anyOf.every(branch=>!branch.properties?.inspect));assert.ok(schema.anyOf[0].properties.operations);
});

test('scene conflict check permits no-op replacements and rejects actual concurrent edits', async () => {
 const {sameEditorDocument}=await import(editorUrl);
 const doc=applyPlan(empty(),plan([{action:'add',layer:'text',values:{text:'Hello'}}]),canvas);
 assert.ok(sameEditorDocument(doc,structuredClone(doc)));
 const changed=structuredClone(doc);changed.texts[0].textColor='#ff0000';
 assert.equal(sameEditorDocument(doc,changed),false);
 const file=new Blob(['media']);assert.equal(sameEditorDocument({file},{file:new Blob(['media'])}),false);
});
test('selective optimization keeps model-chosen inspection; complete context exposes fields immediately', async () => {
 const {responseSchemaForScene}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const input={contextPolicy:'selective',prompt:'edit',canvas,totalTime:5,scene:{},selectedIds:[]};
 const textFields=s=>s.anyOf[0].properties.operations.items.anyOf.find(o=>o.properties.layer.enum[0]==='text').properties.values.properties;
 assert.ok(!textFields(responseSchemaForScene(input)).shadowColor);
 assert.ok(textFields(responseSchemaForScene(input,false,['text'])).shadowColor);
 assert.ok(textFields(responseSchemaForScene({...input,contextPolicy:'complete'})).shadowColor);
});

const { compileDrawing } = await import(drawingUrl);
const partFixture = () => ({ summary:'Two parts share a moving pivot',duration:3,parts:[
 {n:'pivot',g:'group',b:[.5,.5,1,1],m:[[0,0,0,0,1],[3,.1,0,90,1.2]]},
 {n:'bar',g:'rect',parent:'pivot',b:[.2,0,.12,.06],c:'#ff0000'},
 {n:'outline',g:'path',parent:'pivot',b:[-.2,0,.1,.08],c:'transparent',closed:false,stroke:'#0088ff',p:[[0,1],[.5,0],[1,1]],smooth:true},
]});
test('compact named parts compile into validated native editable layers without mutating input',()=>{
 const source=partFixture(),snapshot=structuredClone(source);
 const p=compileDrawing(source,canvas),doc=applyPlan(empty(),p,canvas);
 assert.deepEqual(source,snapshot);assert.equal(doc.shapes.length,1);assert.equal(doc.brushes.length,1);
 assert.deepEqual(parseEditorResponse(JSON.stringify(source),canvas),p);
 assert.throws(()=>parseEditorResponse(JSON.stringify(source)),/canvas/);
 assert.equal(p.operations[0].values.x,720.64);
 const k=p.operations[0].values.keyframes;
 assert.equal(k.find(t=>t.prop==='rotation').keys.at(-1).value,90);
 assert.equal(k.find(t=>t.prop==='scale').keys.at(-1).value,1.2);
 assert.ok(Math.abs(k.find(t=>t.prop==='x').keys.at(-1).value+57.6)<1e-5);
 assert.ok(Math.abs(k.find(t=>t.prop==='y').keys.at(-1).value-138.24)<1e-5);
 assert.ok(k.every(t=>t.keys.length<=64));
});
test('compiled shared-pivot paths follow true rotation and scale between keys within a pixel',()=>{
 const p=compileDrawing(partFixture(),canvas),v=p.operations[0].values;
 const evalTrack=(prop,t,fallback)=>{const ks=v.keyframes.find(k=>k.prop===prop)?.keys;if(!ks)return fallback;const r=ks.findIndex(k=>k.t>=t);if(r<=0)return r===0?ks[0].value:ks.at(-1).value;const a=ks[r-1],b=ks[r];return a.value+(b.value-a.value)*(t-a.t)/(b.t-a.t);};
 for(let t=0;t<=3;t+=.017){
  const theta=t/3*Math.PI/2,s=1+t/3*.2;
  const actualX=v.x+v.width/2+evalTrack('x',t,0),actualY=v.y+v.height/2+evalTrack('y',t,0);
  const wantedX=352+(.5+t/3*.1+.2*s*Math.cos(theta))*576,wantedY=72+(.5+.2*s*Math.sin(theta))*576;
  assert.ok(Math.hypot(actualX-wantedX,actualY-wantedY)<.6);
  assert.ok(Math.abs(evalTrack('rotation',t,0)-t/3*90)<.001);
 }
});
test('drawing geometry rejects cycles, invalid colors, degenerate paths, off-canvas and meaningless animation',()=>{
 const rejected=[
  x=>x.parts[1].parent='missing',x=>x.parts[0].parent='bar',x=>x.parts[1].n='pivot',
  x=>x.parts[1].b=[10,0,.2,.2],x=>x.parts[1].b[2]=0,x=>x.parts[1].c='javascript:bad',
  x=>x.parts[2].p=[[0,0],[0,0]],x=>{x.parts[2].closed=true;x.parts[2].p=[[0,0],[.5,.5],[1,1]];},
  x=>x.parts[0].m=[[0,0,0,0,1],[3,0,0,0,1]],x=>x.parts[0].m=[[0,0,0,0,1],[0,0,0,90,1]],
  x=>x.parts[0].m=[[0,0,0,0,1],[3,2,0,90,1]],x=>x.parts[1].url='https://example.com',
 ];
 for(const mutate of rejected){const d=partFixture();mutate(d);assert.throws(()=>compileDrawing(d,canvas),/Drawing:/);}
 assert.throws(()=>compileDrawing({summary:'spin',parts:[{n:'dot',g:'ellipse',b:[.5,.5,.1,.1],c:'#fff',m:[[0,0,0,0,1],[3,0,0,180,1]]}]},canvas),/no visible effect/);
 assert.throws(()=>compileDrawing({summary:'many',parts:Array.from({length:25},(_,i)=>({n:String(i),g:'rect',b:[.5,.5,.1,.1],c:'#fff'}))},canvas),/1..24/);
});
test('nested parents compose their local rotation with ancestor translation and scale',()=>{
 const d={summary:'nested',parts:[{n:'root',g:'group',b:[.5,.5,1,1],a:90},{n:'child',g:'group',parent:'root',b:[.2,0,1,1],a:-90},{n:'mark',g:'rect',parent:'child',b:[.1,0,.1,.05],c:'#fff'}]};
 const v=compileDrawing(d,canvas).operations[0].values;
 assert.ok(Math.abs(v.x+v.width/2-(640+.1*576))<1e-5);
 assert.ok(Math.abs(v.y+v.height/2-(360+.2*576))<1e-5);
 assert.equal(v.rotation,0);assert.equal(v.keyframes,undefined);
});
test('full-turn parent rotation follows an arc instead of collapsing equal endpoint positions',()=>{
 const d=partFixture();d.parts[0].m=[[0,0,0,0,1],[3,0,0,360,1]];
 const v=compileDrawing(d,canvas).operations[0].values;
 const x=v.keyframes.find(k=>k.prop==='x').keys;
 assert.equal(x[0].value,x.at(-1).value);assert.ok(x.some(k=>k.value<-200));
 d.parts[0].m[1][3]=720;assert.throws(()=>compileDrawing(d,canvas),/64 native keys/);
});
test('decoder requires complete path payloads, while native text remains independently available',async()=>{
 const {responseSchemaForScene}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const s=responseSchemaForScene({scene:{},prompt:'',canvas,totalTime:5,selectedIds:[]});
 const branches=s.anyOf.find(b=>b.properties?.parts).properties.parts.items.anyOf;
 const path=branches.find(b=>b.properties.g.enum.includes('path'));
 assert.ok(path.required.includes('p'));assert.ok(path.required.includes('closed'));
 assert.doesNotMatch('',new RegExp(path.properties.c.pattern));assert.match('#ff0088',new RegExp(path.properties.c.pattern));
 assert.equal(path.properties.p.items.items.enum[0],0);assert.equal(path.properties.p.items.items.enum.at(-1),1);assert.equal(path.properties.p.items.items.enum.length,21);
 const text=s.anyOf[0].properties.operations.items.anyOf.find(b=>b.properties.action.enum[0]==='add'&&b.properties.layer.enum[0]==='text');
 assert.deepEqual(text.properties.values.required,['text','textColor']);
});
test('decoder asks for an explicit edit/draw choice before either payload',async()=>{
 const {responseSchemaForScene}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const s=responseSchemaForScene({scene:{},prompt:'',canvas,totalTime:5,selectedIds:[]});
 for(const branch of s.anyOf.filter(b=>!b.properties?.inspect))assert.deepEqual(Object.keys(branch.properties).slice(0,2),['mode','version']);
 assert.deepEqual(s.anyOf[0].properties.mode.enum,['edit']);assert.deepEqual(s.anyOf[1].properties.mode.enum,['draw']);
 const native=plan([{action:'add',layer:'text',values:{text:'Hello',textColor:'#00ff00'}}]);
 assert.deepEqual(parseEditorResponse(JSON.stringify({mode:'edit',...native})),native);
 assert.throws(()=>parseEditorResponse(JSON.stringify({mode:'draw',...native})),/edit mode/);
});

test('registered media actions expose chroma key with strict paint and parameter bounds', async () => {
 const {EDIT_ACTIONS,editorCapabilityRegistry}=await import(editorUrl);
 const {EDITOR_RESPONSE_SCHEMA}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const branches=EDITOR_RESPONSE_SCHEMA.anyOf[0].properties.operations.items.anyOf;
 for(const [action,spec] of Object.entries(EDIT_ACTIONS)) for(const layer of spec.layers) assert.ok(branches.some(b=>b.properties.action.enum[0]===(action==='move'?'moveOnTimeline':action)&&b.properties.layer.enum[0]===layer));
 assert.ok(editorCapabilityRegistry().unavailable.removeBackground.includes('frame by frame'));
 const ck={enabled:true,color:'#00ff00',tolerance:.4,edgeFeather:.12,edgeThin:0};
 const doc=clipDoc();
 const result=applyPlan(doc,plan([{action:'update',layer:'video',targetId:'clip-1',values:{chromaKey:ck}}]),canvas);
 assert.deepEqual(result.clips[0].chromaKey,ck);assert.equal(result.clips[0].src,doc.clips[0].src);assert.equal(doc.clips[0].chromaKey,undefined);
 for(const patch of [{color:'transparent'},{tolerance:2},{edgeFeather:0},{edgeThin:-2},{enabled:'yes'}]) assert.throws(()=>applyPlan(doc,plan([{action:'update',layer:'video',targetId:'clip-1',values:{chromaKey:{...ck,...patch}}}]),canvas));
 assert.throws(()=>applyPlan(doc,plan([{action:'update',layer:'video',targetId:'clip-1',values:{chromaKey:{enabled:true}}}]),canvas),/missing/);
 assert.throws(()=>applyPlan(doc,plan([{action:'split',layer:'audio',targetId:'audio-1',at:2}]),canvas),/Unsupported split/);
});

test('timeline context keeps source ranges, linked audio, effects and playhead without leaking sources',()=>{
 const doc=clipDoc();doc.clips[0].startTime=2;doc.clips[0].endTime=8;doc.clips[0].startPosition=4;doc.clips[0].endPosition=10;doc.clips[0].speed=1;
 doc.effects=[{id:'fx',clipId:'clip-1',type:'shake',startTime:0,endTime:2,intensity:.5}];
 const scene=sceneForModel(doc);const messages=editorMessages({prompt:'Mute selected video',canvas,totalTime:10,playhead:5,selectedIds:['clip-1','gone'],scene});
 const sent=JSON.parse(messages[1].content.slice(7).split('\nRequest:')[0]);const v=sent.layers.find(x=>x.layer==='video'),a=sent.layers.find(x=>x.layer==='audio');
 assert.equal(v.timelineStart,4);assert.equal(v.sourceStart,2);assert.equal(v.sourceEnd,8);assert.equal(v.label,'Video 1');assert.equal(v.effects[0].type,'shake');assert.deepEqual(v.linkedAudioIds,['audio-1']);
 assert.equal(a.clipId,'clip-1');assert.equal(a.timelineEnd,10);assert.equal(a.startTime,0);assert.equal(sent.playhead,5);assert.deepEqual(sent.selectedIds,['clip-1']);
 assert.ok(!JSON.stringify(messages).includes('blob:private'));assert.ok(!JSON.stringify(messages).includes('private.mp4'));assert.ok(!JSON.stringify(messages).includes('private-file'));
 assert.ok(messages[0].content.includes('Automatic subject background removal is not connected'));
});

test('media multi-step executor prepares one immutable transaction and rejects no-ops and unsupported requests',async()=>{
 const {executeEditorPlan}=await import(editorUrl);const doc=clipDoc();const original=JSON.stringify(doc);
 const ops=[{action:'trim',layer:'video',targetId:'clip-1',sourceStart:1,sourceEnd:4},{action:'update',layer:'video',targetId:'clip-1',values:{muted:true,chromaKey:{enabled:true,color:'#00ff00',tolerance:.4,edgeFeather:.12,edgeThin:0},colorAdjustments:{brightness:1,contrast:1,saturation:.5,temperature:0}}},{action:'move',layer:'video',targetId:'clip-1',at:2}];
 const next=executeEditorPlan(doc,plan(ops),canvas);assert.equal(next.clips[0].src,doc.clips[0].src);assert.equal(next.clips[0].startTime,1);assert.equal(next.clips[0].endTime,4);assert.equal(next.clips[0].startPosition,2);assert.equal(next.clips[0].endPosition,5);assert.equal(next.audio[0].muted,true);assert.equal(JSON.stringify(doc),original);
 assert.throws(()=>executeEditorPlan(doc,{...plan([]),summary:'Subject cutout is not available through AI. Use BG Remove.'},canvas),/Subject cutout/);
 assert.throws(()=>executeEditorPlan(doc,plan([{action:'update',layer:'video',targetId:'clip-1',values:{x:0}}]),canvas),/already match/);
 assert.throws(()=>executeEditorPlan(doc,plan([...ops,{action:'update',layer:'video',targetId:'missing',values:{x:1}}]),canvas),/no longer exists/);assert.equal(JSON.stringify(doc),original);
});

test('model contract distinguishes Canvas motion from scheduling; decoder preserves native timeline semantics', async () => {
 const {responseSchemaForScene}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const doc=clipDoc(),input={prompt:'Move the selected video from left to right over 3 seconds',canvas,totalTime:10,scene:sceneForModel(doc),selectedIds:['clip-1']};
 const actions=responseSchemaForScene(input).anyOf[0].properties.operations.items.anyOf.map(b=>b.properties.action.enum[0]);
 assert.ok(actions.includes('moveOnTimeline'));assert.ok(!actions.includes('move'));
 const instructions=editorMessages(input)[0].content;
 assert.match(instructions,/A duration is not a new start time/);assert.match(instructions,/preserve timelineStart\/startPosition\/endPosition/);
 const spatial=parseEditorResponse(JSON.stringify({mode:'edit',...plan([{action:'update',layer:'video',targetId:'clip-1',values:{keyframes:[{prop:'x',keys:[{t:0,value:-200},{t:3,value:200}]}]}}])}),canvas);
 const animated=applyPlan(doc,spatial,canvas);
 assert.equal(animated.clips[0].startPosition,0);assert.equal(animated.clips[0].endPosition,10);assert.deepEqual(animated.audio,doc.audio);
 assert.deepEqual(animated.clips[0].keyframes[0].keys.map(({t,value})=>[t,value]),[[0,-200],[3,200]]);
 const scheduled=applyPlan(doc,parseEditorResponse(JSON.stringify({mode:'edit',...plan([{action:'moveOnTimeline',layer:'video',targetId:'clip-1',at:3}])}),canvas),canvas);
 assert.equal(scheduled.clips[0].startPosition,3);assert.equal(scheduled.audio[0].startTime,3);assert.equal(scheduled.clips[0].x,doc.clips[0].x);
});

async function localDirectorModule(){
 const protocol=await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl});
 return import(await moduleUrl('../src/utils/ai/localDirector.ts',{'./editorProtocol':protocol}));
}
const directorInput={prompt:'Draw a simple outline',model:'test:local',canvas,totalTime:5,scene:{},selectedIds:[]};
test('deadline and cancellation settle even stalled fetch/read and permit a subsequent request', async () => {
 const {LocalDirector}=await localDirectorModule(),originalFetch=globalThis.fetch;
 try {
  for(const stage of ['fetch','read']){
   globalThis.fetch=async()=>stage==='fetch'?new Promise(()=>{}):new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('{"type":"delta","text":"{\\"summary\\":\\"Created your drawing\\""}\n'));}}));
   const director=new LocalDirector(30),statuses=[];let checked=0;
   await assert.rejects(director.generate(directorInput,new AbortController().signal,p=>statuses.push(p),()=>checked++),/3-minute limit/);
   assert.equal(checked,0);assert.ok(statuses.every(p=>!p.preview&&!p.label.includes('Created your drawing')));
   globalThis.fetch=async()=>new Response(JSON.stringify({type:'result',text:JSON.stringify(plan([]))})+'\n');
   await director.generate(directorInput,new AbortController().signal,()=>{},()=>checked++);assert.equal(checked,1);
  }
  globalThis.fetch=async()=>new Response(new ReadableStream());
  const controller=new AbortController(),director=new LocalDirector(500);
  const pending=director.generate(directorInput,controller.signal,()=>{});setTimeout(()=>controller.abort(),10);
  await assert.rejects(pending,{name:'AbortError'});
 }finally{globalThis.fetch=originalFetch;}
});
test('tool inspection consumes the second inference slot and invalid result cannot start a third call', async () => {
 const {LocalDirector}=await localDirectorModule(),originalFetch=globalThis.fetch;let calls=0;
 try{
  globalThis.fetch=async()=>{calls++;return new Response([{type:'reset'},{type:'result',text:'{}'}].map(e=>JSON.stringify(e)).join('\n')+'\n');};
  await assert.rejects(new LocalDirector().generate(directorInput,new AbortController().signal,()=>{}),/correction was skipped/);assert.equal(calls,1);
 }finally{globalThis.fetch=originalFetch;}
});
test('valid generated plans report validation but never success before the panel commits', async () => {
 const {LocalDirector}=await localDirectorModule(),originalFetch=globalThis.fetch,statuses=[];
 try{
  const response=JSON.stringify({...plan([{action:'add',layer:'text',values:{text:'Hello'}}]),summary:'Successfully created your drawing'});
  globalThis.fetch=async()=>new Response([{type:'delta',text:response},{type:'result',text:response}].map(e=>JSON.stringify(e)).join('\n')+'\n');
  await new LocalDirector().generate(directorInput,new AbortController().signal,p=>statuses.push(p),p=>applyPlan(empty(),p,canvas));
  assert.ok(statuses.some(p=>p.label.includes('Validating')));assert.ok(statuses.every(p=>!p.preview&&!/success|ready/i.test(p.label)));
 }finally{globalThis.fetch=originalFetch;}
});
test('server deadline terminates a stalled Ollama stream with an explicit timeout; output exhaustion is not retried', async () => {
 const protocol=await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl});
 const mock='data:text/javascript;base64,'+Buffer.from(`export class Ollama {async list(){return {models:[{name:'test:local'}]};}async show(){return {capabilities:['completion']};}abort(){}async *chat(){if(globalThis.__stallDirector)await new Promise(()=>{});yield {done:true,done_reason:'length',message:{content:'{}'}};}}`).toString('base64');
 const route=await import(await moduleUrl('../app/api/ai/director/route.ts',{'"ollama"':JSON.stringify(mock),'../../../../src/utils/ai/editorProtocol':protocol}));
 const previous=process.env.NODE_ENV;
 try{
  process.env.NODE_ENV='development';globalThis.__stallDirector=true;
  const request=()=>new Request('http://localhost:3000/api/ai/director',{method:'POST',body:JSON.stringify({input:directorInput,model:'test:local',timeoutMs:20})});
  const timed=await(await route.POST(request())).text();assert.match(timed,/3-minute limit/);assert.ok(!timed.includes('"type":"result"'));
  globalThis.__stallDirector=false;
  const limited=await(await route.POST(request())).text();assert.match(limited,/output limit/);assert.ok(!limited.includes('"type":"result"'));
 }finally{delete globalThis.__stallDirector;if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
});

test('terminal result settles without waiting for stream closure; final event need not have a newline', async () => {
 const {LocalDirector}=await localDirectorModule(),originalFetch=globalThis.fetch;
 try{
  for(const open of [true,false]){
   globalThis.fetch=async()=>new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(JSON.stringify({type:'result',text:JSON.stringify(plan([]))})+(open?'\n':'')));if(!open)c.close();}}));
   const result=await new LocalDirector(100).generate(directorInput,new AbortController().signal,()=>{});assert.deepEqual(result.operations,[]);
  }
 }finally{globalThis.fetch=originalFetch;}
});

test('compact media prompt retains timeline and coordinate semantics without repeated registry prose', () => {
 const doc=clipDoc();const input={prompt:'Edit the selected video',canvas,totalTime:10,scene:sceneForModel(doc),selectedIds:['clip-1']};
 const messages=editorMessages(input),system=messages[0].content,scene=JSON.parse(messages[1].content.slice(7).split('\nRequest:')[0]);
 assert.ok(messages.reduce((n,m)=>n+m.content.length,0)<6500);
 assert.match(system,/value=desiredCanvasPosition-basePosition/);assert.match(system,/right is canvas.width-width\*scale/);
 for(const feature of ['split','trim','chromaKey','colorAdjustments','keyframes','brush','parent'])assert.ok(system.toLowerCase().includes(feature.toLowerCase()));
 assert.deepEqual(scene.selectedIds,['clip-1']);assert.ok(scene.layers.some(l=>l.id==='clip-1'&&l.sourceEnd===10&&l.timelineEnd===10));
});
test('client telemetry separates transport, parse/compile and native validation without extra inference', async () => {
 const {LocalDirector}=await localDirectorModule(),originalFetch=globalThis.fetch,metrics=[];let calls=0;
 try{
  globalThis.fetch=async()=>{calls++;return new Response([{type:'metrics',stage:'prepared',constructionMs:1},{type:'metrics',stage:'inference',inputTokens:100,outputTokens:20,promptMs:20,generationMs:50},{type:'result',text:JSON.stringify(plan([{action:'add',layer:'text',values:{text:'Hi'}}]))}].map(e=>JSON.stringify(e)).join('\n')+'\n');};
  await new LocalDirector().generate(directorInput,new AbortController().signal,()=>{},p=>applyPlan(empty(),p,canvas),m=>metrics.push(m));
  assert.equal(calls,1);for(const stage of ['browserHeaders','browserFirstByte','prepared','inference','validation'])assert.ok(metrics.some(m=>m.stage===stage));
  const measured=metrics.find(m=>m.stage==='validation');assert.ok(measured.parseCompileMs>=0&&measured.validationMs>=0);assert.equal(measured.calls,1);
 }finally{globalThis.fetch=originalFetch;}
});

test('layout references use native scaled visible bounds, not viewport zoom or source aspect guesses', async () => {
 const {layoutReference}=await import(await moduleUrl('../src/utils/ai/textLayout.ts'));
 const doc=clipDoc();Object.assign(doc.clips[0],{x:450,y:10,width:360,height:640,scale:1,transition:'none'});
 assert.deepEqual(layoutReference(doc,canvas,'clip-1'),{x:450,y:10,width:360,height:640,start:0,end:10});
 Object.assign(doc.clips[0],{x:-50,y:0,width:400,height:300,scale:2});
 assert.equal(layoutReference(doc,canvas,'clip-1').width,750);
 doc.clips[0].rotation=30;assert.throws(()=>layoutReference(doc,canvas,'clip-1'),/rotated/);
 assert.throws(()=>layoutReference(doc,canvas,'missing'),/existing/);
 assert.equal(layoutReference(doc,canvas,'canvas').width,1280);
});

// Deterministic font fixture for compiler edge cases; real browser font metrics
// and rendered pixels are tested separately in ai-layout.browser.mjs.
function withLayoutCanvas(fn) {
 const saved=globalThis.document;
 globalThis.document={createElement:()=>({getContext:()=>({font:'',measureText(text){return {width:text.length*parseFloat(this.font.match(/([\d.]+)px/)[1])*.55};}})})};
 try{return fn();}finally{if(saved===undefined)delete globalThis.document;else globalThis.document=saved;}
}
test('semantic title layout compiles safe offset keys and mute in one native transaction',()=>withLayoutCanvas(()=>{
 const doc=clipDoc();Object.assign(doc.clips[0],{x:450,y:10,width:360,height:640,scale:1,transition:'none'});
 const next=applyPlan(doc,plan([{action:'add',layer:'text',values:{text:'Welcome to my video',textColor:'#FFFF00',isBold:true},layout:{relativeTo:'clip-1',anchor:'top-center',motion:'left-to-right',duration:3}},{action:'update',layer:'video',targetId:'clip-1',values:{muted:true}}]),canvas);
 const t=next.texts[0],keys=t.keyframes[0].keys;assert.equal(t.textAlign,'center');assert.ok(t.fontSize<64);assert.ok(t.textY<50);assert.equal(keys[1].t,3);
 assert.ok(t.textX+keys[0].value>=450);assert.ok(t.textX+keys[1].value+t.width<=810);
 assert.equal(next.audio[0].muted,true);assert.equal(next.clips[0].startPosition,0);assert.equal(doc.texts.length,0);
}));
test('layout preserves explicit size/position/alignment and resolves final media geometry',()=>withLayoutCanvas(()=>{
 const doc=clipDoc();Object.assign(doc.clips[0],{x:100,y:0,width:600,height:600,transition:'none'});
 const next=applyPlan(doc,plan([{action:'add',layer:'text',values:{text:'Hi',fontSize:24,textX:250,textY:40,width:120,textAlign:'right'},layout:{relativeTo:'clip-1',anchor:'bottom-left'}},{action:'update',layer:'video',targetId:'clip-1',values:{x:200}}]),canvas);
 assert.equal(next.texts[0].fontSize,24);assert.equal(next.texts[0].textX,250);assert.equal(next.texts[0].textY,40);assert.equal(next.texts[0].width,120);assert.equal(next.texts[0].textAlign,'right');
 const automatic=applyPlan(doc,plan([{action:'add',layer:'text',values:{text:'Hi'},layout:{relativeTo:'clip-1',anchor:'top-left'}},{action:'update',layer:'video',targetId:'clip-1',values:{x:200}}]),canvas);
 assert.equal(automatic.texts[0].textX,230);
}));
test('layout rejects impossible sizes, offscreen keys and invalid duration atomically; explicit offscreen is allowed',()=>withLayoutCanvas(()=>{
 const doc=clipDoc();const add=(values,layout={})=>plan([{action:'update',layer:'video',targetId:'clip-1',values:{muted:true}},{action:'add',layer:'text',values:{text:'Welcome',...values},layout:{relativeTo:'canvas',anchor:'top-center',...layout}}]);
 assert.throws(()=>applyPlan(doc,add({fontSize:600,width:100}),canvas),/cannot fit/);
 assert.throws(()=>applyPlan(doc,add({textX:-30}),canvas),/visible reference/);
 assert.throws(()=>applyPlan(doc,add({keyframes:[{prop:'x',keys:[{t:0,value:0},{t:3,value:5000}]}]}),canvas),/visible reference/);
 assert.throws(()=>applyPlan(doc,add({}, {motion:'left-to-right',duration:20}),canvas),/duration/);
 assert.throws(()=>applyPlan(doc,add({keyframes:[{prop:"x",keys:[{t:1.25,value:-64}]}]}, {motion:"left-to-right",duration:3}),canvas),/layout motion or explicit position/);
 assert.equal(applyPlan(doc,add({textX:-30},{allowOffscreen:true}),canvas).texts[0].textX,-30);
 assert.equal(doc.audio[0].muted,false);assert.equal(doc.texts.length,0);
}));
test('composition placement is independent of selected media, and context includes clipped media layout bounds',()=>withLayoutCanvas(()=>{
 const doc=clipDoc();Object.assign(doc.clips[0],{x:800,y:200,width:200,height:400,transition:'none'});
 const layer=applyPlan(doc,plan([{action:'add',layer:'text',values:{text:'Hi'},layout:{relativeTo:'canvas',anchor:'top-center'}}]),canvas).texts[0];
 assert.ok(Math.abs(layer.textX+layer.width/2-canvas.width/2)<.1);
 const scene=sceneForModel(doc,canvas);assert.equal(scene.video[0].layoutBounds.width,200);assert.equal(scene.video[0].fitMode,'stored-box');
 assert.ok(!JSON.stringify(scene).includes('blob:private'));
}));
test('native plans reject layout on non-text operations and retain literal layout schema constraints',()=>{
 assert.throws(()=>parsePlan(JSON.stringify(plan([{action:'update',layer:'video',targetId:'clip-1',values:{x:1},layout:{relativeTo:'canvas',anchor:'center'}}]))),/unsupported field/);
 assert.throws(()=>parsePlan(JSON.stringify(plan([{action:'add',layer:'text',values:{text:'Hi'},layout:{relativeTo:'canvas',anchor:'somewhere'}}]))),/unsupported value/);
 assert.throws(()=>applyPlan(clipDoc(),plan([{action:'delete',layer:'text',targetId:'x',layout:{relativeTo:'canvas',anchor:'center'}}]),canvas),/only available/);
});

test('multiple auto-layout titles keep distinct editable keyframe IDs',()=>withLayoutCanvas(()=>{
 const next=applyPlan(empty(),plan(['One','Two'].map(text=>({action:'add',layer:'text',values:{text},layout:{relativeTo:'canvas',anchor:'top-center',motion:'left-to-right',duration:3}}))),canvas);
 const ids=next.texts.flatMap(t=>t.keyframes.flatMap(track=>track.keys.map(k=>k.id)));
 assert.equal(new Set(ids).size,4);
}));

test('model layout axes resolve every placement without replacing explicit native values',()=>withLayoutCanvas(()=>{
 const anchors=[['top-left','top-center','top-right'],['center-left','center','center-right'],['bottom-left','bottom-center','bottom-right']];
 for(const [i,vertical] of ['top','middle','bottom'].entries())for(const [j,horizontal] of ['left','center','right'].entries()){
  const values={text:'Literal title',fontSize:24,textX:100,textY:80,width:300,textAlign:'right'};
  const p=parseEditorResponse(JSON.stringify({mode:'edit',...plan([{action:'add',layer:'text',values,layout:{relativeTo:'canvas',vertical,horizontal}}])}),canvas);
  assert.deepEqual(p.operations[0].values,values);
  assert.deepEqual(p.operations[0].layout,{relativeTo:'canvas',anchor:anchors[i][j]});
  const t=applyPlan(empty(),p,canvas).texts[0];
  assert.equal(t.fontSize,24);assert.equal(t.textX,100);assert.equal(t.textY,80);assert.equal(t.width,300);assert.equal(t.textAlign,'right');
 }
 const p=parseEditorResponse(JSON.stringify({mode:'edit',...plan([{action:'add',layer:'text',values:{text:'Moving'},layout:{relativeTo:'canvas',vertical:'bottom',horizontal:'right',motion:'right-to-left',duration:2,margin:.1}}])}),canvas);
 const t=applyPlan(empty(),p,canvas).texts[0],keys=t.keyframes[0].keys;
 assert.equal(keys[1].t-keys[0].t,2);assert.ok(keys[0].value>keys[1].value);
 assert.ok(t.textY>canvas.height/2);assert.equal(p.operations[0].layout.margin,.1);
}));

test('model layout requires both valid axes and rejects mixed formats; legacy anchors remain readable',async()=>{
 const {responseSchemaForScene}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const schema=responseSchemaForScene({prompt:'',canvas,totalTime:5,selectedIds:[],scene:{video:[{id:'v'}]}});
 const add=schema.anyOf[0].properties.operations.items.anyOf.find(o=>o.properties.layer.enum[0]==='text'&&o.properties.action.enum[0]==='add');
 assert.deepEqual(add.properties.layout.required,['relativeTo','vertical','horizontal']);
 assert.equal(add.properties.layout.properties.anchor,undefined);
 assert.deepEqual(add.properties.layout.properties.relativeTo.enum,['canvas','v']);
 const response=layout=>JSON.stringify({mode:'edit',...plan([{action:'add',layer:'text',values:{text:'Hello'},layout}])});
 for(const bad of [{vertical:'top'},{horizontal:'center'},{vertical:'above',horizontal:'center'},{vertical:'top',horizontal:'center',anchor:'bottom-left'}])
  assert.throws(()=>parseEditorResponse(response({relativeTo:'canvas',...bad}),canvas));
 assert.equal(parseEditorResponse(response({relativeTo:'canvas',anchor:'center-left'}),canvas).operations[0].layout.anchor,'center-left');
});

const routingProtocol=()=>moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}).then(url=>import(url));
const routedInput=(prompt)=>({contextPolicy:"selective",prompt,canvas,totalTime:10,selectedIds:['clip-1'],scene:{...sceneForModel(clipDoc(),canvas),image:[{id:'other-image',imageX:10,imageY:20,width:50,height:60}],video:[...sceneForModel(clipDoc(),canvas).video,{id:'other-video',label:'Other',x:20,width:100,height:100}]}});
const suppliedScene=p=>JSON.parse(p.messages[1].content.slice(7).split('\nRequest:')[0]);

test('selective mute uses registry fields, linked audio and selected context without geometry or drawing',async()=>{
 const {prepareDirectorRequest}=await routingProtocol(),input=routedInput('Mute the selected video. Keep all positions and timing unchanged.'),original=structuredClone(input);
 const p=prepareDirectorRequest(input);assert.equal(p.route.mode,'selective');assert.deepEqual(p.route.capabilities,['audio']);
 const scene=suppliedScene(p);assert.deepEqual(scene.layers.map(l=>l.id).sort(),['audio-1','clip-1']);assert.equal(scene.layers[1]?.width,undefined);
 const branches=p.format.anyOf[0].properties.operations.items.anyOf;
 for(const b of branches){assert.equal(b.properties.action.enum[0],'update');assert.ok(['video','audio'].includes(b.properties.layer.enum[0]));assert.deepEqual(Object.keys(b.properties.values.properties).sort(),b.properties.layer.enum[0]==='video'?['muted']:['muted','volume']);}
 assert.ok(!p.format.anyOf.some(b=>b.properties?.parts));assert.ok(!p.messages[0].content.includes('Drawing parts:'));assert.ok(p.metrics.promptChars<p.metrics.baselinePromptChars*.65);assert.deepEqual(input,original);
});

test('multi-step route combines text layout and audio while preserving reference bounds and original words',async()=>{
 const {prepareDirectorRequest}=await routingProtocol();const input=routedInput('Add yellow bold text "Welcome" at the top center of the selected video and mute it.');
 const p=prepareDirectorRequest(input);assert.equal(p.route.mode,'selective');assert.ok(p.route.capabilities.includes('text')&&p.route.capabilities.includes('audio'));
 const ops=p.format.anyOf[0].properties.operations.items.anyOf;
 assert.ok(ops.some(o=>o.properties.layer.enum[0]==='text'&&o.properties.action.enum[0]==='add'));
 assert.ok(ops.some(o=>o.properties.layer.enum[0]==='video'&&o.properties.values.properties.muted));
 assert.ok(suppliedScene(p).layers.find(l=>l.id==='clip-1').layoutUnavailable);assert.ok(p.messages[1].content.endsWith(input.prompt));
 const text=ops.find(o=>o.properties.layer.enum[0]==='text');assert.deepEqual(text.properties.layout.properties.relativeTo.enum,['canvas','clip-1']);
});

test('unknown or relational intent falls back without partial routing; quoted words cannot choose tools',async()=>{
 const {prepareDirectorRequest,editorMessages,responseSchemaForScene}=await routingProtocol();
 for(const prompt of ['Mute the selected video and stabilize it','Move it beside the other image','Do not mute the selected video','Create a flying animal','Remove the selected video background','Make it look cinematic','Add text \"delete selected video','म्यूट वीडियो','Mute the selected video and delete text','Mute video \"Intro\"']){
  const input=routedInput(prompt),p=prepareDirectorRequest(input);assert.equal(p.route.mode,'fallback',prompt);assert.deepEqual(p.messages,editorMessages(input));assert.deepEqual(p.format,responseSchemaForScene(input));
 }
 const p=prepareDirectorRequest(routedInput('Add text "mute delete draw" at the top center.'));assert.deepEqual(p.route.capabilities,['text']);assert.ok(!p.route.operations.some(o=>o.action==='delete'));
});

test('routing retains native animation and cut constraints; repair restores full context',async()=>{
 const {prepareDirectorRequest}=await routingProtocol();
 for(const prompt of ['Animate the selected video from left to right over 3 seconds','Trim the selected video from 1 to 3 seconds','Split the selected video at 2 seconds','Draw a simple shape']){
  const p=prepareDirectorRequest(routedInput(prompt));assert.equal(p.route.mode,'selective',prompt);
  if(prompt.startsWith('Animate'))assert.match(p.messages[0].content,/pixel OFFSETS/);
  if(prompt.startsWith('Trim'))assert.match(p.messages[0].content,/source-second/);
  if(prompt.startsWith('Split'))assert.match(p.messages[0].content,/timeline seconds/);
  if(prompt.startsWith('Draw'))assert.ok(p.format.anyOf.some(b=>b.properties?.parts));
 }
 const p=prepareDirectorRequest(routedInput('Mute the selected video'),{response:'{}',error:'invalid'});assert.equal(p.route.mode,'fallback');assert.ok(suppliedScene(p).layers.some(l=>l.id==='other-video'));assert.ok(p.format.anyOf.some(b=>b.properties?.parts));
});

test('API clarification makes no Ollama calls; model lookup restores full context within two calls',async()=>{
 const protocol=await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl});
 const mock='data:text/javascript;base64,'+Buffer.from(`export class Ollama {async list(){globalThis.__routeLists++;return {models:[{name:'routing:local'}]};}async show(){return {capabilities:['completion']};}abort(){}async *chat(request){globalThis.__routeRequests.push(request);yield {done:true,message:{content:globalThis.__routeSingle?' {"mode":"edit","version":1,"summary":"Muted","operations":[{"action":"update","layer":"video","targetId":"clip-1","values":{"muted":true}}]}':globalThis.__routeRequests.length===1?'{"inspect":["image"]}':'{"mode":"edit","version":1,"summary":"Need a clearer target","operations":[]}'}};}}`).toString('base64');
 const route=await import(await moduleUrl('../app/api/ai/director/route.ts',{'"ollama"':JSON.stringify(mock),'../../../../src/utils/ai/editorProtocol':protocol}));
 const previous=process.env.NODE_ENV;globalThis.__routeRequests=[];globalThis.__routeLists=0;
 try{
  process.env.NODE_ENV='development';const request=input=>new Request('http://localhost:3000/api/ai/director',{method:'POST',body:JSON.stringify({model:'routing:local',input})});
  const input=routedInput('Mute the selected video');const result=await(await route.POST(request({...input,selectedIds:[]}))).text();assert.match(result,/Select the layer/);assert.equal(globalThis.__routeLists,0);
  const events=(await(await route.POST(request(input))).text()).trim().split('\n').map(JSON.parse);
  assert.equal(globalThis.__routeRequests.length,2);assert.equal(globalThis.__routeRequests[0].format.anyOf.some(b=>b.properties?.parts),false);
  assert.ok(globalThis.__routeRequests[1].messages[1].content.includes('other-image'));assert.ok(globalThis.__routeRequests[1].format.anyOf.some(b=>b.properties?.parts));
  assert.ok(!globalThis.__routeRequests[1].format.anyOf.some(b=>b.properties?.inspect));assert.ok(events.some(e=>e.stage==='prepared'&&e.routeMode==='selective'));assert.ok(events.some(e=>e.stage==='routingFallback'));
  globalThis.__routeSingle=true;globalThis.__routeRequests=[];
  const single=(await(await route.POST(request(input))).text()).trim().split('\n').map(JSON.parse);
  assert.equal(globalThis.__routeRequests.length,1);
  const edit=parseEditorResponse(single.find(e=>e.type==='result').text,canvas);
  assert.equal(applyPlan(clipDoc(),edit,canvas).audio[0].muted,true);

 }finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;delete globalThis.__routeRequests;delete globalThis.__routeLists;delete globalThis.__routeSingle;}
});


test('routing keeps numbered and quantified targets, and clarifies an empty timeline instead of emitting an empty grammar',async()=>{
 const {prepareDirectorRequest}=await routingProtocol();
 for(const prompt of ['Mute the selected video and mute Video 2','Mute all videos']){
  const p=prepareDirectorRequest(routedInput(prompt));assert.equal(p.route.mode,'selective');assert.ok(suppliedScene(p).layers.some(l=>l.id==='other-video'));
 }
 const p=prepareDirectorRequest({contextPolicy:'selective',prompt:'Trim the video from 1 to 3 seconds',canvas,totalTime:5,scene:{},selectedIds:[]});assert.equal(p.route.mode,'clarify');assert.match(p.route.clarification,/No matching/);
});

test('conflict comparison ignores absent optional properties but protects document and media edits', async () => {
 const {editorDocumentDifference,sameEditorDocument}=await import(editorUrl);
 const before=clipDoc(),after=structuredClone(before);
 after.clips[0].keyframes=undefined;
 assert.equal(editorDocumentDifference(before,after),null);
 assert.equal(editorDocumentDifference(after,before),null);
 for(const [field,value] of [['x',30],['muted',true],['width',720],['src','blob:replacement'],['startPosition',1],['keyframes',[]]]){
   const changed=structuredClone(after);changed.clips[0][field]=value;
   assert.equal(editorDocumentDifference(before,changed),`document.clips[0].${field}`);
 }
 assert.equal(sameEditorDocument({file:new Blob(['same'])},{file:new Blob(['same'])}),false);
 assert.equal(editorDocumentDifference(canvas,{...canvas,width:720},'canvas'),'canvas.width');
});

test('playback and selection changes do not change the document captured by AI', async () => {
 const {editorDocumentDifference}=await import(editorUrl);
 const before={doc:clipDoc(),canvas,currentTime:0,selectedIds:['clip-1'],playing:false};
 const after={...before,doc:structuredClone(before.doc),canvas:{...canvas},currentTime:5,selectedIds:[],playing:true};
 assert.equal(editorDocumentDifference(before.doc,after.doc),null);
 assert.equal(editorDocumentDifference(before.canvas,after.canvas),null);
 after.doc.audio[0].muted=true;
 assert.equal(editorDocumentDifference(before.doc,after.doc),'document.audio[0].muted');
});

test('development telemetry is bounded and unavailable storage cannot interrupt editing', async () => {
 const {recordDirectorMetric}=await localDirectorModule();
 const env=process.env.NODE_ENV,storage=globalThis.sessionStorage,info=console.info;
 let saved='[]';
 try {
   process.env.NODE_ENV='development'; console.info=()=>{};
   globalThis.sessionStorage={getItem:()=>saved,setItem:(_key,value)=>{saved=value;}};
   for(let i=0;i<105;i++)recordDirectorMetric({stage:'inference',requestId:'test',outputTokens:i});
   const events=JSON.parse(saved);assert.equal(events.length,100);assert.equal(events[0].outputTokens,5);
   globalThis.sessionStorage={getItem:()=>{throw Error('blocked');}};
   assert.doesNotThrow(()=>recordDirectorMetric({stage:'conflict',changedField:'document.clips[0].x'}));
 }finally{process.env.NODE_ENV=env;globalThis.sessionStorage=storage;console.info=info;}
});

const conversation = await import(await moduleUrl('../src/utils/ai/conversation.ts', {'./editorPlan':editorUrl}));
const inputFor = (doc,prompt,selectedIds=[]) => ({contextPolicy:"selective",prompt,scene:sceneForModel(doc,canvas),canvas,totalTime:doc.totalTime,selectedIds});
test('conversation follows committed IDs across text edits using current document values', () => {
 const before=clipDoc();
 let doc=applyPlan(before,plan([{action:'add',layer:'text',values:{text:'Welcome',textColor:'#ffff00'}}]),canvas);
 let history=conversation.rememberEdit([], 'Add text',before,doc);
 const id=doc.texts[0].id;
 for(const prompt of ['Make it bigger','Change its color to pink','Move it to the bottom','Animate it from left to right']){
   const resolved=conversation.resolveConversation(inputFor(doc,prompt),history);
   assert.equal(resolved.clarification,undefined);assert.deepEqual(resolved.input.references,[{id,layer:'text'}]);
   assert.match(resolved.input.prompt,/selected text/);
   const next=applyPlan(doc,plan([{action:'update',layer:'text',targetId:id,values:{fontSize:doc.texts[0].fontSize+2}}]),canvas);
   history=conversation.rememberEdit(history,prompt,doc,next);doc=next;
 }
 assert.equal(doc.texts[0].id,id);
 const resolved=conversation.resolveConversation(inputFor(doc,'Make it bigger'),history);
 assert.equal(resolved.input.scene.text[0].fontSize,doc.texts[0].fontSize);
 const independent=inputFor(doc,'Now mute the video',['clip-1']);
 assert.equal(conversation.resolveConversation(independent,history).input,independent);
 assert.equal(conversation.resolveConversation(independent,history).input.references,undefined);
});
test('deleted and undone references clarify; redo restores the same identity; multiple subjects stay ambiguous',()=>{
 const before=empty(),after=applyPlan(before,plan([{action:'add',layer:'text',values:{text:'A'}}]),canvas);
 const history=conversation.rememberEdit([],'Add text',before,after);
 assert.ok(conversation.resolveConversation(inputFor(before,'Make it bigger'),history).clarification);
 assert.equal(conversation.resolveConversation(inputFor(structuredClone(after),'Make it bigger'),history).clarification,undefined);
 const two=applyPlan(before,plan([{action:'add',layer:'text',values:{text:'A'}},{action:'add',layer:'text',values:{text:'B'}}]),canvas);
 const multi=conversation.rememberEdit([],'Add two titles',before,two);
 assert.ok(conversation.resolveConversation(inputFor(two,'Make it bigger'),multi).clarification);
 assert.equal(conversation.resolveConversation(inputFor(two,'Make them bigger'),multi).input.references.length,2);
 const noHistory=conversation.resolveConversation(inputFor(after,'Make it bigger',[after.texts[0].id]),[]);
 assert.equal(noHistory.input.references[0].id,after.texts[0].id);
 const explicit=inputFor(after,'Change selected text color to pink',[after.texts[0].id]);
 assert.equal(conversation.resolveConversation(explicit,multi).input,explicit);
});
test('history is bounded and linked audio does not create a false second subject',()=>{
 const before=clipDoc(),after=applyPlan(before,plan([{action:'update',layer:'video',targetId:'clip-1',values:{muted:true}}]),canvas);
 let history=[];
 for(let i=0;i<20;i++)history=conversation.rememberEdit(history,'mute video',before,after);
 assert.equal(history.length,6);assert.deepEqual(history.at(-1).refs,[{id:'clip-1',layer:'video'}]);
});
test('text plus mute routing retains both capabilities; incomplete native plan is rejected atomically',async()=>{
 const {prepareDirectorRequest}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const before=clipDoc();
 const input=inputFor(before,"Add yellow bold text 'Welcome' at the top center of the selected video and mute it",['clip-1']);
 const prepared=prepareDirectorRequest(input);
 assert.ok(prepared.metrics.capabilities.includes('audio'));assert.ok(prepared.metrics.capabilities.includes('text'));
 const add={action:'add',layer:'text',values:{text:'Welcome',isBold:true,textColor:'#ffff00'}};
 const incomplete=plan([add]);
 assert.throws(()=>conversation.assertRequestedOutcomes(input,incomplete,before,applyPlan(before,incomplete,canvas)),/requested mute/);
 const full=plan([add,{action:'update',layer:'video',targetId:'clip-1',values:{muted:true}}]);
 const after=applyPlan(before,full,canvas);
 conversation.assertRequestedOutcomes(input,full,before,after);
 assert.equal(after.clips[0].muted,true);assert.equal(after.audio[0].muted,true);assert.equal(before.audio[0].muted,false);
 // Already satisfied mute is valid: no fake operation is required.
 conversation.assertRequestedOutcomes(input,incomplete,after,applyPlan(after,incomplete,canvas));
 const onlyMute=plan(full.operations.slice(1));
 assert.throws(()=>conversation.assertRequestedOutcomes(input,onlyMute,before,applyPlan(before,onlyMute,canvas)),/requested text/);
});
test('follow-up selective routing retains text layout and resolves references without prior prompts',async()=>{
 const {prepareDirectorRequest}=await import(await moduleUrl('../src/utils/ai/editorProtocol.ts',{'./drawingCompiler':drawingUrl,'./editorPlan':editorUrl}));
 const before=clipDoc(),after=applyPlan(before,plan([{action:'add',layer:'text',values:{text:'Welcome'}}]),canvas);
 const history=conversation.rememberEdit([],'private previous request',before,after);
 const result=conversation.resolveConversation(inputFor(after,'Move it to the bottom'),history);
 const prepared=prepareDirectorRequest(result.input);
 assert.equal(prepared.metrics.routeMode,'selective');
 assert.ok(prepared.messages.some(m=>m.content.includes(after.texts[0].id)));
 assert.ok(prepared.messages.every(m=>!m.content.includes('private previous request')));
 const bad=plan([{action:'update',layer:'video',targetId:'clip-1',values:{x:10}}]);
 assert.throws(()=>conversation.assertRequestedOutcomes(result.input,bad,after,applyPlan(after,bad,canvas)),/referenced layer/);
});

// Phase 6: deterministic compilation uses the same document, registry and executor.
const simple = await import(await moduleUrl('../src/utils/ai/simpleCommands.ts', {'./editorPlan':editorUrl}));
const directTextDoc = () => applyPlan(clipDoc(),plan([{action:'add',layer:'text',values:{text:'Welcome',fontSize:32,width:250,height:45,textX:100,textY:100}}]),canvas);
function direct(doc,prompt,ids=[]){
 const input=inputFor(doc,prompt,ids),result=simple.compileSimpleCommand(input,doc);
 assert.equal(result.kind,'ready',result.reason);
 const next=applyPlan(doc,result.plan,canvas);simple.assertSimpleResult(result,next);
 conversation.assertRequestedOutcomes(input,result.plan,doc,next);
 return {next,result};
}
test('simple grammar consumes the whole instruction and routes complex/negated/creative requests intact',()=>{
 for(const prompt of ['mute selected video','Unmute the video.','Please make selected text bigger by 20%','change its color to pink','make it not bold','trim video 1 from 1 to 3 seconds'])assert.ok(simple.parseSimpleCommand(prompt),prompt);
 for(const prompt of ['do not mute video','mute video after 2 seconds','mute video and add text','make it bigger than the image','draw a pink cat','move it left to right over 3 seconds','move it to the bottom of the selected video','trim video from 1 to 3 minutes','make the title say bigger','change its color to pink except the first word'])assert.equal(simple.parseSimpleCommand(prompt),null,prompt);
});
test('width-only text resize reproduces false success and observable font-size guard rejects it',async()=>{
 const {executeEditorPlan}=await import(editorUrl),before=directTextDoc(),id=before.texts[0].id;
 const input=inputFor(before,'make selected text bigger',[id]);
 const wrong=plan([{action:'update',layer:'text',targetId:id,values:{width:400}}]);
 const changed=executeEditorPlan(before,wrong,canvas);assert.equal(changed.texts[0].fontSize,32);
 assert.throws(()=>conversation.assertRequestedOutcomes(input,wrong,before,changed),/requested size change/);
 const {next}=direct(before,'make selected text bigger',[id]);assert.equal(next.texts[0].fontSize,40);assert.equal(before.texts[0].fontSize,32);
});
test('contextual direct resize respects committed ID over another selected text and uses current values after undo/redo',()=>{
 const before=directTextDoc(),doc=applyPlan(before,plan([{action:'add',layer:'text',values:{text:'Second',fontSize:20,width:200,textX:50,textY:50}}]),canvas);
 const id=doc.texts[1].id,history=conversation.rememberEdit([],'Add second text',before,doc);
 const resolved=conversation.resolveConversation(inputFor(doc,'Make it bigger',[doc.texts[0].id]),history);assert.equal(resolved.clarification,undefined);
 const result=simple.compileSimpleCommand(resolved.input,doc);assert.equal(result.kind,'ready');assert.equal(result.plan.operations[0].targetId,id);
 const next=applyPlan(doc,result.plan,canvas);assert.equal(next.texts[1].fontSize,25);assert.equal(next.texts[0].fontSize,32);
 assert.ok(conversation.resolveConversation(inputFor(before,'Make it bigger'),history).clarification);
 const restored=structuredClone(doc);assert.equal(simple.compileSimpleCommand(conversation.resolveConversation(inputFor(restored,'Make it bigger'),history).input,restored).plan.operations[0].values.fontSize,25);
});
test('mute and unmute include linked audio; already satisfied is distinguishable without another transaction',()=>{
 const before=clipDoc(),{next,result}=direct(before,'Mute selected video',['clip-1']);
 assert.equal(next.clips[0].muted,true);assert.equal(next.audio[0].muted,true);assert.equal(simple.simpleSatisfied(result,before),false);assert.equal(simple.simpleSatisfied(result,next),true);
 const unmuted=direct(next,'Unmute the video').next;assert.equal(unmuted.audio[0].muted,false);
 const broken=structuredClone(next);broken.audio[0].muted=false;assert.equal(simple.simpleSatisfied(result,broken),false);
});
test('text color, styling, explicit size and relative percentage change actual registered properties',()=>{
 let doc=directTextDoc();const ids=[doc.texts[0].id];
 for(const [prompt,key,value] of [['change selected text color to purple','textColor','#800080'],['make selected text bold','isBold',true],['make selected text italic','isItalic',true],['make selected text underlined','isUnderline',true],['make selected text not bold','isBold',false],['set font size of selected text to 48px','fontSize',48],['make selected text smaller by 50%','fontSize',24]]){
  doc=direct(doc,prompt,ids).next;assert.equal(doc.texts[0][key],value);
 }
 assert.equal(doc.texts[0].text,'Welcome');assert.equal(doc.texts[0].textX,100);assert.equal(doc.texts[0].textY,100);
 const satisfied=simple.compileSimpleCommand(inputFor(doc,'set font size of selected text to 24px',ids),doc);assert.equal(simple.simpleSatisfied(satisfied,doc),true);
});
test('direct positions use existing responsive text layout and preserve font, timing, text and ID',()=>withLayoutCanvas(()=>{
 const before=directTextDoc(),id=before.texts[0].id;
 const {next}=direct(before,'move selected text to the bottom',[id]);const text=next.texts[0];
 assert.ok(text.textY>600);assert.equal(text.textX,(1280-text.width)/2);assert.equal(text.fontSize,32);assert.equal(text.id,id);assert.equal(text.startTime,before.texts[0].startTime);assert.equal(text.endTime,before.texts[0].endTime);
}));
test('media position changes Canvas coordinates only; resize and source trimming preserve timeline start',()=>{
 const before=clipDoc();Object.assign(before.clips[0],{x:50,y:50,width:200,height:100,scale:1,transition:'none',startPosition:2,endPosition:12});
 const placed=direct(before,'position selected video at the top right',['clip-1']).next;
 assert.equal(placed.clips[0].x,1044);assert.equal(placed.clips[0].y,36);assert.equal(placed.clips[0].startPosition,2);
 const enlarged=direct(before,'make selected video bigger by 50%',['clip-1']).next;assert.equal(enlarged.clips[0].scale,1.5);
 const cut=direct(before,'trim selected video from 1 to 3 seconds',['clip-1']).next;assert.equal(cut.clips[0].startTime,1);assert.equal(cut.clips[0].endTime,3);assert.equal(cut.clips[0].startPosition,2);assert.equal(cut.clips[0].endPosition,4);assert.equal(cut.audio[0].endTime,4);
});
test('unknown, multiple or moving targets fall back; invalid size/trim rejects without touching the document',()=>{
 const before=directTextDoc(),id=before.texts[0].id,snapshot=JSON.stringify(before);
 const two=applyPlan(before,plan([{action:'add',layer:'text',values:{text:'Other'}}]),canvas);
 assert.equal(simple.compileSimpleCommand(inputFor(two,'make text bigger'),two).kind,'fallback');
 assert.equal(simple.compileSimpleCommand(inputFor(before,'make selected text bigger',[]),before).kind,'fallback');
 for(const values of [{rotation:30},{animation:'fadeIn'},{keyframes:[{prop:'scale',keys:[{t:0,value:1},{t:2,value:2}]}]}]){
  const moving=applyPlan(before,plan([{action:'update',layer:'text',targetId:id,values}]),canvas);assert.equal(simple.compileSimpleCommand(inputFor(moving,'make selected text bigger',[id]),moving).kind,'fallback');
 }
 for(const prompt of ['set font size of text to 900px','make text smaller by 110%','trim video from 5 to 3 seconds','trim video from 1 to 30 seconds'])assert.throws(()=>simple.compileSimpleCommand(inputFor(before,prompt),before));
 assert.equal(JSON.stringify(before),snapshot);
});
test('direct compiler latency benchmark: 300 native validations and executions, zero inference calls',()=>{
 const before=directTextDoc(),samples=[],originalFetch=globalThis.fetch;let calls=0;
 try{globalThis.fetch=()=>{calls++;throw Error('Direct edits must not call a provider');};
  for(let i=0;i<300;i++){const start=performance.now();direct(before,i%3===0?'mute video':i%3===1?'make text bigger':'change text color to pink');samples.push(performance.now()-start);}
 }finally{globalThis.fetch=originalFetch;}
 samples.sort((a,b)=>a-b);assert.equal(calls,0);
 console.log('Phase6 deterministic benchmark',JSON.stringify({requests:300,inferenceCalls:calls,inferenceCallsAvoided:300,medianMs:samples[150],p95Ms:samples[285],maxMs:samples.at(-1)}));
});

test('already-satisfied color compares visual hex equivalence; geometry with clip effects goes to provider',()=>{
 const before=directTextDoc();before.texts[0].textColor='#fff';
 const expected=simple.compileSimpleCommand(inputFor(before,'make text white'),before);assert.equal(expected.kind,'ready');assert.equal(simple.simpleSatisfied(expected,before),true);
 before.effects=[{id:'effect',clipId:'clip-1',type:'shake',startTime:0,endTime:2}];
 assert.equal(simple.compileSimpleCommand(inputFor(before,'make video bigger'),before).kind,'fallback');
});

test('a model cannot claim removal of text styling by changing an unrelated field',()=>{
 const before=directTextDoc();before.texts[0].isBold=true;
 const wrong=plan([{action:'update',layer:'text',targetId:before.texts[0].id,values:{width:280}}]);
 assert.throws(()=>conversation.assertRequestedOutcomes(inputFor(before,'make text not bold'),wrong,before,applyPlan(before,wrong,canvas)),/requested properties/);
});

test('already-satisfied acknowledgements update conversational reference without modifying document or admitting stale IDs',()=>{
 const before=clipDoc(),doc=directTextDoc();doc.clips[0].muted=true;doc.audio[0].muted=true;
 let history=conversation.rememberEdit([],'Add text',before,doc);assert.ok(history.at(-1).refs.some(r=>r.layer==='text'));
 const snapshot=JSON.stringify(doc),result=simple.compileSimpleCommand(inputFor(doc,'mute video'),doc);assert.equal(simple.simpleSatisfied(result,doc),true);
 history=conversation.rememberEdit(history,'mute video',doc,doc,[{id:'clip-1',layer:'video'}]);
 const input=conversation.resolveConversation(inputFor(doc,'unmute it'),history).input;
 const next=applyPlan(doc,simple.compileSimpleCommand(input,doc).plan,canvas);assert.equal(next.clips[0].muted,false);assert.equal(next.audio[0].muted,false);assert.equal(JSON.stringify(doc),snapshot);
 const invalid=conversation.rememberEdit(history,'missing',doc,doc,[{id:'deleted',layer:'text'},{id:'clip-1',layer:'missing'}]);assert.deepEqual(invalid.at(-1).refs,[]);
});

// Held-out wording introduced after dispatch/context implementation; these are
// transport/compiler tests with supplied answers, NOT live language-model evaluations.
const {dispatchCommand}=await import(await moduleUrl('../src/utils/ai/commandDispatch.ts',{'./editorPlan':editorUrl}));
const naturalCommands=[
 'The lettering feels timid; give it more presence without changing what it says.',
 'Could you hush the footage but leave the soundtrack alone?',
 'Keep just seconds two through four of the take, and park the label in the lower-right corner.',
 'Let that drift horizontally while it fades; leave the source cut untouched.',
 'I want a softer picture, a violet heading and silence from the camera recording.',
 'Add a dark outline to the text rather than another title.',
 'Match the caption to the narrow recording, then bring the picture in gradually.',
 'Take away the lettering we were just working on, but preserve the sound.',
];
test('provider is default even for shortcut wording; opt-in is explicit and never executes partial commands',()=>{
 const doc=directTextDoc(),history=conversation.rememberEdit([],'Create title',clipDoc(),doc);
 const base=inputFor(doc,'mute video',['clip-1']);
 assert.equal(dispatchCommand(base,doc,history).mode,'provider');
 assert.equal(dispatchCommand(base,doc,history,true).mode,'shortcut');
 for(const prompt of [...naturalCommands,'mute video and make text bigger'])for(const enabled of [false,true]){
  const input=inputFor(doc,prompt,['clip-1']),dispatch=dispatchCommand(input,doc,history,enabled);
  assert.equal(dispatch.mode,'provider',prompt);assert.equal(dispatch.input.prompt,prompt);assert.equal(dispatch.input.contextPolicy,'complete');assert.deepEqual(dispatch.input.selectedIds,['clip-1']);assert.equal(dispatch.input.references,undefined);
 }
 const outside=structuredClone(doc);outside.texts[0].width=1200;
 assert.equal(dispatchCommand(inputFor(outside,'make text bigger'),outside,history,true).mode,'provider');
});
test('unfamiliar wording and capability combinations see every applicable registered field without lexical gating',async()=>{
 const {prepareDirectorRequest}=await routingProtocol(),doc=directTextDoc();
 for(const prompt of naturalCommands){
  const input=dispatchCommand(inputFor(doc,prompt,['clip-1']),doc,[]).input,p=prepareDirectorRequest(input);
  assert.equal(p.metrics.contextPolicy,'complete');assert.equal(p.route.mode,'fallback');assert.equal(p.metrics.originalLayers,p.metrics.suppliedLayers);assert.ok(p.messages[1].content.endsWith(prompt));
  const branches=p.format.anyOf[0].properties.operations.items.anyOf;
  for(const branch of branches)if(branch.properties.values){const layer=branch.properties.layer.enum[0];assert.deepEqual(Object.keys(branch.properties.values.properties).sort(),Object.keys(FIELD_SCHEMAS[layer]).sort());}
  for(const action of ['update','trim','split','delete','moveOnTimeline'])assert.ok(branches.some(b=>b.properties.action.enum[0]===action));
  assert.ok(p.format.anyOf.some(b=>b.properties?.parts));assert.ok(branches.some(b=>b.properties.layer.enum[0]==='brush'&&b.properties.action.enum[0]==='add'));
 }
});
test('provider conversation is bounded, keeps original wording and actual selection, and marks deleted/undone targets',async()=>{
 const doc=directTextDoc(),id=doc.texts[0].id;
 let history=[];for(let i=0;i<8;i++)history.push({prompt:'Private instructions '.repeat(60),refs:[{id,layer:'text'}]});
 const input=conversation.providerConversation(inputFor(doc,'It could be a little more prominent.',['clip-1']),history);
 assert.equal(input.prompt,'It could be a little more prominent.');assert.deepEqual(input.selectedIds,['clip-1']);assert.equal(input.references,undefined);assert.equal(input.conversation.length,3);assert.ok(input.conversation.every(t=>t.prompt.length===300&&t.refs[0].available));
 const missing=conversation.providerConversation(inputFor(clipDoc(),'Return that to its earlier size.'),history);assert.equal(missing.conversation.at(-1).refs[0].available,false);
 const restored=conversation.providerConversation(inputFor(structuredClone(doc),'Return that to its earlier size.'),history);assert.equal(restored.conversation.at(-1).refs[0].available,true);
 // Re-check supplied history status against the current document, not the client's claim.
 const {prepareDirectorRequest}=await routingProtocol();missing.conversation.at(-1).refs[0].available=true;
 assert.equal(suppliedScene(prepareDirectorRequest(missing)).recentConversation.at(-1).refs[0].available,false);
 const ambiguous=[{prompt:'Create two items',refs:[{id,layer:'text'},{id:'clip-1',layer:'video'}]}];
 const dispatch=dispatchCommand(inputFor(doc,'Make it bigger'),doc,ambiguous,true);assert.equal(dispatch.mode,'provider');assert.equal(dispatch.input.conversation.at(-1).refs.length,2);
});
test('one mocked provider call receives unfamiliar follow-up intact and applies current referenced layer',async()=>{
 const {LocalDirector}=await localDirectorModule(),originalFetch=globalThis.fetch,doc=directTextDoc(),id=doc.texts[0].id;
 const history=conversation.rememberEdit([],'Create a title',clipDoc(),doc);
 const prompt='The lettering feels timid; give it more presence without changing what it says.';
 const input=dispatchCommand(inputFor(doc,prompt,['clip-1']),doc,history).input;let calls=0;
 try{
  globalThis.fetch=async(url,options)=>{calls++;const request=JSON.parse(options.body);assert.equal(request.model,'openai::test-model');assert.equal(request.input.prompt,prompt);assert.equal(request.input.conversation[0].refs[0].id,id);assert.deepEqual(request.input.selectedIds,['clip-1']);
   return new Response(JSON.stringify({type:'result',text:JSON.stringify(plan([{action:'update',layer:'text',targetId:id,values:{fontSize:48,width:375,height:68}}]))})+'\n');};
  const generated=await new LocalDirector().generate({...input,model:'openai::test-model'},new AbortController().signal,()=>{},p=>applyPlan(doc,p,canvas));
  const next=applyPlan(doc,generated,canvas);conversation.assertRequestedOutcomes(input,generated,doc,next);assert.equal(next.texts[0].fontSize,48);assert.equal(next.texts[0].text,'Welcome');assert.equal(doc.texts[0].fontSize,32);assert.equal(calls,1);
 }finally{globalThis.fetch=originalFetch;}
});
test('unfamiliar multi-step native response combines trim, grade, audio and layout atomically',()=>withLayoutCanvas(()=>{
 const doc=directTextDoc(),id=doc.texts[0].id;
 const prompt='Keep just seconds two through four of the take, soften its colors, hush the camera recording, and tuck the label into the lower-right corner.';
 const input=dispatchCommand(inputFor(doc,prompt,['clip-1']),doc,[]).input;
 const response=JSON.stringify({mode:'edit',version:1,summary:'Prepared the requested edits.',operations:[
  {action:'trim',layer:'video',targetId:'clip-1',sourceStart:2,sourceEnd:4},
  {action:'update',layer:'video',targetId:'clip-1',values:{muted:true,colorAdjustments:{brightness:1,contrast:.9,saturation:.8,temperature:0}}},
  {action:'update',layer:'text',targetId:id,values:{fontSize:32},layout:{relativeTo:'canvas',vertical:'bottom',horizontal:'right'}},
 ]});
 const generated=parseEditorResponse(response,canvas),next=applyPlan(doc,generated,canvas);conversation.assertRequestedOutcomes(input,generated,doc,next);
 assert.equal(next.clips[0].startTime,2);assert.equal(next.clips[0].endTime,4);assert.equal(next.clips[0].startPosition,0);assert.equal(next.audio[0].muted,true);assert.equal(next.clips[0].colorAdjustments.saturation,.8);assert.ok(next.texts[0].textX>900&&next.texts[0].textY>600);assert.equal(doc.clips[0].startTime,0);
 const invalid=structuredClone(generated);invalid.operations.push({action:'update',layer:'video',targetId:'missing',values:{muted:true}});assert.throws(()=>applyPlan(doc,invalid,canvas));assert.equal(doc.clips[0].muted,undefined);
}));
test('provider plans are not constrained by shortcut margins, static boxes or unspecified resize amounts',()=>withLayoutCanvas(()=>{
 const doc=directTextDoc(),id=doc.texts[0].id,history=conversation.rememberEdit([],'Add text',clipDoc(),doc);
 const larger=plan([{action:'update',layer:'text',targetId:id,values:{fontSize:48}}]);
 const input=conversation.providerConversation(inputFor(doc,'Make it bigger',['clip-1']),history);
 conversation.assertRequestedOutcomes(input,larger,doc,applyPlan(doc,larger,canvas));
 const wrong=plan([{action:'update',layer:'text',targetId:id,values:{width:400}}]);assert.throws(()=>conversation.assertRequestedOutcomes(input,wrong,doc,applyPlan(doc,wrong,canvas)),/requested size change/);
 const positioned=plan([{action:'update',layer:'text',targetId:id,values:{fontSize:32},layout:{relativeTo:'canvas',anchor:'bottom-center',margin:.12}}]);
 conversation.assertRequestedOutcomes({...input,prompt:'Move text to the bottom'},positioned,doc,applyPlan(doc,positioned,canvas));
 const styled=plan([{action:'update',layer:'text',targetId:id,values:{strokeColor:'#000000',strokeWidth:3}}]);
 conversation.assertRequestedOutcomes({...input,prompt:'Add a dark outline to the text rather than another title.'},styled,doc,applyPlan(doc,styled,canvas));
}));

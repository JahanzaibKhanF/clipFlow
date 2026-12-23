import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url),cache=new Map();
const data=code=>'data:text/javascript;base64,'+Buffer.from(code).toString('base64');
const ollama=data(`export class Ollama {abort(){}async list(){return {models:[{name:'local:3b',size:123}]}}async show(){return {capabilities:['completion']}}async *chat(){throw Error('Unexpected Ollama generation in cloud tests')}}`);
async function mod(file){file=resolve(file);if(cache.has(file))return cache.get(file);let code=ts.transpileModule(await readFile(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText.replace(/import ['"]server-only['"];?/g,'');for(const m of [...code.matchAll(/from ["']([^"']+)["']/g)]){const name=m[1];const replacement=name==='ollama'?ollama:name.startsWith('.')?await mod(resolve(dirname(file),name+'.ts')):pathToFileURL(require.resolve(name)).href;code=code.replace(m[0],"from "+JSON.stringify(replacement));}const url=data(code);cache.set(file,url);return url;}
const {createProvider,selection,configuredCloudModels,publicError}=await import(await mod('src/server/ai/providers.ts'));
const collect=async stream=>{const events=[];for await(const e of stream)events.push(e);return events;};
const schema={type:'object',properties:{value:{type:'string'}},required:['value'],additionalProperties:false};
const input={model:'test-model',messages:[{role:'system',content:'Return the requested edit.'},{role:'user',content:'Make an edit.'}],schema,maxTokens:64};
const configs={OPENAI_API_KEY:'fake-openai-secret',OPENAI_MODELS:'test-model',ANTHROPIC_API_KEY:'fake-claude-secret',ANTHROPIC_MODELS:'test-model',GEMINI_API_KEY:'fake-gemini-secret',GEMINI_MODELS:'test-model',NODE_ENV:'development'};
async function configured(fn,extra={}){const merged={...configs,...extra};const old={};for(const [k,v]of Object.entries(merged)){old[k]=process.env[k];process.env[k]=v;}try{return await fn();}finally{for(const [k,v]of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;}}
function result(id,text='{"value":"done"}',reason){return id==='openai'?{choices:[{message:{content:text},finish_reason:reason??'stop'}],usage:{prompt_tokens:12,completion_tokens:8}}:id==='anthropic'?{content:[{type:'text',text}],stop_reason:reason??'end_turn',usage:{input_tokens:12,output_tokens:8}}:{candidates:[{content:{parts:[{thought:true,text:'hidden'},{text}]},finishReason:reason??'STOP'}],usageMetadata:{promptTokenCount:12,candidatesTokenCount:8}};}

test('default selection and server-configured provider catalog preserve local model names without keys',()=>configured(async()=>{
 assert.deepEqual(selection('local:3b'),{provider:'ollama',model:'local:3b'});
 assert.deepEqual(selection('openai::test-model'),{provider:'openai',model:'test-model'});
 assert.throws(()=>selection('openai::test-model','gemini'));
 assert.throws(()=>selection('test-model','unknown'));
 const list=configuredCloudModels();assert.equal(list.length,3);assert.ok(list.every(m=>m.capabilities.streaming===false));assert.ok(!JSON.stringify(list).includes('secret'));
 delete process.env.OPENAI_API_KEY;assert.equal(configuredCloudModels().length,2);
}));
for(const id of ['openai','anthropic','gemini'])test(`${id} maps messages, schema, usage and secrets on server only`,()=>configured(async()=>{
 let calls=0;const adapter=createProvider(id,new AbortController().signal,async(url,init)=>{
  calls++;const body=JSON.parse(init.body);assert.equal(init.redirect,'error');assert.ok(!url.includes('secret'));assert.ok(!init.body.includes('secret'));assert.ok(init.signal);
  if(id==='openai'){assert.equal(init.headers.Authorization,'Bearer fake-openai-secret');assert.equal(body.response_format.type,'json_object');assert.match(body.messages[0].content,/Return JSON matching this schema/);}
  if(id==='anthropic'){assert.equal(init.headers['x-api-key'],'fake-claude-secret');assert.deepEqual(body.output_config.format.schema,schema);assert.equal(body.messages[0].role,'user');}
  if(id==='gemini'){assert.equal(init.headers['x-goog-api-key'],'fake-gemini-secret');assert.deepEqual(body.generationConfig.responseJsonSchema,schema);assert.equal(body.contents[0].parts[0].text,input.messages[1].content);}
  return Response.json(result(id));
 });
 assert.equal(adapter.capabilities.streaming,false);
 await adapter.validate(input.model);const events=await collect(adapter.generate(input));assert.equal(calls,1);assert.equal(events[0].text,'{"value":"done"}');assert.equal(events[1].usage.inputTokens,12);assert.equal(events[1].usage.outputTokens,8);assert.equal(events[1].usage.loadMs,undefined);assert.equal(events[1].truncated,false);assert.ok(!JSON.stringify(events).includes('secret'));
}));
test('complex schemas use explicit instructions without dropping constraints or additional calls',()=>configured(async()=>{
 const complex={anyOf:[schema,{type:'object',properties:{x:{const:1}}}]};
 for(const id of ['anthropic','gemini']){
  let body;const adapter=createProvider(id,new AbortController().signal,async(_,init)=>{body=JSON.parse(init.body);return Response.json(result(id));});
  const events=await collect(adapter.generate({...input,schema:complex}));assert.ok(JSON.stringify(body).includes('anyOf'));assert.equal(body.output_config,undefined);assert.equal(body.generationConfig?.responseJsonSchema,undefined);assert.match(events[1].usage.structuredOutput,/instructions/);
 }
}));
test('missing configuration and unlisted models never contact a provider',()=>configured(async()=>{
 let calls=0;const a=createProvider('openai',new AbortController().signal,async()=>{calls++;throw Error('unexpected');});
 await assert.rejects(a.validate('not-allowed'),e=>e.code==='model');delete process.env.OPENAI_API_KEY;
 await assert.rejects(collect(a.generate(input)),e=>e.code==='configuration');assert.equal(calls,0);
}));
test('HTTP failures are sanitized with no retry or credential/body disclosure',()=>configured(async()=>{
 for(const status of [401,403,429,500]){let calls=0;const a=createProvider('openai',new AbortController().signal,async()=>{calls++;return new Response('fake-openai-secret private upstream content',{status});});await assert.rejects(collect(a.generate(input)),e=>e.message.includes(String(status))&&!e.message.includes('secret')&&!e.message.includes('private'));assert.equal(calls,1);}
 assert.ok(!publicError(Error('fake-openai-secret')).message.includes('secret'));
}));
test('malformed, refused, empty and truncated responses never masquerade as complete',()=>configured(async()=>{
 for(const response of [()=>new Response('invalid JSON'),()=>Response.json({choices:[{message:{refusal:'no'},finish_reason:'stop'}]}),()=>Response.json(result('openai','')),()=>Response.json(result('openai','hi','tool_calls'))]){
  const a=createProvider('openai',new AbortController().signal,async()=>response());await assert.rejects(collect(a.generate(input)));
 }
 for(const [id,reason]of [['openai','length'],['anthropic','max_tokens'],['gemini','MAX_TOKENS']]){
  const a=createProvider(id,new AbortController().signal,async()=>Response.json(result(id,'partial',reason)));const events=await collect(a.generate(input));assert.equal(events.at(-1).truncated,true);
 }
}));
test('cancellation and deadlines interrupt cloud requests without retries',()=>configured(async()=>{
 for(const timeout of [false,true]){
  const c=new AbortController();let calls=0;
  const a=createProvider('gemini',timeout?AbortSignal.timeout(15):c.signal,async(_,init)=>{calls++;return new Promise((_,reject)=>{if(init.signal.aborted)reject(init.signal.reason);else init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});});});
  const promise=collect(a.generate(input));if(!timeout)c.abort();await assert.rejects(promise,e=>e.code==='stopped');assert.equal(calls,1);
 }
}));
test('Director cloud result uses existing parse and native execution pipeline',()=>configured(async()=>{
 const route=await import(await mod('app/api/ai/director/route.ts'));
 const {parseEditorResponse}=await import(await mod('src/utils/ai/editorProtocol.ts'));
 const {applyPlan}=await import(await mod('src/utils/ai/editorPlan.ts'));
 const original=globalThis.fetch;let calls=0;
 const plan={version:1,summary:'Title',operations:[{action:'add',layer:'text',values:{text:'Example',textColor:'#ff00ff'}}]};
 try{globalThis.fetch=async()=>{calls++;return Response.json(result('openai',JSON.stringify(plan)));};
  const scene={prompt:'Add pink text Example',canvas:{width:640,height:480},totalTime:5,scene:{},selectedIds:[]};
  const response=await route.POST(new Request('http://localhost:3000/api/ai/director',{method:'POST',body:JSON.stringify({input:scene,model:'openai::test-model'})}));
  const events=(await response.text()).trim().split('\n').map(JSON.parse);const final=events.find(e=>e.type==='result');assert.ok(final);assert.equal(calls,1);
  const parsed=parseEditorResponse(final.text,scene.canvas);const doc={clips:[],texts:[],images:[],blurs:[],shapes:[],brushes:[],audio:[],effects:[],layerOrder:[],totalTime:5};
  const next=applyPlan(doc,parsed,scene.canvas);assert.equal(next.texts[0].text,'Example');assert.equal(next.texts[0].textColor,'#ff00ff');assert.equal(doc.texts.length,0);
  const catalog=await(await route.GET(new Request('http://localhost:3000/api/ai/director'))).json();assert.equal(catalog.models[0].name,'local:3b');assert.ok(catalog.models.some(m=>m.name==='gemini::test-model'));assert.ok(!JSON.stringify(catalog).includes('secret'));
 }finally{globalThis.fetch=original;}
}));
test('both experiment endpoints use shared cloud adapter without touching scene compilers',()=>configured(async()=>{
 const original=globalThis.fetch;let calls=0;
 try{globalThis.fetch=async()=>{calls++;return Response.json(result('anthropic','<svg viewBox="0 0 640 480"></svg>'));};
 for(const path of ['svg-experiment','procedural']){
  const route=await import(await mod(`app/api/ai/${path}/route.ts`));const r=await route.POST(new Request(`http://localhost:3000/api/ai/${path}`,{method:'POST',body:JSON.stringify({model:'anthropic::test-model',prompt:'Draw an object'})}));const body=await r.json();assert.equal(r.status,200);assert.equal(body.diagnostics.provider,'anthropic');assert.equal(body.diagnostics.generatedTokens,8);assert.equal(body.raw,'<svg viewBox="0 0 640 480"></svg>');
 }
 assert.equal(calls,2); // Each endpoint returns raw output; existing client validators decide validity.
 }finally{globalThis.fetch=original;}
}));

test('experiment request validation stays clear and never contacts an inference service',()=>configured(async()=>{
 const route=await import(await mod('app/api/ai/procedural/route.ts'));
 for(const body of ['{bad',JSON.stringify({model:'anthropic::test-model',prompt:''})]){
  const response=await route.POST(new Request('http://localhost:3000/api/ai/procedural',{method:'POST',body}));
  assert.equal(response.status,400);assert.equal((await response.json()).code,'input');
 }
}));

// --- OpenRouter: free-only cloud adapter ---
const openrouterSingle={OPENROUTER_API_KEY:'fake-openrouter-secret',OPENROUTER_MODELS:'test-model:free'};
test('openrouter lists and accepts only ":free" models, never paid IDs or "openrouter/" aliases',()=>configured(async()=>{
 const list=configuredCloudModels().filter(m=>m.provider==='openrouter');
 assert.deepEqual(list.map(m=>m.name),['openrouter::meta-llama/llama-3.1-8b-instruct:free']);
 assert.equal(list[0].capabilities.structuredOutput,'json-object + schema instructions');
 assert.equal(list[0].capabilities.streaming,false);
 const adapter=createProvider('openrouter',new AbortController().signal,async()=>{throw Error('must not contact the provider for a rejected model');});
 await assert.rejects(adapter.validate('openai/gpt-4o'),e=>e.code==='model');
 await assert.rejects(adapter.validate('meta-llama/llama-3.1-8b-instruct'),e=>e.code==='model');
 await assert.rejects(adapter.validate('openrouter/auto:free'),e=>e.code==='model');
 await adapter.validate('meta-llama/llama-3.1-8b-instruct:free');
},{OPENROUTER_API_KEY:'fake-openrouter-secret',OPENROUTER_MODELS:'meta-llama/llama-3.1-8b-instruct:free,openrouter/auto:free,openai/gpt-4o,meta-llama/llama-3.1-8b-instruct'}));
test('openrouter without a configured key never contacts the provider',()=>configured(async()=>{
 let calls=0;const a=createProvider('openrouter',new AbortController().signal,async()=>{calls++;throw Error('unexpected');});
 delete process.env.OPENROUTER_API_KEY;
 await assert.rejects(collect(a.generate({...input,model:'test-model:free'})),e=>e.code==='configuration');
 assert.equal(calls,0);
},{OPENROUTER_MODELS:'test-model:free'}));
test('openrouter sends one explicit model, no fallback array, required-parameters routing, schema instructions, and reports a mismatched served model',()=>configured(async()=>{
 let calls=0;
 const adapter=createProvider('openrouter',new AbortController().signal,async(url,init)=>{
  calls++;const body=JSON.parse(init.body);
  assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(init.redirect,'error');assert.ok(init.signal);
  assert.equal(init.headers.Authorization,'Bearer fake-openrouter-secret');
  assert.ok(!url.includes('secret'));assert.ok(!init.body.includes('secret'));
  assert.equal(body.model,'test-model:free');
  assert.equal(body.models,undefined);
  assert.deepEqual(body.provider,{require_parameters:true});
  assert.equal(body.response_format.type,'json_object');
  assert.match(body.messages[0].content,/Return JSON matching this schema/);
  return Response.json({choices:[{message:{content:'{"value":"done"}'},finish_reason:'stop'}],usage:{prompt_tokens:12,completion_tokens:8},model:'meta-llama/llama-3.1-8b-instruct:free'});
 });
 assert.equal(adapter.capabilities.streaming,false);
 await adapter.validate('test-model:free');
 const events=await collect(adapter.generate({...input,model:'test-model:free'}));
 assert.equal(calls,1);assert.equal(events[0].text,'{"value":"done"}');
 assert.equal(events[1].usage.inputTokens,12);assert.equal(events[1].usage.outputTokens,8);
 assert.equal(events[1].usage.structuredOutput,'json-object');
 assert.equal(events[1].usage.servedModel,'meta-llama/llama-3.1-8b-instruct:free');
 assert.notEqual(events[1].usage.servedModel,'test-model:free');
 assert.ok(!JSON.stringify(events).includes('secret'));
},openrouterSingle));
test('openrouter requireParameters:false opts a single caller out of strict routing; every other caller keeps the true default',()=>configured(async()=>{
 let body;
 const adapter=createProvider('openrouter',new AbortController().signal,async(_,init)=>{body=JSON.parse(init.body);return Response.json(result('openai'));});
 await collect(adapter.generate({...input,model:'test-model:free',requireParameters:false}));
 assert.deepEqual(body.provider,{require_parameters:false});
 let defaultBody;
 const defaultAdapter=createProvider('openrouter',new AbortController().signal,async(_,init)=>{defaultBody=JSON.parse(init.body);return Response.json(result('openai'));});
 await collect(defaultAdapter.generate({...input,model:'test-model:free'}));
 assert.deepEqual(defaultBody.provider,{require_parameters:true});
},openrouterSingle));
test('openrouter dev-only debugUpstream captures a safe, truncated summary of an HTTP error body; absent outside development and for every other provider',()=>configured(async()=>{
 const upstreamBody=()=>new Response(JSON.stringify({error:{message:'Provider returned error',code:503,metadata:{provider_name:'NVIDIA',raw:'x'.repeat(500),secret_field_ignored:'fake-openrouter-secret'}}}),{status:503});
 const a=createProvider('openrouter',new AbortController().signal,async()=>upstreamBody());
 const err=await collect(a.generate({...input,model:'test-model:free'})).catch(e=>e);
 assert.equal(err.debugUpstream.message,'Provider returned error');
 assert.equal(err.debugUpstream.code,503);
 assert.equal(err.debugUpstream.providerName,'NVIDIA');
 assert.equal(err.debugUpstream.raw.length,300); // truncated, not the full 500
 assert.ok(!JSON.stringify(err.debugUpstream).includes('secret')); // only the 4 named fields are ever read
 // Outside development, the exact same upstream body never populates debugUpstream.
 const b=createProvider('openrouter',new AbortController().signal,async()=>upstreamBody());
 const prodErr=await configured(async()=>collect(b.generate({...input,model:'test-model:free'})).catch(e=>e),{NODE_ENV:'production'});
 assert.equal(prodErr.debugUpstream,undefined);
 // Scoped to openrouter only — the same upstream-shaped body never populates it for openai.
 const c=createProvider('openai',new AbortController().signal,async()=>upstreamBody());
 const openaiErr=await collect(c.generate(input)).catch(e=>e);
 assert.equal(openaiErr.debugUpstream,undefined);
},openrouterSingle));
test('openrouter HTTP 401/402/429/500 failures are sanitized with no retry or credential/body disclosure',()=>configured(async()=>{
 for(const status of [401,402,429,500]){
  let calls=0;const a=createProvider('openrouter',new AbortController().signal,async()=>{calls++;return new Response('fake-openrouter-secret private upstream content',{status});});
  await assert.rejects(collect(a.generate({...input,model:'test-model:free'})),e=>e.message.includes(String(status))&&!e.message.includes('secret')&&!e.message.includes('private'));
  assert.equal(calls,1);
 }
},openrouterSingle));
test('openrouter errors embedded in an HTTP 200 body are rejected without exposing upstream text',()=>configured(async()=>{
 for(const [code,expectedCode] of [[402,'payment_required'],[401,'authentication'],[429,'rate_limit'],[500,'provider_request']]){
  const a=createProvider('openrouter',new AbortController().signal,async()=>Response.json({error:{code,message:'upstream secret diagnostic detail'}}));
  await assert.rejects(collect(a.generate({...input,model:'test-model:free'})),e=>e.code===expectedCode&&!e.message.includes('upstream secret diagnostic detail'));
 }
},openrouterSingle));
test('openrouter truncation, empty output, malformed JSON and refusals never masquerade as complete',()=>configured(async()=>{
 for(const response of [
  ()=>new Response('invalid JSON'),
  ()=>Response.json({choices:[{message:{refusal:'no'},finish_reason:'stop'}]}),
  ()=>Response.json({choices:[{message:{content:''},finish_reason:'stop'}]}),
  ()=>Response.json({choices:[{message:{content:'hi'},finish_reason:'tool_calls'}]}),
 ]){
  const a=createProvider('openrouter',new AbortController().signal,async()=>response());
  await assert.rejects(collect(a.generate({...input,model:'test-model:free'})));
 }
 const a=createProvider('openrouter',new AbortController().signal,async()=>Response.json({choices:[{message:{content:'partial'},finish_reason:'length'}],usage:{prompt_tokens:1,completion_tokens:1}}));
 const events=await collect(a.generate({...input,model:'test-model:free'}));
 assert.equal(events.at(-1).truncated,true);
},openrouterSingle));
test('openrouter cancellation and deadlines interrupt the request without retries',()=>configured(async()=>{
 for(const timeout of [false,true]){
  const c=new AbortController();let calls=0;
  const a=createProvider('openrouter',timeout?AbortSignal.timeout(15):c.signal,async(_,init)=>{
   calls++;return new Promise((_,reject)=>{if(init.signal.aborted)reject(init.signal.reason);else init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});});
  });
  const promise=collect(a.generate({...input,model:'test-model:free'}));if(!timeout)c.abort();
  await assert.rejects(promise,e=>e.code==='stopped');assert.equal(calls,1);
 }
},openrouterSingle));
test('Director cloud result via openrouter uses existing parse and native execution pipeline',()=>configured(async()=>{
 const route=await import(await mod('app/api/ai/director/route.ts'));
 const {parseEditorResponse}=await import(await mod('src/utils/ai/editorProtocol.ts'));
 const {applyPlan}=await import(await mod('src/utils/ai/editorPlan.ts'));
 const original=globalThis.fetch;let calls=0;
 const plan={version:1,summary:'Title',operations:[{action:'add',layer:'text',values:{text:'Example',textColor:'#ff00ff'}}]};
 try{
  globalThis.fetch=async()=>{calls++;return Response.json({choices:[{message:{content:JSON.stringify(plan)},finish_reason:'stop'}],usage:{prompt_tokens:12,completion_tokens:8},model:'test-model:free'});};
  const scene={prompt:'Add pink text Example',canvas:{width:640,height:480},totalTime:5,scene:{},selectedIds:[]};
  const response=await route.POST(new Request('http://localhost:3000/api/ai/director',{method:'POST',body:JSON.stringify({input:scene,model:'openrouter::test-model:free'})}));
  const events=(await response.text()).trim().split('\n').map(JSON.parse);const final=events.find(e=>e.type==='result');assert.ok(final);assert.equal(calls,1);
  const parsed=parseEditorResponse(final.text,scene.canvas);const doc={clips:[],texts:[],images:[],blurs:[],shapes:[],brushes:[],audio:[],effects:[],layerOrder:[],totalTime:5};
  const next=applyPlan(doc,parsed,scene.canvas);assert.equal(next.texts[0].text,'Example');assert.equal(next.texts[0].textColor,'#ff00ff');assert.equal(doc.texts.length,0);
 }finally{globalThis.fetch=original;}
},openrouterSingle));

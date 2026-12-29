import 'server-only';
import { Ollama } from "ollama";

export type ProviderId = 'ollama' | 'openai' | 'anthropic' | 'gemini' | 'openrouter';
export type ModelInfo = { name: string; size?: number; provider?: ProviderId; capabilities?: { streaming: boolean; structuredOutput: string } };
// content stays string for every existing caller (Director included). The array form is
// additive, for a caller that needs to send an image (e.g. the graphics-agent refine route) —
// the openai/openrouter branches below pass an array through in the OpenAI-compatible
// image_url shape and gemini converts it to inlineData; anthropic has no such caller.
export type MessageContent = string | Array<{type:'text';text:string} | {type:'image_url';image_url:{url:string}}>;
// requireParameters controls OpenRouter's provider.require_parameters, defaulting to true
// (unchanged behavior for the Director and every other existing caller) so only a caller
// that explicitly passes false — the graphics-agent refine route, diagnosed to have no
// eligible upstream provider for vision+json_object+reasoning-toggle together under the
// strict default — opts into looser routing. Never affects the free-only model allowlist.
export type GenerationInput = { model: string; messages: {role:string;content:MessageContent}[]; schema?: object; maxTokens: number; contextSize?: number; reasoning?: {enabled?:boolean;max_tokens?:number;effort?:'low'|'medium'|'high'}; requireParameters?: boolean; /** OpenRouter and Gemini only, off by default: read the reply as it is written, so a timeout can say how far it got. */ stream?: boolean; /** With `stream`: called as the reply arrives. `thought`: characters of reasoning in this piece, never the reasoning itself. */ onProgress?: (piece: { thought: number; text: string }) => void };
export type Usage = { inputTokens?: number; outputTokens?: number; loadMs?: number; promptMs?: number; generationMs?: number; wallMs: number; doneReason: string; tokensPerSecond?: number; structuredOutput?: string; requestChars?: number; servedModel?: string; reasoningChars?: number; thoughtTokens?: number };
export type GenerationEvent = { type:'delta'; text:string } | { type:'finish'; usage:Usage; truncated:boolean };
const CLOUD = {
  openai: { key:'OPENAI_API_KEY', models:'OPENAI_MODELS', streaming:false, structuredOutput:'json-object + schema instructions' },
  anthropic: { key:'ANTHROPIC_API_KEY', models:'ANTHROPIC_MODELS', streaming:false, structuredOutput:'json-schema when portable; schema instructions otherwise' },
  gemini: { key:'GEMINI_API_KEY', models:'GEMINI_MODELS', streaming:false, structuredOutput:'json-schema when portable; schema instructions otherwise' },
  openrouter: { key:'OPENROUTER_API_KEY', models:'OPENROUTER_MODELS', streaming:false, structuredOutput:'json-object + schema instructions' },
} as const;
// Dev-only (NODE_ENV==='development'), OpenRouter-only diagnostic: a SAFE subset of the
// upstream error body, never keys/headers/request body/image data. A caller still has to
// explicitly read and return this field itself (see graphics-agent/refine/route.ts) — every
// existing caller, the Director included, never reads it, so their own responses are
// unchanged whether or not an error happens to carry one.
// `reason` is the one short line worth showing a person: the upstream provider's own
// message when OpenRouter wraps one, otherwise OpenRouter's.
export type DebugUpstream = { message?:string; code?:number|string; providerName?:string; raw?:string; reason?:string };
/** Removes the key, credentials, data URLs and anything echoed back from the request. */
function redact(text:string,key:string,requestText:string):string {
  let out=text.split(key).join('[redacted]').replace(/\bBearer\s+\S+|\bsk-[\w-]+/gi,'[redacted]').replace(/data:[^\s"'\\]+/g,'[data]');
  const N=32;
  for(let i=0;i+N<=out.length;i++){
    if(!requestText.includes(out.slice(i,i+N)))continue;
    let end=i+N;while(end<out.length&&requestText.includes(out.slice(i,end+1)))end++;
    out=out.slice(0,i)+'[request content]'+out.slice(end);i+='[request content]'.length-1;
  }
  return out;
}
function upstreamSummary(error:unknown,key:string,input:GenerationInput):DebugUpstream|undefined {
  if(!error||typeof error!=='object')return undefined;
  const e=error as {message?:unknown;code?:unknown;metadata?:{provider_name?:unknown;raw?:unknown};details?:unknown};
  // Provider JSON escapes the text it echoes, so compare against both forms.
  const plain=input.messages.map(m=>typeof m.content==='string'?m.content:m.content.map(c=>c.type==='text'?c.text:c.image_url.url).join('\n')).join('\n');
  const requestText=plain+'\n'+JSON.stringify(plain);
  const clean=(v:unknown)=>typeof v==='string'&&v?redact(v.slice(0,4000),key,requestText).slice(0,300):undefined;
  let nested:unknown;
  try{const r=typeof e.metadata?.raw==='string'?JSON.parse(e.metadata.raw):undefined;nested=typeof r?.error==='string'?r.error:r?.error?.message??r?.message??r?.detail;}catch{ /* raw is plain text */ }
  // Gemini names the exceeded limit in its details; its message is a long general text.
  const quotas=Array.isArray(e.details)?e.details.flatMap((d:{violations?:{quotaId?:unknown}[]})=>d?.violations??[]).map((v:{quotaId?:unknown})=>String(v?.quotaId??'')).filter(Boolean):[];
  if(quotas.length)nested=`${quotas.some((q:string)=>/PerDay/i.test(q))?'Daily free limit reached':'Per-minute limit reached'} (${quotas.join(', ')})`;
  const message=clean(e.message),raw=clean(e.metadata?.raw);
  return {message,code:typeof e.code==='number'||typeof e.code==='string'?e.code:undefined,providerName:clean(e.metadata?.provider_name),raw,reason:(clean(nested)??raw??message)?.slice(0,200)};
}
function geminiParts(content:MessageContent){
  if(typeof content==='string')return [{text:content}];
  return content.map(part=>{
    if(part.type==='text')return {text:part.text};
    const image=/^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(part.image_url.url);
    if(!image)throw new ProviderError('input','Images must be base64 data URLs.',400);
    return {inlineData:{mimeType:image[1],data:image[2]}};
  });
}
/** Collects an OpenAI-style or Gemini event stream into the shape of a normal reply. Reasoning is only counted. */
async function readEventStream(body:ReadableStream<Uint8Array>,signal:AbortSignal,onProgress?:GenerationInput['onProgress']){
  const reader=body.getReader(),decoder=new TextDecoder(),started=performance.now();
  let rest='',content='',thought=0,firstMs:number|undefined,finish_reason:string|undefined,refusal:unknown,usage:unknown,gemini=false,model:unknown,error:unknown;
  try{
    while(true){
      const chunk=await reader.read();rest+=decoder.decode(chunk.value,{stream:!chunk.done});
      const lines=rest.split('\n');rest=chunk.done?'':lines.pop()!;
      if(rest.length>1_000_000)throw new ProviderError('size','Provider response exceeded its size limit.');
      for(const line of lines){
        if(!line.startsWith('data:')||line.includes('[DONE]'))continue;
        let event;try{event=JSON.parse(line.slice(5));}catch{throw new ProviderError('invalid_response','Provider returned malformed response data.');}
        const hadText=content.length,hadThought=thought;
        const candidate=event.candidates?.[0];
        if(candidate||event.usageMetadata){
          gemini=true;usage=event.usageMetadata??usage;finish_reason=candidate?.finishReason??finish_reason;
          for(const part of candidate?.content?.parts??[])if(typeof part.text==='string'){if(part.thought)thought+=part.text.length;else content+=part.text;}
        }
        const choice=event.choices?.[0],delta=choice?.delta;
        error??=event.error;usage=event.usage??usage;model=event.model??model;finish_reason=choice?.finish_reason??finish_reason;refusal??=delta?.refusal;
        content+=typeof delta?.content==='string'?delta.content:'';thought+=typeof delta?.reasoning==='string'?delta.reasoning.length:0;
        if(content||thought)firstMs??=performance.now()-started;
        if(content.length>100000)throw new ProviderError('size','Generated response exceeded its size limit.');
        if(content.length>hadText||thought>hadThought)onProgress?.({thought:thought-hadThought,text:content.slice(hadText)});
      }
      if(chunk.done)break;
    }
  }catch(e){
    if(!signal.aborted)throw e;
    throw new ProviderError('stopped',firstMs===undefined?'Timed out before the model wrote anything.':`Timed out after ${thought} characters of reasoning and ${content.length} characters of answer (first text after ${Math.round(firstMs/1000)} s).`,408);
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  if(gemini)return {candidates:[{finishReason:finish_reason,content:{parts:[{text:content}]}}],usageMetadata:usage,error,reasoningChars:thought};
  return {choices:[{message:{content,refusal},finish_reason}],usage,model,error,reasoningChars:thought};
}
export class ProviderError extends Error {
  constructor(public code:string, message:string, public status=502, public debugUpstream?:DebugUpstream) { super(message); this.name='ProviderError'; }
}
export function publicError(error:unknown):ProviderError {
  if(error instanceof ProviderError)return error;
  if(error instanceof Error && ['AbortError','TimeoutError'].includes(error.name))return new ProviderError('stopped','AI request cancelled or timed out.',408);
  return new ProviderError('unavailable','The AI provider could not finish. Check its connection and server configuration.',503);
}
export function selection(model: string, provider?: unknown):{provider:ProviderId;model:string} {
  const match=/^(ollama|openai|anthropic|gemini|openrouter)::(.+)$/.exec(model);
  const id=provider??match?.[1]??'ollama';
  if(!['ollama','openai','anthropic','gemini','openrouter'].includes(String(id)) || (match&&provider&&provider!==match[1]))throw new ProviderError('selection','Invalid AI provider selection.',400);
  const name=match?.[2]??model;
  if(!name||name.length>200||/[\r\n]/.test(name))throw new ProviderError('selection','Choose a valid model.',400);
  return {provider:id as ProviderId,model:name};
}
// OpenRouter proxies paid providers under the same catalog; only ":free" models,
// never the "openrouter/" auto-router aliases, may be listed or requested.
const freeOpenRouterModel=(id:string)=>id.endsWith(':free')&&!id.startsWith('openrouter/');
function cloudModels(provider:Exclude<ProviderId,'ollama'>):string[] {
  const ids=(process.env[CLOUD[provider].models]??'').split(',').map(s=>s.trim()).filter(s=>s&&s.length<=200);
  return provider==='openrouter'?ids.filter(freeOpenRouterModel):ids;
}
export function configuredCloudModels():ModelInfo[] {
  return (Object.keys(CLOUD) as Exclude<ProviderId,'ollama'>[]).flatMap(provider=>process.env[CLOUD[provider].key]?.trim()?cloudModels(provider).map(model=>({name:`${provider}::${model}`,provider,capabilities:{streaming:CLOUD[provider].streaming,structuredOutput:CLOUD[provider].structuredOutput}})):[]);
}
// Use a deliberately small common schema subset; preserve complex app schemas in
// instructions instead of silently stripping constraints or making a second call.
function portableSchema(schema:object):boolean {
  if((schema as {type?:string}).type!=='object'||JSON.stringify(schema).length>10000)return false;
  let optional=0;
  function check(value:unknown):boolean {
    if(!value||typeof value!=='object'||Array.isArray(value))return false;
    const node=value as Record<string,unknown>;
    if(Object.keys(node).some(k=>!['type','properties','required','items','enum','additionalProperties','description'].includes(k)))return false;
    if(node.type==='object'){
      const props=(node.properties??{}) as Record<string,unknown>,required=(node.required??[]) as string[];
      optional+=Object.keys(props).filter(k=>!required.includes(k)).length;
      if(node.additionalProperties!==false||!Object.values(props).every(check))return false;
    }
    if(node.type==='array'&&!check(node.items))return false;
    return optional<=24;
  }
  return check(schema);
}
const localModel=(m:{name:string;remote_host?:unknown;remote_model?:unknown})=>!m.remote_host&&!m.remote_model&&!/(?:-cloud|:cloud)$/.test(m.name);
export interface AIProvider {
  readonly capabilities: {streaming:boolean;structuredOutput:string};
  list():Promise<ModelInfo[]>;
  validate(model:string):Promise<void>;
  generate(input:GenerationInput):AsyncGenerator<GenerationEvent>;
  abort():void;
}
/** Each session owns its cancellation signal. No credentials or transports enter client modules. */
export function createProvider(id:ProviderId, signal:AbortSignal, transport:typeof fetch=fetch):AIProvider {
  const localAbort=new AbortController();
  const combined=AbortSignal.any([signal,localAbort.signal]);
  const boundedFetch:typeof fetch=(input,init)=>transport(input,{...init,signal:combined});
  if(id==='ollama'){
    const client=new Ollama({host:'http://127.0.0.1:11434',fetch:boundedFetch});
    return {
      capabilities:{streaming:true,structuredOutput:'json-schema'},
      abort(){localAbort.abort();client.abort();},
      async list(){const {models}=await client.list();const rows=await Promise.all(models.filter(localModel).map(async m=>(await client.show({model:m.name})).capabilities.includes('completion')?{name:m.name,size:m.size}:null));return rows.filter((m):m is {name:string;size:number}=>m!==null);},
      async validate(model){const {models}=await client.list();if(!models.some(m=>m.name===model&&localModel(m)))throw new ProviderError('model','That local model is no longer installed. Refresh models and choose an installed model.',409);if(!(await client.show({model})).capabilities.includes('completion'))throw new ProviderError('model','Choose a text-generation model.',409);},
      async *generate(input){
        const start=performance.now();let complete=false;
        // Ollama has no multimodal-array-content caller and no such support; coercing to
        // string keeps this branch's existing behavior exactly, for every existing caller.
        const messages=input.messages.map(m=>({role:m.role,content:typeof m.content==='string'?m.content:JSON.stringify(m.content)}));
        const stream=await client.chat({model:input.model,messages,format:input.schema,stream:true,keep_alive:'10m',options:{temperature:0,num_ctx:input.contextSize??8192,num_predict:input.maxTokens}});
        for await(const chunk of stream){
          if(chunk.message.content)yield {type:'delta',text:chunk.message.content};
          if(chunk.done){complete=true;yield {type:'finish',truncated:chunk.done_reason==='length',usage:{wallMs:performance.now()-start,loadMs:(chunk.load_duration??0)/1e6,promptMs:(chunk.prompt_eval_duration??0)/1e6,generationMs:(chunk.eval_duration??0)/1e6,inputTokens:chunk.prompt_eval_count,outputTokens:chunk.eval_count,tokensPerSecond:chunk.eval_duration?chunk.eval_count/(chunk.eval_duration/1e9):undefined,doneReason:chunk.done_reason}};}
        }
        if(!complete)throw new ProviderError('incomplete','The model stream ended before completing its response.');
      },
    };
  }
  const cloudId=id;
  const config=CLOUD[cloudId];
  function validate(model:string){
    if(!process.env[config.key]?.trim())throw new ProviderError('configuration',`${id} is not configured on this server.`,503);
    if(!cloudModels(cloudId).includes(model))throw new ProviderError('model',`Choose an allowed ${id} model from the server's model list.`,409);
  }
  return {
    capabilities:{streaming:config.streaming,structuredOutput:config.structuredOutput},
    abort(){localAbort.abort();},
    async list(){return configuredCloudModels().filter(m=>m.provider===id);},
    async validate(model){validate(model);},
    async *generate(input){
      validate(input.model);combined.throwIfAborted();const started=performance.now();
      const key=process.env[config.key]!;
      const nativeSchema=input.schema && portableSchema(input.schema);
      const schemaInstructions=input.schema&&!nativeSchema?`\nReturn JSON matching this schema: ${JSON.stringify(input.schema)}`:'';
      const system=input.messages.filter(m=>m.role==='system').map(m=>m.content).join('\n');
      const messages=input.messages.filter(m=>m.role!=='system');
      let url:string,headers:Record<string,string>={'Content-Type':'application/json'},body:object;
      if(id==='openai'){
        url='https://api.openai.com/v1/chat/completions';headers.Authorization=`Bearer ${key}`;
        // Existing union/optional schemas are not OpenAI strict-schema compatible.
        // JSON mode plus explicit schema instructions preserves native payloads unchanged.
        body={model:input.model,messages:input.schema?[{role:'system',content:`${system}\nReturn JSON matching this schema: ${JSON.stringify(input.schema)}`},...messages]:input.messages,max_completion_tokens:input.maxTokens,stream:false,...(input.schema?{response_format:{type:'json_object'}}:{})};
      }else if(id==='anthropic'){
        url='https://api.anthropic.com/v1/messages';headers['x-api-key']=key;headers['anthropic-version']='2023-06-01';
        body={model:input.model,system:system+schemaInstructions,messages,max_tokens:input.maxTokens,stream:false,...(nativeSchema?{output_config:{format:{type:'json_schema',schema:input.schema}}}:{})};
      }else if(id==='gemini'){
        url=`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:${input.stream?'streamGenerateContent?alt=sse':'generateContent'}`;headers['x-goog-api-key']=key;
        body={systemInstruction:{parts:[{text:system+schemaInstructions}]},contents:messages.map(m=>({role:m.role==='assistant'?'model':'user',parts:geminiParts(m.content)})),generationConfig:{maxOutputTokens:input.maxTokens,...(input.reasoning?.effort?{thinkingConfig:{thinkingLevel:input.reasoning.effort,...(input.stream?{includeThoughts:true}:{})}}:{}),...(input.schema?{responseMimeType:'application/json',...(nativeSchema?{responseJsonSchema:input.schema}:{})}:{})}};
      }else{
        // Same JSON mode + schema instructions as the OpenAI adapter. A single explicit
        // "model" (never OpenRouter's multi-model "models" fallback array) plus
        // provider.require_parameters (default true) keeps routing to providers that honor
        // every requested parameter — a caller may opt out with requireParameters:false
        // (see GenerationInput) when that strictness leaves no eligible upstream provider.
        url='https://openrouter.ai/api/v1/chat/completions';headers.Authorization=`Bearer ${key}`;
        // reasoning is opt-in and omitted by default, so every existing caller's request
        // body (Director included) is byte-for-byte unchanged; only a caller that
        // explicitly passes it (e.g. the graphics-agent route) gets this field sent.
        body={model:input.model,messages:input.schema?[{role:'system',content:`${system}\nReturn JSON matching this schema: ${JSON.stringify(input.schema)}`},...messages]:input.messages,max_tokens:input.maxTokens,stream:input.stream??false,provider:{require_parameters:input.requireParameters??true},...(input.schema?{response_format:{type:'json_object'}}:{}),...(input.reasoning?{reasoning:input.reasoning}:{})};
      }
      let response:Response;
      try{response=await boundedFetch(url,{method:'POST',headers,body:JSON.stringify(body),redirect:'error'});}catch(e){throw publicError(e);}
      if(!response.ok){
        const status=response.status;
        // Dev-only (NODE_ENV==='development'), OpenRouter-only: best-effort, bounded read of
        // the upstream error body to populate DebugUpstream. Never attempted for any other
        // provider or outside development — those keep the exact prior behavior (cancel
        // without reading). Never includes keys, headers, the request body or image data;
        // only these four specific upstream response fields, each already a plain string/
        // number and each capped at 300 chars.
        let debugUpstream:DebugUpstream|undefined;
        if((id==='openrouter'||id==='gemini')&&process.env.NODE_ENV==='development'){
          try{
            const text=await response.text();
            if(text.length<=100_000){
              debugUpstream=upstreamSummary(JSON.parse(text)?.error,key,input);
            }
          }catch{ /* best-effort only; a capture failure must never break normal error handling */ }
        }else{
          await response.body?.cancel();
        }
        throw new ProviderError(status===429?'rate_limit':status===402?'payment_required':status===401||status===403?'authentication':'provider_request',`${id} request failed (HTTP ${status}). ${status===429?'Rate or quota limit reached.':status===402?'Payment required; check account credits.':status===401||status===403?'Check server credentials and model access.':'Check model and structured-output compatibility.'}`,status===429?429:status===402?402:502,debugUpstream);
      }
      // Bound response memory; never return upstream errors, headers or credentials.
      if(!response.body)throw new ProviderError('incomplete','Provider returned no response body.');
      let data;
      if((id==='openrouter'||id==='gemini')&&input.stream&&response.headers.get('content-type')?.includes('text/event-stream'))data=await readEventStream(response.body,combined,input.onProgress);
      else{
      const reader=response.body.getReader(),decoder=new TextDecoder();let raw='';
      try{while(true){const chunk=await reader.read();raw+=decoder.decode(chunk.value,{stream:!chunk.done});if(raw.length>1_000_000)throw new ProviderError('size','Provider response exceeded its size limit.');if(chunk.done)break;}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
      try{data=JSON.parse(raw);}catch{throw new ProviderError('invalid_response','Provider returned malformed response data.');}
      }
      let text='',reason='',usage:Omit<Usage,'wallMs'|'doneReason'>={};
      if(id==='openai'){
        const choice=data.choices?.[0];reason=choice?.finish_reason;
        if(choice?.message?.refusal||reason==='content_filter')throw new ProviderError('refused','The provider declined this request.');
        text=choice?.message?.content;usage={inputTokens:data.usage?.prompt_tokens,outputTokens:data.usage?.completion_tokens};
      }else if(id==='anthropic'){
        reason=data.stop_reason;text=data.content?.filter((p:{type:string})=>p.type==='text').map((p:{text:string})=>p.text).join('');
        usage={inputTokens:data.usage?.input_tokens,outputTokens:data.usage?.output_tokens};
      }else if(id==='gemini'){
        // A stream that has started can still end with an error (busy, quota) instead of a finish reason.
        if(data.error&&!data.candidates?.[0]?.finishReason){
          const status=Number(data.error.code)||502;
          throw new ProviderError(status===429?'rate_limit':'provider_request',`gemini request failed (HTTP ${status}).`,status===429?429:502,process.env.NODE_ENV==='development'?upstreamSummary(data.error,key,input):undefined);
        }
        const candidate=data.candidates?.[0];reason=candidate?.finishReason;
        text=candidate?.content?.parts?.filter((p:{thought?:boolean})=>!p.thought).map((p:{text?:string})=>p.text??'').join('');
        usage={inputTokens:data.usageMetadata?.promptTokenCount,outputTokens:data.usageMetadata?.candidatesTokenCount,...(typeof data.usageMetadata?.thoughtsTokenCount==='number'?{thoughtTokens:data.usageMetadata.thoughtsTokenCount}:{}),...(data.reasoningChars===undefined?{}:{reasoningChars:data.reasoningChars})};
      }else{
        // OpenRouter proxies many backends: a request-level failure can still arrive as
        // HTTP 200 with an "error" body instead of a non-2xx status. Caught before any
        // choice is trusted, using the same safe, upstream-text-free status mapping.
        if(data.error){
          const status=typeof data.error.code==='number'?data.error.code:502;
          throw new ProviderError(status===429?'rate_limit':status===402?'payment_required':status===401||status===403?'authentication':'provider_request',`openrouter reported an error (code ${status}). ${status===429?'Rate or quota limit reached.':status===402?'Payment required; check account credits.':status===401||status===403?'Check server credentials and model access.':'Check model and structured-output compatibility.'}`,status===429?429:status===402?402:502,process.env.NODE_ENV==='development'?upstreamSummary(data.error,key,input):undefined);
        }
        const choice=data.choices?.[0];reason=choice?.finish_reason;
        if(choice?.message?.refusal||reason==='content_filter')throw new ProviderError('refused','The provider declined this request.');
        text=choice?.message?.content;
        // OpenRouter can route to a different model than requested; surface it so a mismatch is detectable.
        usage={inputTokens:data.usage?.prompt_tokens,outputTokens:data.usage?.completion_tokens,servedModel:typeof data.model==='string'?data.model:undefined,...(data.reasoningChars===undefined?{}:{reasoningChars:data.reasoningChars})};
      }
      const truncated=['length','max_tokens','MAX_TOKENS'].includes(reason);
      if(!truncated&&!['stop','end_turn','STOP'].includes(reason))throw new ProviderError('incomplete','Provider stopped without a complete text response.');
      if(typeof text!=='string'||(!text.trim()&&!truncated))throw new ProviderError('empty','Provider returned no usable text.');
      if(text.length>100000)throw new ProviderError('size','Generated response exceeded its size limit.');
      if(text)yield {type:'delta',text};
      yield {type:'finish',truncated,usage:{...usage,wallMs:performance.now()-started,doneReason:truncated?'length':reason,structuredOutput:!input.schema?'text':id==='openai'||id==='openrouter'?'json-object':nativeSchema?'json-schema':id==='gemini'?'json + schema instructions':'schema instructions',requestChars:JSON.stringify(body).length}};
    },
  };
}

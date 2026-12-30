'use client';
import { useEffect, useRef, useState } from 'react';
import { validateSvg, SvgValidationError } from '../../../src/utils/ai/svgExperiment/validate';
import { compileProcedural, parseProcedural } from '../../../src/utils/ai/procedural/compiler';

export default function ProceduralExperiment() {
  const [models,setModels]=useState<string[]>([]),[model,setModel]=useState(''),[prompt,setPrompt]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[svg,setSvg]=useState(''),[raw,setRaw]=useState('');
  const [normalized,setNormalized]=useState('');
  const [diagnostics,setDiagnostics]=useState<object>({}),[seconds,setSeconds]=useState(0);
  const request=useRef<AbortController|null>(null),frame=useRef<HTMLIFrameElement>(null);
  async function refresh() {
    try { const r=await fetch('/api/ai/director'); if(!r.ok)throw Error(await r.text());
      const data=await r.json();const names=data.models.map((m:{name:string})=>m.name);setModels(names);
      setModel(old=>names.includes(old)?old:names.find((n:string)=>n==='qwen2.5-coder:3b')??names[0]??'');
    }catch(e){setError((e as Error).message);}
  }
  useEffect(()=>{void refresh();return ()=>request.current?.abort();},[]);
  useEffect(()=>{if(!busy)return;const start=Date.now();setSeconds(0);const timer=setInterval(()=>setSeconds(Math.floor((Date.now()-start)/1000)),1000);return()=>clearInterval(timer);},[busy]);
  function playback(action:'play'|'pause'|'restart') {
    const root=frame.current?.contentDocument?.querySelector('svg') as SVGSVGElement|null;
    if(!root)return;
    if(action==='pause')root.pauseAnimations();else{if(action==='restart')root.setCurrentTime(0);root.unpauseAnimations();}
  }
  async function generate() {
    if(request.current)return;
    const started=performance.now();
    const controller=new AbortController();request.current=controller;setBusy(true);setError('');setSvg('');setRaw('');setNormalized('');setDiagnostics({status:'Generating; nothing rendered yet.'});
    const timer=setTimeout(()=>controller.abort(),180000);
    try {
      const response=await fetch('/api/ai/procedural',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,model}),signal:controller.signal});
      const data=await response.json();if(!response.ok)throw Error(data.error??'Generation failed.');
      setRaw(data.raw);setDiagnostics({...data.diagnostics,validation:'pending'});
      const start=performance.now();
      try {
        if(data.truncated)throw Error('Model hit the output limit. Incomplete scene was not compiled.');
        const compiled=compileProcedural(parseProcedural(data.raw));setNormalized(compiled.svg);
        const result=validateSvg(compiled.svg);setSvg(result.svg);
        setNormalized(result.svg);
        setDiagnostics({...data.diagnostics,validation:'passed',geometry:'passed (sampled bounds)',clientTotalMs:performance.now()-started,...result.diagnostics,validationMs:performance.now()-start,nodes:result.nodes,animations:result.animations,parts:compiled.parts,sampledFrames:compiled.sampledFrames,boundsMethod:compiled.boundsMethod,resolved:compiled.resolved});
      }catch(e){if(e instanceof SvgValidationError)setNormalized(e.normalized);setDiagnostics({...data.diagnostics,validation:'rejected',...(e instanceof SvgValidationError?e.diagnostics:{xml:'not checked',safety:'not checked',animation:'not checked',visualQuality:'not assessed'}),validationMs:performance.now()-start,reason:(e as Error).message});throw e;}
    }catch(e){const message=controller.signal.aborted?'Generation cancelled or reached the 3-minute limit.':(e as Error).message;setError(message);setDiagnostics(previous=>({...previous,status:'failed',error:message,clientTotalMs:performance.now()-started}));}
    finally{clearTimeout(timer);request.current=null;setBusy(false);}
  }
  const button='rounded bg-signal text-signal-ink px-3 py-2 disabled:opacity-40';
  return <main className="mx-auto max-w-5xl p-6 text-ink-primary space-y-4">
    <h1 className="text-2xl">Procedural graphics experiment</h1>
    <p>The assistant describes parts; TypeScript computes layout, geometry and motion. Independent of the editor timeline and export. Coder 3B is the preferred model.</p>
    <textarea aria-label="Drawing prompt" className="w-full rounded bg-studio-raised p-3" rows={3} maxLength={3000} value={prompt} onChange={e=>setPrompt(e.target.value)} disabled={busy}/>
    <div className="flex gap-3 flex-wrap">
      <select aria-label="Model" className="bg-studio-raised" value={model} onChange={e=>setModel(e.target.value)} disabled={busy}>{models.map(name=><option key={name}>{name}</option>)}</select>
      <button className={button} onClick={refresh} disabled={busy}>Refresh models</button>
      <button className={button} onClick={generate} disabled={busy||!model||!prompt.trim()}>Generate</button>
      {busy&&<button className={button} onClick={()=>request.current?.abort()}>Cancel · {seconds}s</button>}
    </div>
    {error&&<p role="alert" className="text-danger">{error}</p>}
    {svg&&<><div className="flex gap-3">{(['play','pause','restart'] as const).map(action=><button className={button} key={action} onClick={()=>playback(action)}>{action}</button>)}</div>
      <iframe ref={frame} title="Validated SVG preview" sandbox="allow-same-origin" className="w-full h-[480px] bg-white" srcDoc={`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}</style></head><body>${svg}</body></html>`}/></>}
    <p className="text-sm">Ollama is local and free. Cloud models appear only when configured on the server; they send the prompt to that provider and may incur charges.</p>
    <h2>Generation diagnostics</h2><pre className="text-xs whitespace-pre-wrap">{JSON.stringify(diagnostics,null,2)}</pre>
    <p className="text-sm">Validation checks syntax and supported features, not drawing quality. Inspect the drawing and which part moves.</p>
    <details><summary>Compiled SVG (text only; may be rejected)</summary><pre className="text-xs whitespace-pre-wrap">{normalized}</pre></details>
    <details><summary>Raw scene description (text only)</summary><pre className="text-xs whitespace-pre-wrap">{raw}</pre></details>
  </main>;
}

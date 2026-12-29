import http from 'node:http'; import { readFileSync, appendFileSync, writeFileSync, mkdirSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
// Counts live calls in WORK_DIR/calls.log and stops at the caps (writer, reviewer, OpenRouter).
import { tmpdir } from 'node:os';
export const BASE=process.env.BASE_URL||'http://localhost:3000', G=process.env.WORK_DIR||tmpdir()+'/clipflow-graphics', OUT=new URL('..',import.meta.url).pathname.replace(/\/$/,'');
mkdirSync(G,{recursive:true});appendFileSync(G+'/calls.log','');
const CAP={W:40,R:80,O:5};
export const used=()=>{const l=readFileSync(G+'/calls.log','utf8').split('\n');return Object.fromEntries(['W','R','O'].map(k=>[k,l.filter(x=>x.startsWith(k+' ')).length]));};
export const counts=()=>{const u=used();return `[writer ${u.W}/40 | reviewer ${u.R}/80 | OpenRouter ${u.O}/5]`;};
// OpenRouter calls count in their own column.
export const kind=(path,model)=>model.startsWith('openrouter')?'O':path==='/review'?'R':'W';
export const full=(k)=>used()[k]>=CAP[k];
export const log=(k,what)=>appendFileSync(G+'/calls.log',`${k} ${what}\n`);
export const post=(path,body)=>new Promise((res,rej)=>{const r=http.request(BASE+'/api/ai/graphics-agent'+path,{method:'POST',headers:{'Content-Type':'application/json'}},m=>{let t='';m.on('data',d=>t+=d);m.on('end',()=>{let d;try{d=JSON.parse(t)}catch{d={error:t.slice(0,300)}}res({status:m.statusCode,data:d});});});r.on('error',rej);r.end(JSON.stringify(body));});
export async function live(path,body){const model=body.reviewer??body.model,k=kind(path,model);
  if(full(k))return {status:429,data:{error:`Daily limit of this task reached (${k})`,code:'rate_limit',apiCalls:0}};
  log(k,`${path||'/write'} ${body.mode??''} ${model}`);const t=Date.now(),r=await post(path,body);
  if(r.data.apiCalls===0){const l=readFileSync(G+'/calls.log','utf8').trimEnd().split('\n');const i=l.lastIndexOf(`${k} ${path||'/write'} ${body.mode??''} ${model}`);l.splice(i,1);writeFileSync(G+'/calls.log',l.join('\n')+'\n');}
  console.log(counts(),path||'/write',body.mode??(body.take?'take '+body.take:'fix'),model.split('::')[1],r.status,Math.round((Date.now()-t)/1000)+'s',r.data.code&&r.status!==200?r.data.error:'',r.data.debugUpstream?.reason??'');return r;}
export function saveSet(dir,name,set){mkdirSync(dir,{recursive:true});const tmp=G+'/tmp-'+name.replace(/\W/g,'')+Date.now();mkdirSync(tmp);set.forEach((u,i)=>writeFileSync(`${tmp}/${i}.jpg`,Buffer.from(u.split(',')[1],'base64')));
  writeFileSync(`${dir}/${name}-full.jpg`,Buffer.from(set[8].split(',')[1],'base64'));
  execFileSync('ffmpeg',['-v','error','-y','-framerate','1','-start_number','0','-i',`${tmp}/%d.jpg`,'-frames:v','1','-vf','select=lt(n\\,8),scale=480:-1,tile=4x2:padding=4:color=white','-q:v','3',`${dir}/${name}-frames.jpg`]);}

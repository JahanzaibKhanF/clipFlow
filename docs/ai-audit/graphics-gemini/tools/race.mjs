// MAKES REAL MODEL CALLS: one first drawing per writer. node race.mjs gemini-4-hydrogen ...
import { writeFileSync, mkdirSync } from 'node:fs'; import { live, OUT } from './lib.mjs'; const dir=OUT+'/writers'; mkdirSync(dir,{recursive:true});
await Promise.all(process.argv.slice(2).map(async m=>{const r=await live('',{prompt:'a cat running across the video',model:'gemini::'+m,take:1,maxCalls:1}),d=r.data;
 if(r.status===200)writeFileSync(`${dir}/${m}-code.js`,d.code+'\n');
 const row={model:m,status:r.status,seconds:Math.round((d.diagnostics?.totalMs??d.totalMs??0)/100)/10,codeChars:d.code&&r.status===200?d.code.length:0,outputTokens:d.diagnostics?.generatedTokens,error:r.status===200?undefined:d.error,reason:d.debugUpstream?.reason};writeFileSync(`${dir}/${m}.json`,JSON.stringify(row,null,1));console.log(JSON.stringify(row));}));

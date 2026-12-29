// MAKES REAL MODEL CALLS unless `fake` or `renderOnly` is set. node loop.mjs <dir> '{writer,prompt,first?:codefile,fake?,renderOnly?}'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'; import { live, saveSet, BASE } from './lib.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const [dir,json]=process.argv.slice(2),o=JSON.parse(json);mkdirSync(dir,{recursive:true});
const b=await chromium.launch({executablePath:'/bin/google-chrome'}),page=await b.newPage({viewport:{width:1200,height:1400}});page.on('pageerror',e=>console.log('pageerror',e.message));
const seen=new Set(),log=[];let n=0;
const FAKE=(body,path)=>path!=='/review'?{code:readFileSync(o.fake,'utf8')+'//'+n,changes:['a','b']}:body.mode==='blind'?{blind:{subject:'x',sure:5,motion:'',unclear:''}}:body.mode==='rank'?{order:body.sets.map((_,i)=>i).reverse(),why:'fake'}:body.mode==='review'?{good:['g'],problems:o.renderOnly?[]:[{part:'p',wrong:'w',fix:'f'}]}:{verdict:{better:0,clearly:true,why:'fake'}};
await page.route('**/api/ai/graphics-agent**',async route=>{const body=route.request().postDataJSON(),path=new URL(route.request().url()).pathname.replace('/api/ai/graphics-agent','');
  for(const set of body.sets??[]){const id=set[8]+set[0]+set[3];if(!seen.has(id)){seen.add(id);saveSet(dir,o.renderOnly??`draw-${n}`,set);if(o.renderOnly)writeFileSync(`${dir}/${o.renderOnly}-set.json`,JSON.stringify(set));}}
  let r;
  if(path===''&&body.take===1&&o.first)r={status:200,data:{code:readFileSync(o.first,'utf8').trimEnd(),apiCalls:0}};
  else if(o.renderOnly&&path!=='/review')r={status:400,data:{error:'render only',code:'input',apiCalls:0}};
  else if(o.fake||o.renderOnly)r={status:200,data:{...FAKE(body,path),apiCalls:0}};
  else r=await live(path,body);
  if(path!=='/review'&&r.status===200){n++;if(!o.renderOnly)writeFileSync(`${dir}/draw-${n}-code.js`,r.data.code+'\n');}
  const {code,diagnostics,...rest}=r.data;log.push({step:path||'/write',mode:body.mode,take:body.take,model:body.reviewer??body.model,draw:n,status:r.status,asked:body.problems,runError:body.runError,...rest,codeChars:r.status===200?code?.length:undefined,seconds:diagnostics&&Math.round(diagnostics.totalMs/100)/10,outputTokens:diagnostics?.generatedTokens});
  if(!o.renderOnly)writeFileSync(`${dir}/log.json`,JSON.stringify(log,null,1));
  await route.fulfill({status:r.status,json:r.data});});
await page.goto(BASE+'/experiments/graphics-agent',{timeout:90000});
await page.waitForFunction(()=>document.querySelectorAll('select[aria-label="Reviewer"] option').length>1);
await page.selectOption('select[aria-label="Model"]','gemini::'+o.writer);await page.selectOption('select[aria-label="Reviewer"]','gemini::gemini-3.5-flash-lite');
await page.fill('textarea',o.prompt);await page.getByRole('button',{name:'Generate',exact:true}).click();
await page.waitForFunction(()=>/Best: |No drawing worked|Failed/.test(document.querySelector('main').innerText),null,{timeout:3400000});await page.waitForTimeout(500);
if(!o.renderOnly){const r=await page.locator('pre').innerText();writeFileSync(dir+'/result.json',r);console.log(r);await page.screenshot({path:dir+'/page.png',fullPage:true});}
else console.log(o.renderOnly,(await page.locator('main span').allInnerTexts()).filter(x=>/Best|No drawing/.test(x)).join(),(await page.getByRole('alert').allInnerTexts()).join());
await b.close();

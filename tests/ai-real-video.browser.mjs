// Explicit opt-in REAL browser -> API -> Ollama -> validated Canvas request.
// No mocked AI responses. One live request only; persist evidence even on semantic failure.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const out=process.env.ARTIFACT_DIR||'docs/ai-audit/artifacts/2026-11-20-inference/browser';await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:'/bin/google-chrome',headless:true,args:['--no-sandbox']});
const contexts=[],errors=[];let page;
try{
 page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(30000);
 await page.addInitScript(()=>{
  Object.defineProperty(window,'showOpenFilePicker',{value:undefined,configurable:true});
  window.__aiEvents=[];const original=window.fetch.bind(window);
  window.fetch=async(url,options)=>{const response=await original(url,options);if(String(url)==='/api/ai/director'&&options?.method==='POST')response.clone().text().then(text=>{window.__aiEvents=text.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));}).catch(()=>{});return response;};
 });
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(r.url().endsWith('/api/ai/director')&&r.method()==='POST')contexts.push(r.postDataJSON());});
 const events=[],consoleTiming=[];
 page.on('console',async m=>{if(m.text().includes('[AI Director]'))consoleTiming.push(m.text());});
 page.on('response',async r=>{if(r.url().endsWith('/api/ai/director')&&r.request().method()==='POST'){try{const body=await r.text();for(const line of body.trim().split('\n'))if(line)events.push(JSON.parse(line));}catch{}}});
 await page.addInitScript(() => { try { localStorage.setItem('clipflow:view', 'advanced'); } catch {} }); await page.goto((process.env.BASE_URL||'http://localhost:3000')+'/editor');await page.waitForTimeout(1200);
 await page.getByText('New composition',{exact:true}).click();await page.getByText('16:9',{exact:true}).click();
 await page.getByRole('button',{name:'Create Project'}).click();await page.getByRole('button',{name:/Continue as guest/}).click();
 await page.getByRole('button',{name:'Media',exact:true}).click();const chooser=page.waitForEvent('filechooser');await page.getByText('Import your media',{exact:true}).click();await(await chooser).setFiles(process.env.VIDEO_FIXTURE||'/tmp/ai-motion-source.mp4');
 await page.getByTitle('Play (Space)',{exact:true}).click();await page.waitForTimeout(300);await page.getByTitle('Pause (Space)',{exact:true}).click();
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('canvas')).some(c=>c.width===320&&c.height===180&&c.getContext('2d').getImageData(100,100,1,1).data[1]>180));
 async function still(){if(await page.getByTitle('Pause (Space)',{exact:true}).count())await page.getByTitle('Pause (Space)',{exact:true}).click();await page.getByTitle('Go to start',{exact:true}).click();await page.waitForTimeout(250);}
 async function capture(name){const data=await page.evaluate(()=>{const c=Array.from(document.querySelectorAll('canvas')).find(c=>c.width===320&&c.height===180),a=c.getContext('2d').getImageData(0,0,320,180).data;let red=0,sx=0;for(let i=0;i<a.length;i+=4)if(a[i]>180&&a[i+1]<80&&a[i+2]<80&&a[i+3]>200){red++;sx+=(i/4)%320;}return {red,x:red?sx/red:null,png:c.toDataURL()};});await writeFile(`${out}/${name}.png`,Buffer.from(data.png.split(',')[1],'base64'));delete data.png;return data;}
 await still();const original=await capture('original');
 const box=await page.locator('canvas').first().boundingBox();await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
 // Resize and place using the actual manual inspector, leaving room to travel.
 const scale=page.getByText('Scale',{exact:true}).locator('..').locator(':scope > div').first();const sb=await scale.boundingBox();await scale.click({position:{x:sb.width*(.5-.1)/(3-.1),y:sb.height/2}});
 const positions=page.getByText('Position',{exact:true}).locator('..').locator('input');await positions.nth(0).fill('80');await positions.nth(1).fill('45');await still();const prepared=await capture('prepared');
 await page.getByRole('button',{name:'AI Director',exact:true}).click();await page.locator('#ai-model').selectOption(process.env.AI_MODEL||'qwen2.5:7b');
 await page.locator('#ai-prompt').fill(process.env.AI_PROMPT||'Animate the selected video from the left side of the screen to the right side over 3 seconds. Keep its timeline position unchanged.');
 const started=Date.now();await page.getByRole('button',{name:'Create',exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('[role="status"]')].some(e=>/^Applied \d+ edits/.test(e.textContent))||[...document.querySelectorAll('p[role="alert"]')].some(e=>e.textContent),{},{timeout:185000});
 const elapsedMs=Date.now()-started,alert=await page.locator('p[role="alert"]').allTextContents();if(!alert.length)await page.getByTitle('Pause (Space)',{exact:true}).waitFor();await still();const frames=[];
 const seek=page.getByTitle('Seek',{exact:true}),seekBox=await seek.boundingBox();for(const t of [0,1.5,3]){await seek.click({position:{x:Math.max(1,seekBox.width*t/5),y:seekBox.height/2}});await page.waitForTimeout(300);frames.push({t,...await capture('live-'+t)});}
 await page.screenshot({path:`${out}/editor.png`});
 const result={elapsedMs,alert,prepared,frames,contexts,events,consoleTiming,errors};await writeFile(`${out}/results.json`,JSON.stringify(result,null,2));
 assert.deepEqual(alert,[]);assert.equal(contexts.length,1,'Simple edit must use one real call');
 const captured=await page.evaluate(()=>window.__aiEvents);events.splice(0,events.length,...captured);await writeFile(`${out}/results.json`,JSON.stringify({...result,events},null,2));
 const event=events.find(e=>e.type==='result');assert.ok(event);const plan=JSON.parse(event.text);const ops=plan.operations;assert.ok(ops?.length);
 assert.ok(ops.every(o=>o.action==='update'&&o.layer==='video'),'Only the existing video should change');if(process.env.BENCH_CASE!=='position')assert.ok(ops.some(o=>o.values.keyframes?.some(k=>k.prop==='x'&&k.keys.some(k=>k.t===3))),'Expected native X keyframes over 3 seconds');
 assert.ok(frames.every(f=>f.red>500));
 if(process.env.BENCH_CASE==='position'){
  assert.ok(ops.some(o=>o.values.x===40));assert.ok(frames.every(f=>Math.abs(f.x-(prepared.x-40))<2));
 }else{
  const input=contexts[0].input,clip=input.scene.video[0],baseX=clip.x??0,farX=input.canvas.width-(clip.width??input.canvas.width)*(clip.scale??1);
  assert.ok(frames.every(f=>f.red===prepared.red),'Foreground must stay fully visible');
  assert.ok(frames[2].x>frames[0].x);assert.ok(Math.abs(frames[0].x-(prepared.x-baseX))<4);assert.ok(Math.abs(frames[2].x-(prepared.x-baseX+farX))<4);assert.ok(frames[1].x>frames[0].x&&frames[1].x<frames[2].x);
 }
 assert.deepEqual(errors,[]);
 await page.getByRole('button',{name:'Undo',exact:true}).click();await still();assert.deepEqual(await capture('undone'),prepared);
 await page.locator('body').click({position:{x:10,y:10}});await page.keyboard.press('Control+Shift+Z');await still();assert.ok(Math.abs((await capture('redone')).x-frames[0].x)<3);
 await writeFile(`${out}/passed.json`,JSON.stringify({undoRedo:true,correctCanvas:true,modelCalls:contexts.length},null,2));
 console.log(JSON.stringify({elapsedMs,frames,plan,events:events.filter(e=>e.type==='metrics'),errors}));
}finally{await browser.close();}

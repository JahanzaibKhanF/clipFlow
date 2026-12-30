// Phase 6 UI regression. Only text creation/provider fallback is mocked.
// All subsequent native commands run in the actual panel with provider POST counting.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const out=process.env.ARTIFACT_DIR||'docs/ai-audit/artifacts/phase6';await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:'/bin/google-chrome',headless:true,args:['--no-sandbox']});
let page,posts=0;const contexts=[],errors=[],timings=[];
try{
 page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(45000);
 await page.addInitScript(()=>Object.defineProperty(window,'showOpenFilePicker',{value:undefined,configurable:true}));
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/ai/director',async route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{models:[{name:'qwen2.5:3b',size:0}]}});
  posts++;const {input}=route.request().postDataJSON();contexts.push(input);
  if(input.prompt==='Wait for cancellation')return; // User cancels a stalled provider; never reaches Ollama.
  const plan={version:1,summary:'Created text.',operations:input.prompt.startsWith('Add yellow')?[
   {action:'add',layer:'text',values:{text:'Welcome',fontSize:24,width:200,height:34,textX:100,textY:40,textColor:'#FFFF00',startTime:0,endTime:5}},
  ]:[]};
  return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'result',text:JSON.stringify(plan)})+'\n'});
 });
 await page.addInitScript(() => { try { localStorage.setItem('clipflow:view', 'advanced'); } catch {} }); await page.goto((process.env.BASE_URL||'http://localhost:3000')+'/editor');await page.waitForTimeout(1000);
 await page.getByText('New composition',{exact:true}).click();await page.getByText('16:9',{exact:true}).click();await page.getByRole('button',{name:'Create Project'}).click();await page.getByRole('button',{name:/Continue as guest/}).click();
 await page.getByRole('button',{name:'Media',exact:true}).click();const chooser=page.waitForEvent('filechooser');await page.getByText('Import your media',{exact:true}).click();await(await chooser).setFiles('/tmp/ai-layout-portrait.mp4');await page.waitForTimeout(1000);
 await page.getByRole('button',{name:'Composition',exact:true}).click();await page.getByText('Aspect ratio',{exact:true}).locator('..').locator('select').selectOption('16:9');await page.locator('body').click({position:{x:10,y:200}});
 await page.waitForFunction(()=>[...document.querySelectorAll('canvas')].some(c=>c.width===640&&c.height===360));
 await page.getByRole('button',{name:'AI Director',exact:true}).click();
 async function still(){if(await page.getByTitle('Pause (Space)',{exact:true}).count())await page.getByTitle('Pause (Space)',{exact:true}).click();await page.getByTitle('Go to start',{exact:true}).click();await page.waitForTimeout(200);}
 async function capture(name,color='yellow'){
  const f=await page.evaluate(color=>{const c=[...document.querySelectorAll('canvas')].find(c=>c.width===640&&c.height===360),a=c.getContext('2d').getImageData(0,0,640,360).data;let count=0,minX=640,minY=360,maxX=-1,maxY=-1;
   for(let i=0;i<a.length;i+=4)if(color==='yellow'?a[i]>190&&a[i+1]>190&&a[i+2]<100:a[i]>230&&a[i+1]>150&&a[i+1]<210&&a[i+2]>170&&a[i+2]<225){const x=(i/4)%640,y=Math.floor(i/4/640);count++;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}return {count,minX,minY,maxX,maxY,png:c.toDataURL()};},color);
  await writeFile(`${out}/${name}.png`,Buffer.from(f.png.split(',')[1],'base64'));delete f.png;return f;
 }
 async function command(prompt,outcome='Applied'){
  await page.locator('#ai-prompt').fill(prompt);const start=performance.now();await page.getByRole('button',{name:'Create',exact:true}).click();
  await page.getByRole('status').filter({hasText:outcome}).waitFor();timings.push({prompt,uiMs:performance.now()-start});console.log('Verified',prompt);assert.equal((await page.locator('p[role="alert"]').allTextContents()).filter(s=>!s.startsWith('No local models found')).length,0);await still();
 }
 await command('Add yellow text saying Welcome');assert.equal(posts,1);const initial=await capture('created');assert.ok(initial.count>100);
 await page.getByText('Editing preferences',{exact:true}).click();await page.getByLabel('Use instant shortcuts for simple edits').check();
 await command('Make it bigger');const bigger=await capture('enlarged');assert.ok(bigger.maxY-bigger.minY>initial.maxY-initial.minY+3);assert.ok(bigger.maxX-bigger.minX>initial.maxX-initial.minX+12);assert.equal(posts,1);
 // No models available must not disable direct editing.
 await page.route('**/api/ai/director',async(route)=>route.request().method()==='GET'?route.fulfill({json:{models:[]}}):route.fallback());
 await page.getByRole('button',{name:'Refresh installed models'}).click();await page.getByText(/No local models found/).waitFor();await command('Set font size of text to 30px','Already set');
 // Hide discovery warning for command-specific alerts; it is independent of execution.
 await page.route('**/api/ai/director',async(route)=>route.request().method()==='GET'?route.fulfill({json:{models:[{name:'qwen2.5:3b',size:0}]}}):route.fallback());
 await page.locator('#ai-prompt').fill('Make it bigger');assert.equal(await page.getByRole('button',{name:'Create',exact:true}).isEnabled(),true);
 await page.getByRole('button',{name:'Refresh installed models'}).click();await page.getByText(/No local models found/).waitFor({state:'hidden'});
 await command('Change its color to pink');const pink=await capture('pink','pink');assert.ok(pink.count>100);assert.equal((await capture('yellow-removed')).count,0);
 await command('Make it bold');await command('Move it to the bottom');const bottom=await capture('bottom','pink');assert.ok(bottom.minY>270&&bottom.maxY<345);assert.ok(Math.abs((bottom.minX+bottom.maxX)/2-320)<3);
 // Undo/redo checks actual pixels and does not call the provider.
 await page.getByRole('button',{name:'Undo',exact:true}).click();await still();assert.ok((await capture('undo-position','pink')).minY<80);
 await page.locator('body').click({position:{x:10,y:10}});await page.keyboard.press('Control+Shift+Z');await still();assert.deepEqual(await capture('redo-position','pink'),bottom);
 await page.getByLabel('Apply and play automatically').uncheck();
 await command('Change its color to yellow','Validated proposal');assert.deepEqual(await capture('proposal-not-applied','pink'),bottom);
 await page.locator('body').click({position:{x:10,y:10}});await page.keyboard.press('Control+Z');await still();
 await page.getByRole('button',{name:'Apply & play',exact:true}).click();await page.getByRole('alert').filter({hasText:'Your scene changed'}).waitFor();
 await page.locator('body').click({position:{x:10,y:10}});await page.keyboard.press('Control+Shift+Z');await still();assert.deepEqual(await capture('conflict-redo','pink'),bottom);
 await page.getByLabel('Apply and play automatically').check();
 const preview=page.locator('canvas').first(),box=await preview.boundingBox();await page.mouse.click(box.x+box.width*90/640,box.y+box.height*160/360);
 await command('Mute selected video');await command('Mute selected video','Already set');await command('Unmute it');await command('Mute it');assert.equal(posts,1);
 await command('Trim selected video from 1 to 3 seconds');assert.equal(posts,1);
 // Inspect current state through existing request payload, without model inference.
 await page.locator('#ai-prompt').fill('Inspect');await page.getByRole('button',{name:'Create',exact:true}).click();await page.getByRole('alert').filter({hasText:'No edits applied'}).waitFor();
 const scene=contexts.at(-1).scene;assert.equal(scene.text[0].fontSize,30);assert.equal(scene.text[0].textColor,'#FFC0CB');assert.equal(scene.text[0].isBold,true);assert.equal(scene.video[0].muted,true);assert.equal(scene.audio[0].muted,true);assert.equal(scene.video[0].sourceStart,1);assert.equal(scene.video[0].sourceEnd,3);assert.equal(scene.video[0].timelineStart,contexts[0].scene.video[0].timelineStart);
 const downloaded=page.waitForEvent('download',{timeout:120000});await page.getByRole('button',{name:'Export',exact:true}).click();const file=await downloaded;await file.saveAs(`${out}/edited.mp4`);assert.equal(await file.failure(),null);
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,codec_name,width,height,nb_frames','-of','json',`${out}/edited.mp4`],{encoding:'utf8'}));assert.equal(probe.streams[0].width,640);assert.ok(!probe.streams.some(s=>s.codec_type==='audio'));
 const rgb=execFileSync('ffmpeg',['-v','error','-i',`${out}/edited.mp4`,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{maxBuffer:2_000_000});let pinkCount=0,minY=360,maxY=0;for(let i=0;i<rgb.length;i+=3)if(rgb[i]>220&&rgb[i+1]>140&&rgb[i+1]<220&&rgb[i+2]>160&&rgb[i+2]<235){pinkCount++;minY=Math.min(minY,Math.floor(i/3/640));maxY=Math.max(maxY,Math.floor(i/3/640));}assert.ok(pinkCount>100);assert.ok(Math.abs(minY-bottom.minY)<4&&Math.abs(maxY-bottom.maxY)<4);
 await page.getByRole('button',{name:'Close',exact:true}).click();
 const pending=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/api/ai/director'));
 await page.locator('#ai-prompt').fill('Wait for cancellation');await page.getByRole('button',{name:'Create',exact:true}).click();await pending;await page.getByRole('button',{name:/Cancel ·/}).click();await page.getByText('Generation stopped. Your project was not changed.').waitFor();
 await command('Unmute the video');assert.equal(posts,3); // creation, state inspection, cancelled fallback only
 const metrics=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('clipflow.ai.metrics')||'[]'));
 assert.equal(metrics.filter(m=>m.stage==='deterministic').length,12);assert.ok(metrics.filter(m=>m.stage==='deterministic').every(m=>m.inferenceCalls===0));assert.deepEqual(errors,[]);
 await page.screenshot({path:`${out}/editor.png`});await writeFile(`${out}/browser-results.json`,JSON.stringify({initial,bigger,pink,bottom,scene,probe,decoded:{pinkCount,minY,maxY},posts,deterministicCalls:12,inferenceCalls:0,metrics,timings,undoRedo:true,proposalConflict:true,cancel:true,errors},null,2));console.log('PASS Phase6 Canvas enlargement, color/style/position, media mute/trim, undo/redo, cancellation, WebCodecs export; direct requests made zero provider POSTs.');
}catch(error){if(page){await page.screenshot({path:`${out}/failure.png`}).catch(()=>{});await writeFile(`${out}/failure.json`,JSON.stringify({error:String(error),posts,contexts,errors,body:await page.locator('body').innerText()},null,2));}throw error;}finally{await browser.close();}

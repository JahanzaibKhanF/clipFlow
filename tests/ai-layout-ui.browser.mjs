// Actual portrait video in a landscape composition. Stub only model transport;
// exercise semantic layout -> native transaction -> Canvas/history/WebCodecs.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const out=process.env.ARTIFACT_DIR||'docs/ai-audit/artifacts/2026-11-20-layout/ui';await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:'/bin/google-chrome',headless:true,args:['--no-sandbox']});
let page,mode='edit';const contexts=[],errors=[];const live=process.env.REAL_AI==='1';let liveCalls=0;const started=Date.now();
try{
 page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(45000);
 await page.addInitScript(()=>{
  Object.defineProperty(window,'showOpenFilePicker',{value:undefined,configurable:true});
  window.__aiEvents=[];const original=window.fetch.bind(window);
  window.fetch=async(url,options)=>{const response=await original(url,options);if(String(url)==='/api/ai/director'&&options?.method==='POST')response.clone().text().then(text=>{window.__aiEvents.push(...text.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)));}).catch(()=>{});return response;};
 });
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/ai/director',async route=>{
  if(route.request().method()==='GET'&&live)return route.continue();
  if(route.request().method()==='GET')return route.fulfill({json:{models:[{name:'qwen2.5:3b',size:0}]}});
  const {input}=route.request().postDataJSON();contexts.push(input);const clip=input.scene.video[0];assert.ok(input.selectedIds.includes(clip.id));
  if(live&&mode==='edit'){liveCalls++;return route.continue();}
  const plan={mode:'edit',version:1,summary:mode==='edit'?'Added a title and muted the video.':'Inspection only.',operations:mode==='edit'?[
   {action:'add',layer:'text',values:{text:'Welcome to my video',textColor:'#FFFF00',isBold:true},layout:{relativeTo:clip.id,vertical:'top',horizontal:'center',motion:'left-to-right',duration:3}},
   {action:'update',layer:'video',targetId:clip.id,values:{muted:true}},
  ]:[]};
  await route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'result',text:JSON.stringify(plan)})+'\n'});
 });
 await page.addInitScript(() => { try { localStorage.setItem('clipflow:view', 'advanced'); } catch {} }); await page.goto((process.env.BASE_URL||'http://localhost:3000')+'/editor');await page.waitForTimeout(1000);
 await page.getByText('New composition',{exact:true}).click();await page.getByText('16:9',{exact:true}).click();await page.getByRole('button',{name:'Create Project'}).click();await page.getByRole('button',{name:/Continue as guest/}).click();
 await page.getByRole('button',{name:'Media',exact:true}).click();const chooser=page.waitForEvent('filechooser');await page.getByText('Import your media',{exact:true}).click();await(await chooser).setFiles('/tmp/ai-layout-portrait.mp4');
 await page.waitForTimeout(1000);
 await page.getByRole('button',{name:'Composition',exact:true}).click();await page.getByText('Aspect ratio',{exact:true}).locator('..').locator('select').selectOption('16:9');await page.locator('body').click({position:{x:10,y:200}});
 await page.waitForFunction(()=>[...document.querySelectorAll('canvas')].some(c=>c.width===640&&c.height===360));
 const preview=page.locator('canvas').first(),box=await preview.boundingBox();await page.mouse.click(box.x+box.width*90/640,box.y+box.height*160/360);
 const scale=page.getByText('Scale',{exact:true}).locator('..').locator(':scope > div').first(),sb=await scale.boundingBox();await scale.click({position:{x:sb.width*(.3-.1)/(3-.1),y:sb.height/2}});
 const positions=page.getByText('Position',{exact:true}).locator('..').locator('input');await positions.nth(0).fill('224');await positions.nth(1).fill('0');
 async function still(){if(await page.getByTitle('Pause (Space)',{exact:true}).count())await page.getByTitle('Pause (Space)',{exact:true}).click();await page.getByTitle('Go to start',{exact:true}).click();await page.waitForTimeout(300);}
 async function capture(name){const f=await page.evaluate(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>c.width===640&&c.height===360),a=c.getContext('2d').getImageData(0,0,640,360).data;let count=0,minX=640,minY=360,maxX=-1,maxY=-1;for(let i=0;i<a.length;i+=4)if(a[i]>170&&a[i+1]>170&&a[i+2]<100){const x=(i/4)%640,y=Math.floor(i/4/640);count++;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}return {count,minX,minY,maxX,maxY,png:c.toDataURL()};});await writeFile(`${out}/${name}.png`,Buffer.from(f.png.split(',')[1],'base64'));delete f.png;return f;}
 await still();const before=await capture('before');assert.equal(before.count,0);
 await page.getByRole('button',{name:'AI Director',exact:true}).click();await page.locator('#ai-model').selectOption('qwen2.5:3b');
 const generateStart=Date.now();await page.locator('#ai-prompt').fill('Add yellow bold text "Welcome to my video" at the top center of the selected video. Animate the text from left to right over 3 seconds inside the video. Also mute the selected video.');await page.getByRole('button',{name:'Create',exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('[role="status"]')].some(e=>/^Applied \d+ edits/.test(e.textContent))||[...document.querySelectorAll('p[role="alert"]')].some(e=>e.textContent),{},{timeout:185000});
 const elapsedMs=Date.now()-generateStart,alerts=await page.locator('p[role="alert"]').allTextContents();
 await writeFile(`${out}/inference.json`,JSON.stringify({live,elapsedMs,liveCalls,alerts,events:await page.evaluate(()=>window.__aiEvents),contexts},null,2));
 assert.deepEqual(alerts,[]);await page.getByTitle('Pause (Space)',{exact:true}).waitFor();await still();const frames=[{t:0,...await capture('start')}];
 const seek=page.getByTitle('Seek',{exact:true}),b=await seek.boundingBox();for(const t of [1.5,3]){await seek.click({position:{x:b.width*t/5,y:b.height/2}});await page.waitForTimeout(300);frames.push({t,...await capture('at-'+t)});}
 const ref=contexts[0].scene.video[0].layoutBounds;assert.ok(ref.width<250&&ref.height>300);for(const f of frames){assert.ok(f.count>50);assert.ok(f.minX>=ref.x&&f.maxX<ref.x+ref.width);assert.ok(f.minY>=ref.y&&f.maxY<ref.y+ref.height*.15);}assert.ok(frames[2].minX>frames[0].minX+30);
 await page.getByRole('button',{name:'Undo',exact:true}).click();await still();assert.deepEqual(await capture('undo'),before);
 await page.locator('body').click({position:{x:10,y:10}});await page.keyboard.press('Control+Shift+Z');await still();const {t,...initialFrame}=frames[0];assert.deepEqual(await capture('redo'),initialFrame);
 mode='inspect';await page.locator('#ai-prompt').fill('Inspect');await page.getByRole('button',{name:'Create',exact:true}).click();await page.getByRole('alert').filter({hasText:'No edits applied'}).waitFor();
 const scene=contexts.at(-1).scene,text=scene.text[0];assert.equal(scene.audio[0].muted,true);assert.equal(text.isBold,true);assert.equal(text.textColor.toUpperCase(),'#FFFF00');assert.equal(text.textAlign,'center');assert.ok(text.fontSize<64);assert.ok(Math.abs(text.textX+text.width/2-ref.x-ref.width/2)<1);assert.equal(scene.video[0].timelineStart,contexts[0].scene.video[0].timelineStart);
 const downloaded=page.waitForEvent('download',{timeout:120000});await page.getByRole('button',{name:'Export',exact:true}).click();const file=await downloaded;await file.saveAs(`${out}/edited.mp4`);assert.equal(await file.failure(),null);
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,codec_name,width,height,nb_frames','-of','json',`${out}/edited.mp4`],{encoding:'utf8'}));assert.equal(probe.streams[0].width,640);assert.equal(probe.streams[0].height,360);assert.ok(!probe.streams.some(s=>s.codec_type==='audio'));
 const rgb=execFileSync('ffmpeg',['-v','error','-i',`${out}/edited.mp4`,'-vf','select=eq(n\\,0)+eq(n\\,45)+eq(n\\,90)','-vsync','0','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{maxBuffer:12_000_000}),size=640*360*3,decoded=[];assert.equal(rgb.length,size*3);
 for(let frame=0;frame<3;frame++){let count=0,minX=640,minY=360,maxX=-1,maxY=-1;for(let j=0;j<size;j+=3){const i=frame*size+j;if(rgb[i]>170&&rgb[i+1]>170&&rgb[i+2]<100){const x=(j/3)%640,y=Math.floor(j/3/640);count++;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}}decoded.push({count,minX,minY,maxX,maxY});assert.ok(count>50);assert.ok(Math.abs(minX-frames[frame].minX)<4);assert.ok(Math.abs(minY-frames[frame].minY)<4);assert.ok(maxX<ref.x+ref.width&&maxY<ref.y+ref.height*.15);}
 await page.screenshot({path:`${out}/editor.png`});assert.deepEqual(errors,[]);await writeFile(`${out}/results.json`,JSON.stringify({before,frames,ref,text,contexts,probe,decoded,undoRedo:true,errors,modelCalls:liveCalls,live,elapsedMs},null,2));console.log(live?'REAL Qwen verification passed.':'Controlled response verification passed.');console.log('PASS portrait-in-landscape UI layout, native motion, mute, undo/redo, decoded WebCodecs export.');
}catch(error){if(page)await writeFile(`${out}/failure-state.json`,JSON.stringify({live,liveCalls,totalElapsedMs:Date.now()-started,errors,contexts,events:await page.evaluate(()=>window.__aiEvents).catch(()=>[])},null,2));if(page)await page.screenshot({path:`${out}/failure.png`}).catch(()=>{});console.error(error);throw error;}finally{await browser.close();}

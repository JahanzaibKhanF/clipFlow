// Provider-first dispatch with unfamiliar wording: mocked interpretation, actual Canvas/history.
// This verifies transport and execution, not live-model language understanding.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const out=process.env.ARTIFACT_DIR||'docs/ai-audit/artifacts/phase6-provider-led';await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:'/bin/google-chrome',headless:true,args:['--no-sandbox']});
let page,posts=0;const contexts=[],errors=[],timings=[];
try{
 page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(45000);
 await page.addInitScript(()=>Object.defineProperty(window,'showOpenFilePicker',{value:undefined,configurable:true}));
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/ai/director',async route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{models:[{name:'qwen2.5:3b',size:0}]}});
  posts++;const {input}=route.request().postDataJSON();contexts.push(input);
  const prior=input.scene.text[0];
  const operations=posts===1?[
   {action:'add',layer:'text',values:{text:'Welcome',fontSize:24,width:200,height:34,textX:100,textY:40,textColor:'#FFFF00',startTime:0,endTime:5}},
  ]:posts===2?[
   {action:'update',layer:'text',targetId:prior.id,values:{fontSize:36,height:46}},
  ]:posts===3?[
   {action:'update',layer:'text',targetId:prior.id,values:{textColor:'#FFC0CB',isBold:true}},
   {action:'update',layer:'video',targetId:input.scene.video[0].id,values:{muted:true}},
  ]:[];
  const plan={version:1,summary:'Applied supplied native edits.',operations};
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
 await command('Place a yellow heading that reads Welcome');const initial=await capture('created');assert.equal(posts,1);
 assert.equal(await page.getByLabel('Use instant shortcuts for simple edits').isChecked(),false);
 const followup='The lettering feels timid; give it more presence without changing what it says.';
 await command(followup);const bigger=await capture('enlarged');assert.equal(posts,2);
 assert.ok(bigger.maxY-bigger.minY>initial.maxY-initial.minY+5);assert.ok(bigger.maxX-bigger.minX>initial.maxX-initial.minX+20);
 assert.equal(contexts[1].prompt,followup);assert.equal(contexts[1].contextPolicy,'complete');
 assert.equal(contexts[1].conversation[0].refs[0].id,contexts[1].scene.text[0].id);
 assert.deepEqual(contexts[1].selectedIds,contexts[0].selectedIds);
 const compound='Give that heading a heavier pink finish and hush the camera recording.';
 await command(compound);const pink=await capture('pink','pink');assert.equal(posts,3);assert.ok(pink.count>100);assert.equal(contexts[2].prompt,compound);
 await page.getByRole('button',{name:'Undo',exact:true}).click();await still();assert.deepEqual(await capture('undo'),bigger);
 await page.locator('body').click({position:{x:10,y:10}});await page.keyboard.press('Control+Shift+Z');await still();assert.deepEqual(await capture('redo','pink'),pink);
 await page.locator('#ai-prompt').fill('Inspect current state');await page.getByRole('button',{name:'Create',exact:true}).click();await page.getByRole('alert').filter({hasText:'No edits applied'}).waitFor();
 const scene=contexts.at(-1).scene;assert.equal(scene.text[0].fontSize,36);assert.equal(scene.text[0].isBold,true);assert.equal(scene.video[0].muted,true);assert.equal(scene.audio[0].muted,true);
 assert.deepEqual(errors,[]);await writeFile(`${out}/results.json`,JSON.stringify({controlled:true,liveInferenceCalls:0,posts,contexts,initial,bigger,pink,undoRedo:true,errors},null,2));
 console.log('PASS provider-first original wording, bounded references, actual Canvas enlargement, styling, multi-step mute and undo/redo. Interpretation mocked.');
}catch(error){if(page){await page.screenshot({path:`${out}/failure.png`}).catch(()=>{});await writeFile(`${out}/failure.json`,JSON.stringify({error:String(error),posts,contexts,errors,body:await page.locator('body').innerText()},null,2));}throw error;}finally{await browser.close();}

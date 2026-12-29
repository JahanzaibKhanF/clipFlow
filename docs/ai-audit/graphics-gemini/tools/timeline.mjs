// node timeline.mjs <outDir> <name> <codefile> <prompt>
import assert from 'node:assert/strict'; import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');import {BASE} from './lib.mjs';const [out,name,codeFile,prompt]=process.argv.slice(2);mkdirSync(out,{recursive:true});
const code=readFileSync(codeFile,'utf8').trimEnd(),b=await chromium.launch({executablePath:'/bin/google-chrome',args:['--no-sandbox']});
const page=await(await b.newContext({viewport:{width:1440,height:1000},acceptDownloads:true})).newPage();page.setDefaultTimeout(60000);const errors=[];
page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&m.text().includes('[generated-canvas]'))errors.push(m.text());});
const report={name};
// The drawing goes in through the real page; only the model reply is replaced by the saved code.
await page.route('**/api/ai/graphics-agent**',r=>r.fulfill({json:{code,critique:'ok',satisfied:true}}));
await page.goto(BASE+'/experiments/graphics-agent');await page.locator('select option').first().waitFor({state:'attached'});
await page.evaluate(()=>sessionStorage.setItem('clipflow-guest-start-ack','1'));
await page.getByLabel('Drawing request').fill(prompt);await page.getByRole('button',{name:'Generate',exact:true}).click();await page.getByText(/Satisfied after round/).waitFor();
await page.getByRole('button',{name:'Add to timeline'}).first().click();
for(const st=page.getByText('Choose an aspect ratio');!await st.isVisible();await page.waitForTimeout(300))await page.getByText('New composition',{exact:true}).click({timeout:2000}).catch(()=>{});await page.getByRole('button',{name:/^16:9/}).click();await page.getByRole('button',{name:'Create Project'}).click();
const row=page.locator('.video-generated-canvas');await row.waitFor();
const shot=()=>page.evaluate(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>c.width===1280&&c.height===720);return c?.toDataURL('image/png');});
const rgb=(png)=>execFileSync('ffmpeg',['-v','error','-i','-','-vf','scale=320:180:flags=area','-f','rawvideo','-pix_fmt','rgb24','-'],{input:Buffer.from(png.split(',')[1],'base64'),maxBuffer:1<<24});
const diff=(a,c)=>{let s=0;for(let i=0;i<a.length;i++)s+=Math.abs(a[i]-c[i]);return +(s/a.length).toFixed(2);};
const next=page.getByTitle(/Next frame|Step forward/i).first(),settle=()=>page.waitForTimeout(400);
await page.getByTitle('Go to start',{exact:true}).click();await settle();
const at=[15,45,75],preview={};let frame=0;for(const f of at){while(frame<f){await next.click();frame++;}await settle();preview[f]=await shot();writeFileSync(`${out}/${name}-preview-${f}.png`,Buffer.from(preview[f].split(',')[1],'base64'));}
report.previewMoves=diff(rgb(preview[15]),rgb(preview[45]))>0.5;
await page.screenshot({path:`${out}/${name}-editor.png`});
// Play
await page.getByTitle('Go to start',{exact:true}).click();await settle();const p0=rgb(await shot());await page.getByTitle('Play (Space)',{exact:true}).click();await page.waitForTimeout(700);const p1=rgb(await shot());await page.waitForTimeout(400);const p2=rgb(await shot());report.playMoves=diff(p0,p1)>0.3&&diff(p1,p2)>0.3;await page.keyboard.press('Space');
// Trim the right edge, then undo and redo
const width=async()=>(await page.locator('body').innerText()).match(/\d+:\d\d(?:[.:]\d+)?\s*\/\s*\d+:\d\d(?:[.:]\d+)?/)?.[0]+' | '+(await row.innerText()).replace(/\s+/g,' '),drag=async(dx)=>{const x=await row.boundingBox();await page.mouse.move(x.x+x.width-2,x.y+x.height/2);await page.mouse.down();await page.mouse.move(x.x+x.width-2+dx/2,x.y+x.height/2,{steps:4});await page.mouse.move(x.x+x.width-2+dx,x.y+x.height/2,{steps:4});await page.mouse.up();};
const w0=await width();await drag(-(await row.boundingBox()).width*0.4);await page.waitForTimeout(1500);const w1=await width();await page.keyboard.press('Control+z');await settle();const w2=await width();report.trim={before:w0,after:w1,undone:w2,ok:w1!==w0&&w2===w0};
await page.keyboard.press('Control+Shift+z');await settle();report.trim.redone=await width();await page.keyboard.press('Control+z');await settle();report.trim.final=await width();
// Export and compare
const dl=page.waitForEvent('download',{timeout:170000});await page.getByRole('button',{name:'Export',exact:true}).click();const file=`${out}/${name}.mp4`;await(await dl).saveAs(file);
const info=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-count_frames','-show_entries','stream=width,height,nb_read_frames,r_frame_rate,codec_name:format=duration','-of','json',file]));report.export={...info.streams[0],duration:info.format.duration};
report.compare=at.map(f=>{const best=[-1,0,1].map(o=>[f+o,diff(rgb(preview[f]),execFileSync('ffmpeg',['-v','error','-i',file,'-vf',`select=eq(n\\,${f+o}),scale=320:180:flags=area`,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],{maxBuffer:1<<24}))]);return {previewFrame:f,diffs:Object.fromEntries(best)};});
for(const f of at)execFileSync('ffmpeg',['-v','error','-y','-i',file,'-vf',`select=eq(n\\,${f})`,'-frames:v','1',`${out}/${name}-export-${f}.png`]);
report.errors=errors;writeFileSync(`${out}/${name}-report.json`,JSON.stringify(report,null,1));console.log(JSON.stringify(report));await b.close();

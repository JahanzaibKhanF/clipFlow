import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const source=ts.transpileModule(await readFile('src/utils/ai/svgExperiment/validate.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const browser=await chromium.launch({executablePath:'/bin/google-chrome',headless:true,args:['--no-sandbox']});
try {
 const page=await browser.newPage();await page.goto('about:blank');
 const result=await page.evaluate(async code=>{
  const {validateSvg}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})));
  const wrap=s=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480">${s}</svg>`;
  const valid=wrap('<g><circle cx="50" cy="50" r="20" fill="pink"><animateTransform attributeName="transform" type="translate" values="0 0;100 0;0 0" dur="3s" repeatCount="indefinite"/></circle></g>');
  const good=validateSvg(valid);if(good.animations!==1)throw Error('Animation lost');
  validateSvg('```svg\n'+valid+'\n```');
  const bad=[wrap('<script>alert(1)</script>'),wrap('<rect onload="alert(1)"/>'),wrap('<foreignObject/>'),wrap('<image href="https://example.com/a"/>'),wrap('<use href="#a"/>'),wrap('<path fill="url(https://example.com)"/>'),wrap('<path fill="u&#114;l(#a)"/>'),wrap('<rect style="fill:red"/>'),wrap('<rect><animate attributeName="href" to="javascript:alert(1)" dur="1s"/></rect>'),wrap('<rect><animate attributeName="x" to="2" dur="1s" begin="click"/></rect>'),wrap('<rect><animate attributeName="x" to="2" dur="999s"/></rect>'),wrap('<rect id="a"/><rect id="a"/>'),wrap('<circle r="1e999"/>'),wrap('<g>'.repeat(26)+'</g>'.repeat(26)),wrap('<circle/>'.repeat(401)),wrap('<rect>'),valid.slice(0,-6),'explanation '+valid,'<!DOCTYPE svg>'+valid,wrap('<!--bad--comment-->'),wrap('<svg/>'),wrap('<text>'+ 'x'.repeat(1001)+'</text>'),valid+' '.repeat(64000)];
  for(const candidate of bad){let rejected=false;try{validateSvg(candidate);}catch{rejected=true;}if(!rejected)throw Error('Accepted unsafe/invalid SVG: '+candidate.slice(0,180));}
  // Colors and IDs are not numeric geometry, even when they resemble exponents.
  for (const color of ['#123456','#999999','#1e9999','#12345678']) {
    validateSvg(wrap(`<path id="p1e9999" fill="${color}" stroke="${color}" d="M1e2 1E+2 Q120. 80 .5e2 50Z"/>`));
    validateSvg(wrap(`<circle r="10"><animate attributeName="fill" values="${color};#ffffff" dur="1s"/></circle>`));
  }
  const commented=validateSvg(wrap('<!-- harmless <script> text --> <circle r="10"/>'));
  if(commented.svg.includes('<!--') || !commented.diagnostics.normalization.length)throw Error('Comments not normalized');
  const referenced=wrap('<g id="part"><circle r="10"/><animateTransform xlink:href="#part" attributeName="transform" type="rotate" values="0 0 0;20 0 0" dur="1s"/></g>');
  const repaired=validateSvg(referenced);
  if(repaired.svg.includes('href') || repaired.diagnostics.xml!=='passed' || repaired.diagnostics.normalization.length!==2)throw Error('Parent reference not normalized');
  const extraBad=[
    wrap('<path d="M1e999 0 L0 0"/>'),wrap('<path d="M1e 0 L2 2"/>'),
    wrap('<circle cx="100001"/>'),
    wrap('<g id="part"><animateTransform xlink:href="https://example.com/a" attributeName="transform" type="rotate" to="20" dur="1s"/></g>'),
    wrap('<g id="part"><animateTransform xlink:href="#missing" attributeName="transform" type="rotate" to="20" dur="1s"/></g>'),
    wrap('<g id="other"/><g id="part"><animateTransform xlink:href="#other" attributeName="transform" type="rotate" to="20" dur="1s"/></g>'),
    referenced.replace('<svg ', '<svg xmlns:xlink="https://evil.example" '),
    wrap('<g id="part"><animateTransform xlink:href="javascript:alert(1)" attributeName="transform" type="rotate" to="20" dur="1s"/></g>'),
    wrap('<g id="part"><animateTransform xlink:href="data:text/html,test" attributeName="transform" type="rotate" to="20" dur="1s"/></g>'),
    wrap('<g other:foo="1"/>'),wrap('<!ENTITY x "test">'),wrap('<?xml-stylesheet href="https://example.com"?>'),
    wrap('<circle r="10"><animate attributeName="r" dur="1s"/></circle>'),
    wrap('<circle r="10"><animate attributeName="r" values="10;20" keyTimes="0;.5;1" dur="1s"/></circle>'),
  ];
  for(const candidate of extraBad){let failed=false;try{validateSvg(candidate);}catch(e){failed=true;if(!e.diagnostics)throw Error('Missing diagnostics');}if(!failed)throw Error('Accepted bad normalization: '+candidate);}
  for(const [candidate,stage] of [[wrap('<g>'),'xml'],[wrap('<script/>'),'safety'],[wrap('<circle><animate attributeName="r" dur="0s" to="20"/></circle>'),'animation']]) {
    try{validateSvg(candidate);throw Error('Expected rejection');}catch(e){if(e.diagnostics?.[stage]!=='rejected')throw Error('Wrong validation stage '+stage);}
  }
  // Normalization must preserve the target: parent remains still; child rotates.
  document.body.innerHTML=validateSvg(wrap('<g id="whole"><g id="part"><circle cx="20" cy="0" r="5"/><animateTransform xlink:href="#part" attributeName="transform" type="rotate" values="0;90" dur="1s" fill="freeze"/></g></g>')).svg;
  const scene=document.querySelector('svg');scene.pauseAnimations();scene.setCurrentTime(1);
  if(Math.abs(document.querySelector('#whole').getCTM().b)>.01 || Math.abs(document.querySelector('#part').getCTM().b)<.5)throw Error('Animation moved wrong group');
  document.body.innerHTML=good.svg;const svg=document.querySelector('svg');svg.pauseAnimations();svg.setCurrentTime(0);const a=document.querySelector('circle').getCTM().e;svg.setCurrentTime(1.5);const b=document.querySelector('circle').getCTM().e;if(b-a<50)throw Error('SMIL did not move geometry');
  return {rejections:bad.length+extraBad.length,animations:good.animations,delta:b-a};
 },source);
 await page.route('**/api/ai/director',route=>route.fulfill({json:{models:[{name:'qwen2.5:3b'}]}}));
 let unsafe=false;
 await page.route('**/api/ai/svg-experiment',route=>route.fulfill({json:{raw:unsafe?'<svg viewBox="0 0 100 100"><script/></svg>':'<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="10"><animate attributeName="r" values="10;20;10" dur="2s" repeatCount="indefinite"/></circle></svg>',diagnostics:{generatedTokens:50,totalMs:1}}}));
 await page.goto((process.env.BASE_URL||'http://localhost:3000')+'/experiments/svg');
 await page.getByLabel('Drawing prompt').fill('A moving vector illustration');
 await page.getByRole('button',{name:'Generate',exact:true}).click();
 await page.locator('iframe').waitFor();
 await page.getByText('Normalized output (text only; may be rejected)',{exact:true}).click();
 assert.ok((await page.locator('main').innerText()).includes('visualQuality'));
 await page.getByRole('button',{name:'pause',exact:true}).click();
 assert.equal(await page.locator('iframe').evaluate(f=>f.contentDocument.querySelector('svg').animationsPaused()),true);
 await page.getByRole('button',{name:'restart',exact:true}).click();
 await page.screenshot({path:'/tmp/svg-experiment-preview.png'});
 unsafe=true;await page.getByRole('button',{name:'Generate',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Unsupported SVG element'}).waitFor();assert.equal(await page.locator('iframe').count(),0);
 assert.equal(result.rejections,37);console.log('PASS SVG parsing, sanitizer safety, bounds and actual SMIL playback:',result);
}finally{await browser.close();}

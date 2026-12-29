// node sheet.mjs out.jpg "Title" "label=path" ...   (rows stacked, labels above each)
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');import {readFileSync,existsSync} from 'node:fs';
const [out,title,...rows]=process.argv.slice(2),b=await chromium.launch({executablePath:'/bin/google-chrome'}),p=await b.newPage({viewport:{width:1400,height:800}});
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;');
await p.setContent(`<body style="margin:0;padding:20px;background:#fff;font:15px Arial;color:#111"><h2 style="margin:0 0 10px">${esc(title)}</h2>`+rows.map(r=>{const i=r.lastIndexOf('='),l=r.slice(0,i),f=r.slice(i+1);return `<p style="margin:14px 0 6px;font-weight:bold">${esc(l)}</p>`+(f&&existsSync(f)?`<img style="max-width:1360px;display:block" src="data:image/jpeg;base64,${readFileSync(f).toString('base64')}">`:`<p style="padding:30px;background:#eee">No picture</p>`);}).join(''));
await p.waitForTimeout(300);await p.screenshot({path:out,fullPage:true,type:'jpeg',quality:82});await b.close();

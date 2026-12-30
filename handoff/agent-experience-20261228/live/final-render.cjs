const fs=require('node:fs'),p=require('node:path'),puppeteer=require('puppeteer-core'),url=require('node:url'),f=process.env.EG_ART
;(async()=>{
 const browser=await puppeteer.launch({executablePath:process.env.EG_CHROME,headless:true,userDataDir:fs.mkdtempSync(p.join(require('os').tmpdir(),'pel-cli-')),args:['--disable-accelerated-2d-canvas','--disable-background-networking','--no-default-browser-check','--disable-sync','--no-first-run','--allow-file-access-from-files']})
 try{
 const page=await browser.newPage(),errors=[],requests=[]
 page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
 await page.setRequestInterception(true)
 page.on('request',req=>{if(req.url().startsWith('file:'))return req.continue();requests.push('external-request');req.abort()})
 await page.setViewport({width:1440,height:920});await page.goto(url.pathToFileURL(p.join(f,'Sun-Catcher.html')).href)
 await page.waitForSelector('#toggle svg',{timeout:3000})
 if(process.argv[2]==='test'){
 let result={errors,requests}
 await page.click('#toggle')
 const get=()=>page.$eval('input',e=>+e.value)
 let now=await get();await new Promise(r=>setTimeout(r,150));result.pause=now===await get()
 await page.click('#speed');result.speed=await page.$eval('#speed',n=>n.textContent)
 await page.keyboard.press('Tab');await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('Space');await new Promise(r=>setTimeout(r,150));result.resumed=await get()!==now
 await page.setViewport({width:390,height:844});result.mobile=await page.evaluate(()=>({width:document.documentElement.scrollWidth,controls:[...document.querySelectorAll('button,input')].map(e=>e.getBoundingClientRect().right)}))
 const seam=await page.evaluate(()=>{
 const cv=document.querySelector('canvas'),cx=cv.getContext('2d'),shot=t=>{window.seekFrame(t);return cx.getImageData(0,0,1920,1080).data}
 const dif=(a,b)=>{let pix=0,ma=0,sum=0,rows=[];for(let i=0;i<a.length;i+=4){const n=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));if(n>0){pix++;sum+=n;ma=Math.max(ma,n);const y=Math.floor(i/7680);rows[y]=(rows[y]||0)+1}}return {pix,ma,sum,rows:rows.map((x,i)=>[i,x]).filter(Boolean).slice(0,8)}}
 const start=shot(0),end=shot(12),start2=shot(0),later=shot(1/30),prev=shot(12-1/30),near=shot(12-.000001)
 return {same:dif(start,end),same2:dif(end,start2),boundary:dif(prev,start2),normal:dif(later,start2),near:dif(near,start2)}
 });result.metrics=seam
 await page.screenshot({path:p.join(process.env.EG_FRAMES,'mobile.png')})
 await page.evaluate(()=>window.seekFrame(0));const h0=await page.$eval('canvas',c=>c.toDataURL('image/png'))
 await page.evaluate(()=>window.seekFrame(12));result.seam=await page.$eval('canvas',c=>c.toDataURL('image/png'))===h0
 await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);await page.reload();result.reduced=await page.$eval('#toggle',e=>e.getAttribute('aria-label'))
 console.log(JSON.stringify(result));fs.writeFileSync(p.join(f,'checks.json'),JSON.stringify(result,null,2))
 }
 const items=process.argv[2]==='movie'?Array.from({length:360},(_,i)=>i/30):[0,2,4.2,5.07,6.1,6.7,7.75,8.6,9.15,10.05,11.8,12]
 for(let [i,sec] of items.entries()){
   let data=await page.evaluate(sec=>{window.seekFrame(sec);return document.querySelector('canvas').toDataURL('image/jpeg',.975).split(',')[1]},sec)
   fs.writeFileSync(p.join(process.env.EG_FRAMES,String(i).padStart(4,'0')+'.jpg'),Buffer.from(data,'base64'))
 }
 if(errors.length||requests.length)throw Error('validation')
 }finally{await browser.close()}
})().catch(e=>{console.log(e.message);process.exitCode=1})

// Run from the project root with local Chrome installed. No internet access required.
const pp=require('puppeteer-core'),fs=require('fs'),p=require('path'),assert=require('node:assert/strict'),{pathToFileURL}=require('url')
const folder=p.join(__dirname,'..'),preview=process.argv.includes('--preview')
;(async()=>{
 const browser=await pp.launch({headless:true,executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking','--no-first-run','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']})
 const report={browser:await browser.version(),views:0,images:0,targets:[],failures:[],rows:[]}
 try{
   const page=await browser.newPage()
   page.on('pageerror',e=>report.failures.push(e.message))
   page.on('request',req=>{if(req.url().startsWith('http'))report.failures.push('external request')})
   await page.goto(pathToFileURL(p.join(folder,'review.html')).href)
   const pages=await page.$$eval('nav button',buttons=>buttons.map(b=>b.dataset.id))
   assert.equal(pages.length,11)
   for(const width of [1240,820,360,320]){
     await page.setViewport({width,height:920,deviceScaleFactor:1})
     for(const id of pages){
       if(preview&&['answer','settings'].includes(id))continue
       await page.click('[data-id="'+id+'"]')
       await page.waitForSelector('[aria-current="true"][data-id="'+id+'"]')
       const frame=await page.evaluate(async()=>{
         const imgs=[...document.images]
         await Promise.all(imgs.map(img=>img.decode()))
         await document.fonts.ready
         return {title:document.querySelector('h2').textContent,overflow:document.documentElement.scrollWidth-innerWidth,
           images:imgs.map(img=>({path:img.getAttribute('src'),match:img.parentNode.href===img.src&&!!img.alt,inside:img.getBoundingClientRect().right<=innerWidth+1&&img.getBoundingClientRect().left>=-1,w:img.naturalWidth,h:img.naturalHeight}))}
       })
       report.views++;report.images+=frame.images.length
       report.rows.push({id,width,...frame})
       if(frame.overflow>0||!frame.title||frame.images.length<2||!frame.images.every(i=>i.inside&&i.match&&i.w>0&&i.h>0))report.failures.push({width,id})
       for(const img of frame.images)if(!report.targets.includes(img.path))report.targets.push(img.path)
       if(width===1240&&id==='plugins')await page.screenshot({path:p.join(folder,'compare.png'),fullPage:true})
     }
   }
   if(!preview)fs.writeFileSync(p.join(folder,'visual.json'),JSON.stringify(report,null,2)+'\n')
   console.log(report.views,report.images,report.targets.length,report.failures)
   assert.equal(report.failures.length,0)
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

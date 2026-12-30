'use strict'
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict')
const au=__dirname
process.env.EG_CHROME ||= 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const ls=console.log

const puppeteer=require('puppeteer-core'), {pathToFileURL,fileURLToPath}=require('node:url');
(async()=>{
const browser=await puppeteer.launch({headless:true,executablePath:process.env.EG_CHROME,args:['--disable-background-networking','--no-first-run']});
try{
const page=await browser.newPage(),errors=[];
page.on('pageerror',e=>errors.push(String(e)))
await page.goto(pathToFileURL(au+'/index.html').href)
const totals=[35,12,5,47,13,8,43]
for(const width of [1366,360]){
 await page.setViewport({width,height:860})
 for(let i=0;i<7;i++){
  await page.click('nav button:nth-child('+(i+1)+')')
  const res=await page.evaluate(()=>({shown:document.querySelectorAll('article').length,over:document.documentElement.scrollWidth-innerWidth,urls:[...document.querySelectorAll('a')].map(a=>a.href)}))
  assert.equal(res.shown,totals[i]);assert.equal(res.over,0)
  for(const u of res.urls)assert(fs.existsSync(fileURLToPath(u)),u)
  if(i===1&&width===1366&&process.argv.includes('--preview'))await page.screenshot({path:au+'/preview.png'})
 }
 await page.click('nav button:first-child');await page.select('#group','可见问题');assert.equal((await page.$$('article')).length,4)
 await page.type('#q','UI-01');assert.equal((await page.$$('article')).length,1)
 await page.click('#clear');assert.equal((await page.$$('article')).length,35)
 const res=await page.evaluate(async()=>{
   let file=null
   const create=URL.createObjectURL;URL.createObjectURL=function(blob){file=blob;return create.call(this,blob)}
   const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=()=>{}
   document.getElementById('export').click()
   URL.createObjectURL=create;HTMLAnchorElement.prototype.click=click
   return (await file.text()).split('\r\n').length
 })
 assert.equal(res,36);
 await page.click('nav button:nth-child(2)');await page.select('#group','压缩与恢复');assert.equal((await page.$$('article')).length,3)
 await page.type('#q','PACK-01'); assert.equal((await page.$$('article')).length,1)
 await page.click('summary');await page.waitForFunction(()=>[...document.images].length===3&&[...document.images].every(i=>i.complete&&i.naturalWidth>0),{timeout:3000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
 await page.click('summary');ls({width,totals,links:'OK',search:'OK',exportRows:res})
}
assert.equal(errors.length,0)
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

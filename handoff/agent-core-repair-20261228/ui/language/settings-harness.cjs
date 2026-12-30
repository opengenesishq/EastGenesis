const fs=require('fs'),path=require('path'),req=require('module').createRequire(path.resolve('package.json')),puppeteer=req('puppeteer-core'),{build}=req('esbuild'),crypto=require('crypto')
const rootdir=path.resolve(__dirname,'../..'),outdir=process.env.EG_TMP||__dirname
const prefixes=['index','WorkbenchRoot','App','SettingsModal']
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function openFixture(browser,variant='test',entryFile='settings-demo.tsx'){
 const old=variant==='before',source=old?path.join(rootdir,'before'):variant==='test'?process.cwd():path.join(rootdir,'prod')
 const buildRoot=old?path.join(path.dirname(rootdir),'eg-buttons-20261228-1349/prod'):source
 const entry=fs.readFileSync(path.join(__dirname,entryFile),'utf8')
 const bundled=await build({stdin:{loader:'tsx',resolveDir:source,contents:entry},bundle:true,write:false,jsx:'automatic',platform:'browser',loader:{'.png':'dataurl','.svg':'dataurl','.woff2':'dataurl','.jpg':'dataurl'},define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:'probe.js'})
 const js=bundled.outputFiles.find(f=>f.path.endsWith('.js')).text
 let chunks=[]
 if(variant!=='test'){
  const a=path.join(buildRoot,'out/renderer/assets')
  const names=fs.readdirSync(a)
  chunks=prefixes.map(p=>{const name=names.find(f=>f.startsWith(p+'-')&&f.endsWith('.css'));if(!name)throw Error(p+' CSS missing in '+a)
   const content=fs.readFileSync(path.join(a,name),'utf8')
   return {name,content,sha256:crypto.createHash('sha256').update(content).digest('hex')}
  })
 }else chunks=[{name:'debug',content:bundled.outputFiles.find(f=>f.path.endsWith('.css')).text}]
 const observations={version:await browser.version(),variant,chunks:chunks.map(({name,sha256})=>({name,sha256})),errors:[],requests:[],disallowed:[]}
 const page=await browser.newPage()
 page.on('console',m=>{if(['error','warn','warning'].includes(m.type()))observations.errors.push(m.text())})
 page.on('pageerror',e=>observations.errors.push(e.stack||e.message))
 await page.setRequestInterception(true)
 page.on('request',r=>{
   if(r.url()==='http://localhost/eg-translation')return r.respond({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id="root"></div>'})
   if(r.url()==='http://localhost/favicon.ico')return r.respond({status:204,body:''})
   if(r.url().startsWith('data:'))return r.continue()
   observations.requests.push(r.url().slice(0,65));return r.abort()
 })
 await page.setOfflineMode(true)
 await page.setDefaultTimeout(1900)
 await page.goto('http://localhost/eg-translation')
 for(const {content} of chunks)await page.addStyleTag({content})
 await page.addScriptTag({content:js})
 await page.evaluate(()=>document.fonts.ready)
 const frame=async()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))
 async function show({width=1280,height=900,tab='general',dir=false,...opts}={}){
  await page.setViewport({width,height,deviceScaleFactor:1})
  await page.mouse.move(1,1)
  await page.evaluate(args=>window.renderDemo(args),{tab,...opts})
  await frame()
  if(!dir&&await page.$eval('.settings-detail',e=>!e.clientWidth)){await page.click('[data-settings-tab="'+tab+'"]');await frame()}
  observations.disallowed=await page.evaluate(()=>[...window.disallowed])
 }
 const capture=async name=>page.screenshot({path:path.join(outdir,variant+'-'+name+'.png')})
 return {variant,page,show,frame,capture,observations}
}
async function withBrowser(run){
 const browser=await puppeteer.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run']})
 try{await run(browser)}finally{await browser.close()}
}
module.exports={withBrowser,openFixture,sleep,outdir}


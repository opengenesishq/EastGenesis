
'use strict'
// Usage from EastGenesis root: node <path>/check.cjs [new empty output dir]
// Reads actual React source, mounts AppListView in an isolated offline Chrome page
// using the existing mock-only projection fixture. No user files, no send attempts.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os'),crypto=require('node:crypto')
const here=process.cwd(),local=require('node:module').createRequire(path.join(here,'package.json'))
const dir=path.resolve(process.argv[2]||path.join(os.tmpdir(),'eg-preview-probe-'+Date.now()))
const mock='test-results/desktop-conversation-20261228/stress/scene.tsx'
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function run(){
 if(fs.existsSync(dir))assert.equal(fs.readdirSync(dir).length,0)
 else fs.mkdirSync(dir,{recursive:true})
 const res={scope:'AppListView, WorkbenchRoot, ChatView, Composer. Local mock IPC. No requests sent.',hashes:{},browser:'',errors:[],requests:[]}
 for(const f of [mock,'src/renderer/src/components/OutboundContextPreview.tsx','src/renderer/src/components/Composer.tsx','src/main/agent/context-compressor.ts','src/main/model/native-request-cost.ts'])res.hashes[f]=hash(f)
 const build=await local('esbuild').build({write:false,metafile:true,plugins:[{name:'unused-editor',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}));build.onLoad({filter:/.*/,namespace:'unopened'},()=>({contents:"export default class NoWorker { constructor(){throw Error('unexpected worker')} }"}))}}],stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fs.readFileSync(mock,'utf8')},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(dir,'surfaces.js')})
 assert(!Object.keys(build.metafile.inputs).some(k=>k.startsWith('src/main/')))
 const browser=await local('puppeteer-core').launch({headless:true,executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking','--disable-default-apps','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  res.browser=await browser.version()
  const page=await browser.newPage()
  page.setDefaultTimeout(4000)
  await page.setViewport({width:1320,height:860})
  page.on('pageerror',e=>res.errors.push(String(e.message)))
  await page.setOfflineMode(true);await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(about:|data:|blob:)/.test(r.url()))r.continue().catch(()=>{});else{res.requests.push(r.resourceType());r.abort().catch(()=>{})}})
  await page.setContent('<!doctype html><html lang="zh"><meta charset=utf-8><body><div id=root></div></body></html>')
  await page.evaluate(()=>{for(const n of ['localStorage','sessionStorage']){const data=new Map();Object.defineProperty(window,n,{value:{getItem:k=>data.get(k)??null,setItem(k,v){data.set(k,String(v))},removeItem(k){data.delete(k)},clear(){data.clear()}}})}})
  await page.addStyleTag({content:build.outputFiles.find(f=>f.path.endsWith('.css')).text})
  await page.addScriptTag({content:build.outputFiles.find(f=>f.path.endsWith('.js')).text})
  const state=()=>page.evaluate(()=>({
    ms:Math.round(performance.now()-window.started),
    calls:window.reads.length,
    showMenu:Boolean(document.querySelector('.composer-context-menu')),
    restrictedWarning:Boolean(document.querySelector('[data-outbound-blocked="true"]')),
    hasRestrictedDoc:document.body.innerText.includes('交付检查清单.md'),
    draftChars:document.querySelector('[data-composer-autosize]')?.value?.length,
    sendDisabled:document.querySelector('button.composer-action')?.disabled,
    noSendsOrForbiddenCalls:window.forbidden.length===0
  }))
  await page.evaluate(()=>{
    window.started=performance.now()
    window.reads.push=function(record){return Array.prototype.push.call(this,{...record,ms:Math.round(performance.now()-window.started)})}
    window.mount({mode:'blocked',theme:'light',density:'comfortable',lang:'zh'})
  })
  await page.waitForSelector('.composer-context-menu')
  res.initial=await state()
  await sleep(1250)
  res.idle=await state()
  res.extraCallsWhileIdle=res.idle.calls-res.initial.calls
  res.changedAt=await page.evaluate(()=>{window.prepare();return Math.round(performance.now()-window.started)})
  await sleep(60)
  res.afterDraftChange=await state()
  await page.waitForSelector('[data-outbound-blocked="true"]')
  res.settled=await state()
  await sleep(580)
  res.stableArrays=await state()
  res.events=await page.evaluate(()=>window.reads)
  res.forbidden=await page.evaluate(()=>window.forbidden)
  await page.screenshot({path:path.join(dir,'settled.png')})
  assert.deepEqual(res.errors,[])
  assert.deepEqual(res.forbidden,[])
  assert.deepEqual(res.requests,[])
  assert(res.settled.restrictedWarning)
 }finally{await browser.close()}
 fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify(res,null,2)+'\n')
 console.log(JSON.stringify(res,null,2))
}
run().catch(e=>{console.error(e);process.exitCode=1})


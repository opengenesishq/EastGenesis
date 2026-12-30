'use strict'
// Controlled component experiment. Source read-only, candidate patch in memory only.
// Hold one frame and move focus before it is released. Never use credentials or submit a request.
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const pp=require('puppeteer-core'),{build}=require('esbuild')
const base=p.resolve(__dirname,'../..'),rel='src/renderer/src/components/ProviderQuickSetup.tsx'
const text=fs.readFileSync(p.join(base,rel),'utf8'),hash=x=>crypto.createHash('sha256').update(x).digest('hex')
const frozen=JSON.parse(fs.readFileSync(p.join(__dirname,'current/manifest.json'),'utf8'))
assert.equal(hash(text),frozen.files[rel])
const old=`    requestAnimationFrame(() => setupRef.current?.querySelector<HTMLInputElement>(next.requiresBaseUrl
      ? '[data-provider-quick-field="base-url"]' : '[data-provider-quick-field="api-key"]')?.focus())`
const proposal=`    const previousFocus = document.activeElement
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (active && active !== document.body && active !== previousFocus) return
      setupRef.current?.querySelector<HTMLInputElement>(next.requiresBaseUrl
        ? '[data-provider-quick-field="base-url"]' : '[data-provider-quick-field="api-key"]')?.focus()
    })`
assert.equal(text.split(old).length,2)
const amended=text.replace(old,proposal)
const out=p.resolve(process.argv[2])
fs.mkdirSync(out)
const report={scope:'Injected one-frame delay. Render real component and use controlled store only. Purely synthetic markers. No save on focus scenarios. Proposed code only in memory.',input:frozen.inputGroupDigest,source:rel,original:hash(text),proposal:hash(amended),cases:[],requests:[],errors:[]}
async function main(){
 const b=await pp.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  for(const [tag,src] of [['R2',text],['proposal',amended]]){
   let replacements=0
   const bundle=await build({absWorkingDir:base,entryPoints:['scripts/provider-quick-setup-ui-entry.tsx'],write:false,bundle:true,outfile:'probe.js',format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'},
    loader:{'.woff':'dataurl','.woff2':'dataurl','.png':'dataurl','.svg':'dataurl','.glb':'dataurl'},
    plugins:[{name:'component',setup(build){build.onLoad({filter:/ProviderQuickSetup\.tsx$/},args=>{assert.equal(p.resolve(args.path),p.join(base,rel));replacements++;return {contents:src,loader:'tsx'}})}}]})
   assert.equal(replacements,1)
   const page=await b.newPage()
   page.setDefaultTimeout(4500)
   await page.setOfflineMode(true)
   await page.setRequestInterception(true)
   page.on('request',q=>{if(/^(data|about|blob):/.test(q.url()))void q.continue();else{report.requests.push(q.resourceType());void q.abort()}})
   page.on('pageerror',e=>report.errors.push(e.name))
   await page.setViewport({width:1280,height:960})
   await page.setContent('<!doctype html><html lang="zh-CN"><body><button id="outside">outside</button><div id="root"></div></body></html>')
   await page.evaluate(()=>{for(const k of ['localStorage','sessionStorage']){const m=new Map();Object.defineProperty(window,k,{value:{getItem:key=>m.get(key)??null,setItem:(key,v)=>m.set(key,String(v)),removeItem:key=>m.delete(key),clear:()=>m.clear()}})}})
   await page.addStyleTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.css')).text})
   await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text})
   const checks=await page.evaluate(()=>window.runQuickSetupChecks())
   report[tag+'Checks']=checks
   for(const trial of ['default-address','default-key','early-key','early-other','stable-key']){
    await page.evaluate(()=>window.showQuickSetup('catalog'))
    const preset=trial==='default-key'?'openai':'custom'
    await page.evaluate(k=>{
      window.IS_REACT_ACT_ENVIRONMENT=false
      window.frameQueue=[]
      window.raf0=window.requestAnimationFrame
      window.requestAnimationFrame=f=>window.frameQueue.push(f)
      const button=document.querySelector('[data-provider-preset="'+k+'"]')
      button.focus();button.click()
    },preset)
    const api='[data-provider-quick-field="api-key"]',addr='[data-provider-quick-field="base-url"]'
    await page.waitForFunction(()=>!!document.querySelector('[data-provider-quick-field="api-key"]'),{polling:25})
    const release=async()=>page.evaluate(()=>{
     const queue=window.frameQueue;window.requestAnimationFrame=window.raf0
     for(const cb of queue)cb(performance.now())
     return queue.length
    })
    const typed=trial==='early-key'||trial==='stable-key'
    if(typed)await page.type(addr,'http://127.0.0.1:1')
    if(trial==='early-key'){await page.focus(api);await page.keyboard.type('part-a')}
    if(trial==='early-other')await page.focus('#outside')
    const frames=await release()
    if(trial==='stable-key'){await page.focus(api);await page.keyboard.type('part-a')}
    if(typed)await page.keyboard.type('-b')
    const obs=await page.evaluate(({api,addr,typed})=>{
     const a=document.querySelector(addr),t=document.querySelector(api),f=document.activeElement
     const focus=f===a?'address':f===t?'key':f.id==='outside'?'outside':'other'
     return {focus,correctAddress:typed?a?.value==='http://127.0.0.1:1':null,correctKey:typed?t?.value==='part-a-b':null,markerInAddress:!!a?.value.includes('-b')}
    },{api,addr,typed})
    await page.evaluate(()=>{window.IS_REACT_ACT_ENVIRONMENT=true})
    report.cases.push({tag,trial,frames,...obs})
    console.log(tag,trial,frames,obs.focus,obs.correctAddress,obs.correctKey,obs.markerInAddress)
   }
   await page.close()
  }
 }finally{await b.close();fs.writeFileSync(p.join(out,'focus.json'),JSON.stringify(report,null,2)+'\n')}
 assert(!report.requests.length&&!report.errors.length)
 for(const t of report.cases){
  assert(t.frames>0)
  const stale=t.tag==='R2'&&t.trial.startsWith('early-')
  const expected=stale||t.trial==='default-address'?'address':t.trial==='early-other'?'outside':'key'
  assert.equal(t.focus,expected)
  if(t.correctKey!=null){assert.equal(t.correctKey,!stale);assert.equal(t.correctAddress,!stale);assert.equal(t.markerInAddress,stale)}
 }
 assert.deepEqual(report.R2Checks,report.proposalChecks)
 assert.equal(hash(fs.readFileSync(p.join(base,rel))),report.original)
}
main().catch(e=>{console.error(e.message);process.exitCode=1})

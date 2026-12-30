'use strict'
// Additional, isolated fault probe. Never change the product or the existing test.
const fs=require('node:fs'), assert=require('node:assert/strict'), path=require('node:path'), cp=require('node:child_process')
const root=process.cwd()
assert(fs.existsSync('inputs.json') && !fs.existsSync('.git') && fs.existsSync('tmp'))
const script=fs.readFileSync('scripts/permission-restart-loopback-required.cjs','utf8')
const attach=function installFault(){
 const {ipcMain}=require('electron'),register=ipcMain.handle.bind(ipcMain)
 const handled=new Set(),waiters=new Set()
 const record=(type)=>fs.appendFileSync(path.join(process.env.TEMP,'fault.log'),type+'\n')
 ipcMain.handle=(name,handler)=>{
   if(name==='sessions:permission') return register(name,async (...args)=>{
     const id=args[0].sender.id
     if(!handled.has(id)&&args[3]===false){
       handled.add(id);waiters.add(id);record('deny-interrupted-before-dispatch')
       return {status:'session-changed'}
     }
     record(args[3]===false?'deny-forwarded':'unexpected-choice')
     return handler(...args)
   })
   if(name==='sessions:pendingPermissions')return register(name,async (...args)=>{
     const id=args[0].sender.id
     if(waiters.delete(id)){
       await new Promise(resolve=>setTimeout(resolve,process.env.EG_EARLY_RESYNC==='1'?900:1800))
       record('snapshot-unavailable')
       throw Error('intentional local read failure')
     }
     return handler(...args)
   })
   return register(name,handler)
 }
}
const check=async function observe(){
 result.stage='ui-state-checks'
 const states=async (name)=>Promise.all(pages.map(async (page,idx)=>{
   const selector='[data-permission-state="'+name+'"]'
   await page.waitForFunction(sel=>!!document.querySelector(sel),waiting,selector)
   const details=await page.$eval(selector,bar=>({mode:bar.getAttribute('data-permission-state'),busy:bar.getAttribute('aria-busy'),status:bar.querySelector('[role=status] span')?.innerText,buttons:[...bar.querySelectorAll('.permission-actions button')].map(b=>[b.innerText,b.disabled])}))
   if(name==='error'||name==='syncing'){
     assert.equal(details.busy,name==='syncing'?'true':'false')
     assert(details.status&&details.buttons.length>=2)
     assert(details.buttons.slice(-2).every(x=>x[1]))
   }
   fs.writeFileSync('states/'+name+'-'+idx+'.json',JSON.stringify(details))
   return details
 }))
 result.beforeFault=await states('pending')
 const denyButton='.permission-card .permission-actions button:last-child'
 await Promise.all(pages.map(p=>click(p,denyButton)))
 result.syncing=await states('syncing')
 result.syncError=await states('error')
 const trace=()=>fs.readFileSync(path.join(env.TEMP,'fault.log'),'utf8').trim().split(/\r?\n/)
 assert.equal(trace().filter(x=>x==='snapshot-unavailable').length,2)
 assert.equal(trace().filter(x=>x==='deny-interrupted-before-dispatch').length,2)
 if (process.argv[2]==='early') {
   result.stage='read-snapshot-before-receipt'
   await Promise.all(pages.map(p=>click(p,'.permission-sync button')))
   result.earlySync=await states('pending')
   assert(result.earlySync.every(s=>s.buttons.slice(-2).every(b=>b[1])))
   assert.equal(trace().length,4)
 }
 result.stage='wait-for-unknown-receipt'
 await Promise.all(pages.map(async page=>{
   await page.waitForFunction(()=>/核对待办|Check request/i.test(document.querySelector('.permission-actions button:first-child:not(:disabled)')?.innerText??''),waiting)
   const selector='.permission-actions button:first-child:not(:disabled)'
   assert.match(await page.$eval(selector,e=>e.innerText),/重新同步|核对待办|Retry|Check request/i)
   await click(page,selector)
 }))
 result.stage='waiting-after-recheck'
 assert.deepEqual(await read(pages,id,1),first)
 result.recheckTrace=trace()
 assert.equal(result.recheckTrace.length,4)
 assert.equal(result.posts.length,1)
 result.afterRecheck=await states('pending')
}
let extra=script.replace("require('./session-restart-loopback-required.cjs')","require('../scripts/session-restart-loopback-required.cjs')")
 .replace('if (process.versions.electron) desktop()', 'if (process.versions.electron) { ('+attach.toString()+')();desktop() }')
 .replace('const env = profileEnvironment(profile(), port)',"const env = profileEnvironment(profile(), port); if (process.argv[2]==='early') env.EG_EARLY_RESYNC='1'")
 .replace('instance = first.instance','instance = first.instance\n      await ('+check.toString()+')()')
 .replace('result.positions =', 'result.emptyCards=await Promise.all(pages.map(page=>page.evaluate(()=>document.querySelectorAll(".permission-card,.permission-sync").length)))\n      assert.deepEqual(result.emptyCards,[0,0])\n      result.positions =')
assert(extra.includes('result.syncError=')&&extra.includes('installFault()')&&extra.includes('result.emptyCards='))
fs.mkdirSync('states')
fs.writeFileSync('states/extra.cjs',extra,{flag:'wx'})
const child=cp.spawnSync(process.execPath,['states/extra.cjs',process.argv[2]||'wait'],{encoding:'utf8',env:{...process.env,TEMP:path.join(root,'tmp'),TMP:path.join(root,'tmp')},timeout:140000,windowsHide:true})
fs.writeFileSync('states/result.json',child.stdout,{flag:'wx'})
console.log(child.status,child.stdout.slice(-650),child.stderr.slice(-250))
process.exitCode=child.status??1

// Renderer -> real desktop preload API -> isolated in-memory transport ->
// real IPC handler and runtime -> renderer. No native window or device APIs.
import assert from 'node:assert/strict'
import { Module } from 'node:module'
import { basename,join,relative } from 'node:path'
import { mkdirSync,mkdtempSync,readFileSync,realpathSync,writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setPriority,constants } from 'node:os'

const root=fileURLToPath(new URL('../',import.meta.url))
const shell=realpathSync(process.env.EG_CHROME||'')
assert.match(basename(shell),/^chrome-headless-shell(?:\.exe)?$/i)
setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL)
const base=join(root,'tmp/r404')
mkdirSync(base,{recursive:true})
const run=mkdtempSync(join(base,'desktop-link-'))
const home=join(run,'home'),tmp=join(run,'tmp')
mkdirSync(home)
mkdirSync(tmp)
Object.assign(process.env,{HOME:home,USERPROFILE:home,LOCALAPPDATA:home,APPDATA:home,
  TMP:tmp,TEMP:tmp,TMPDIR:tmp,EG_CHROME:shell,GOMAXPROCS:'1',ELECTRON_OVERRIDE_DIST_PATH:tmp})
const {offlineRenderer}=await import('./fixtures/r404-offline-renderer.mjs')

// Import the project's fake window/bridge factory, without entering its CLI.
// The extra exports are local to this test process. Product files are unchanged.
const fixturePath=join(root,'scripts/desktop-takeover-required.cjs')
const sandbox=new Module(fixturePath)
sandbox.filename=fixturePath
sandbox.paths=Module._nodeModulePaths(join(root,'scripts'))
sandbox._compile(readFileSync(fixturePath,'utf8')+
  '\nObject.assign(module.exports,{createWindow,RecordingBridge})\n',fixturePath)
const {createWindow,RecordingBridge,preview,settings,provider,deferred,runtime,revoke}=sandbox.exports
const report={checks:[],transports:[],unexpected:[]}
let live
let delivery=Promise.resolve()
const realObservation={...preview,controls:[preview.controls[0],{...preview.controls[0],x:100,label:'Private second control',
  key:'F'.repeat(64),scope:'E'.repeat(64)}]}
RecordingBridge.prototype.checklistLocations=async function(_target,scopes){
  assert.deepEqual(scopes,[preview.controls[0].scope])
  return {states:['Off'],positions:[{row:2,column:1}]}
}
RecordingBridge.prototype.practiceState=async function(){
  const scenario=live
  scenario.practiceReads++
  return scenario.heldRead.promise
}
const allowed=new Set(['list','observe','release','checklist','checklist-poll','review-practice','start','stop','practice','stop-practice'])
const plugin={name:'in-memory-desktop-preload',setup(builder){
  builder.initialOptions.define['process.platform']='"win32"'
  builder.onResolve({filter:/^electron$/},()=>({path:'transport',namespace:'mock-ipc'}))
  builder.onLoad({filter:/.*/,namespace:'mock-ipc'},()=>({loader:'js',contents:[
    'const listeners=new Map()',
    'window.notify=(name,data)=>{for(const listener of listeners.get(name)??[])listener({},data)}',
    'export const ipcRenderer={',
    ' invoke: (...args)=>window.invokeDesktop(...args),',
    ' on: (name,fn)=>{const handlers=listeners.get(name)??new Set();handlers.add(fn);listeners.set(name,handlers)},',
    ' removeListener: (name,fn)=>listeners.get(name)?.delete(fn)',
    '}'
  ].join('\n')}))
}}
async function attach(page){
  await page.exposeFunction('invokeDesktop',async(channel,namespace,action,payload)=>{
    const scenario=live
    if(!scenario||channel!=='appFeatures:invoke'||namespace!=='desktop-assist'||!allowed.has(action)){
      report.unexpected.push(String(action))
      throw Error('Unexpected request')
    }
    scenario.calls.push(action)
    if(action==='start')scenario.request=payload
    const result=await scenario.ipc(action,payload)
    await delivery
    return result
  })
}
async function exercise([page]){
  const expect=selector=>page.waitForSelector(selector,{visible:true,timeout:5000})
  const activate=async(selector,button='Enter')=>{
    await expect(selector)
    await page.focus(selector)
    await page.keyboard.press(button)
  }
  const one=selector=>page.$eval(selector,node=>({disabled:node.disabled,checked:node.checked,text:node.innerText}))
  for(const language of ['zh','en'])for(const scenario of ['local stop','guide check','guide pause','takeover','approved step']){
    const check=(name,ok)=>{
      report.checks.push({language,scenario,name,ok:Boolean(ok)})
      assert(ok,language+' '+scenario+' '+name)
    }
    settings.language=language
    const f=live=createWindow()
    f.calls=[]
    f.practiceReads=0
    f.heldRead=deferred()
    f.read=async()=>realObservation
    f.point=async()=>({x:1,y:2,width:20,height:25,visible:true})
    const prior=f.owner.send
    f.owner.send=(name,payload)=>{
      prior(name,payload)
      delivery=delivery.then(()=>page.evaluate((name,data)=>window.notify(name,data),name,payload))
    }
    try {
      await page.evaluate((language,provider)=>window.link.mount(language,provider),language,provider)
      await activate('[data-desktop-target]')
      await activate('[data-assist-mode="local"]:enabled')
      await activate('[data-goal-ref="1.1"] input','Space')
      await activate('[data-checklist-start]:enabled')
      await expect('[data-checklist-state="watching"]')
      check('practice reads one selected control with no model or write',!f.sent&&!f.writes&&f.reads.length===1&&f.reads[0].image)
      if(scenario==='local stop'){
        await activate('[data-checklist-stop]')
        await expect('[data-checklist-state="cancelled"]')
        check('stopped locally before handoff',!f.meta&&!f.sent&&!f.writes&&f.calls.includes('release'))
        continue
      }
      const mode=scenario.startsWith('guide')?'guide':'assist'
      await activate('[data-review-step="'+mode+'"]:enabled')
      await expect('[data-practice-review]')
      const instruction=(await one('[data-practice-request]')).text
      check('fresh one-step review has no other control or draft',
        !/Private second control|Private unrelated draft/.test((await one('[data-practice-review]')).text)&&
        !f.sent&&!f.writes&&f.reads.length===2&&!f.reads[1].image)
      check('no implicit consent',(await one('[data-assist-start]')).disabled&&!(await one('[data-assist-review]')).checked)
      await activate('[data-assist-review]','Space')
      await activate('[data-assist-start]:enabled')
      await expect('[data-assist-phase="running"]')
      const id=f.meta.id
      const request=runtime.desktopRequest(id)
      check('one admitted request to the selected mode',f.sent===1 && f.meta.desktopAssistMode===mode &&
        f.request.instruction===instruction && f.request.sharedRefs.join()==='1.1' &&
        f.reads.length===3 && !f.reads[2].image && (await page.evaluate(()=>window.link.state())).active===id)
      check('scoped prompt contains no unselected source',request?.prompt.includes('Local check')&&
        !/Private second control|Private unrelated draft|data:image/.test(request.prompt))
      const tool=mode==='guide'?'gui_point':'gui_click'
      const input={ref:'1.1'}
      const {approval}=runtime.inspectDesktopCall(f.meta,f.run,tool,input)
      runtime.waitingForDesktopApproval(id,f.run,approval)
      await delivery
      await expect('[data-assist-phase="waiting"]')
      check('pending approval performs no action',!f.writes&&approval.ref==='1.1')
      // A test authorization callback stands in for the user's decision.
      const operate=(token='approved',ref='1.1')=>runtime.runDesktopCall(f.meta,f.run,tool,{ref},token,undefined,()=>true)
      if(scenario==='takeover'){
        await activate('[data-assist-take-over]')
        await expect('[data-assist-phase="stopped"]')
        await assert.rejects(operate())
        check('takeover blocks late approval',f.interrupts===1&&f.writes===0&&!runtime.desktopTools(id)?.length)
      }else if(scenario==='guide pause'){
        const pending=deferred()
        f.point=()=>pending.promise
        const observed=f.shown
        const result=operate()
        await delivery
        await expect('[data-assist-phase="executing"]')
        runtime.stopDesktopTurn(id)
        pending.resolve({x:1,y:1,width:10,height:10,visible:true})
        check('pause rejects late highlight',!(await result).ok&&f.shown===observed&&!f.writes)
        await delivery
        await expect('[data-assist-phase="stopped"]')
      }else{
        check('approved step confirms readback',(await operate()).ok)
        await delivery
        await expect(mode==='guide'?'[data-assist-phase="pointed"]':'[data-assist-phase="acted"]')
        check('only the selected step can run',f.writes===(mode==='assist'?1:0))
        await assert.rejects(operate('another',mode==='assist'?'2.1':'1.1'))
        check('distinct duplicate blocked',f.writes===(mode==='assist'?1:0))
      }
      runtime.endDesktopTurn(id,f.run)
      await delivery
      await expect('[data-assist-return]')
      if(scenario==='guide check'){
        await activate('[data-start-practice]')
        await expect('[data-practice-state="watching"]')
        await activate('[data-stop-practice]')
        await expect('[data-practice-state="cancelled"]')
        f.heldRead.resolve('On')
        await delivery
        check('subsequent observation cannot reopen a stopped practice',
          f.practiceReads===1&&f.calls.filter(x=>x==='stop-practice').length===1&&!f.writes&&
          (await page.evaluate(()=>window.link.state())).practice==='cancelled')
      }
      check('one message only and no pre-authorized replay',f.sent===1&&!runtime.canSendDesktopTurn(f.meta,f.messageId))
      revoke()
      await delivery
      await page.waitForSelector('[data-assist-return]',{hidden:true,timeout:3000})
      check('permission withdrawal removes reentry',!(await page.$('[data-assist-return]')))
    } finally {
      f.heldRead.resolve('Off')
      if(f.meta)runtime.endDesktopTurn(f.meta.id)
      revoke()
      await delivery
      await page.evaluate(()=>window.link.unmount())
      report.transports.push({language,scenario,calls:f.calls,reads:f.reads.length,writes:f.writes,sends:f.sent})
    }
  }
}
console.log('Evidence',relative(root,run))
try {
  report.environment=await offlineRenderer({entry:join(root,'scripts/fixtures/r404-desktop-link.jsx'),
    plugins:[plugin],attach},exercise)
  assert.deepEqual(report.unexpected,[])
  console.log(JSON.stringify({passed:report.checks.length,total:report.checks.length,...report.environment,failed:[]}))
} catch(error) {
  report.failure=String(error?.message).slice(0,300)
  throw error
} finally {
  writeFileSync(join(run,'result.json'),JSON.stringify(report,null,2),{flag:'wx'})
}

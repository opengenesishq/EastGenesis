'use strict'
// Scripted loopback, isolated Windows Forms target. Only the fixture's Off
// checkbox can ever be approved. The fixture generates all window changes.
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {setTimeout:pause}=require('node:timers/promises')
const {desktop,profileEnvironment,listen,withDesktop,click,element}=require('./session-restart-loopback-required.cjs')
const {fixtureProvider,boot,start,collect,allow,deny,wait}=require('./desktop-assist-loopback-required.cjs')
const {openHandoff}=require('./desktop-practice-visit.cjs')
const {openFixture}=require('./desktop-assist-fixture.cjs')
const {WindowsAssistBridge}=require('tsx/cjs/api').require('../src/main/desktop-assist/windows-bridge.ts',__filename)
const modes=['assist','guide','reject','other','type','blockguide','batch','repeat','before','during','review','cancel']
const protocols=['chat','responses','anthropic']
const save=(dir,name,data)=>fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(data,null,2)+'\n')

async function exercise(page,fixture,mode,dir,result,change){
  const guide=mode==='guide'||mode==='blockguide'
  await openHandoff(page,fixture,result,guide?'guide':'assist',mode==='assist'?dir:null,
    {consent:mode!=='cancel',voice:false})
  if(mode==='cancel'){
    await click(page,'[data-assist-cancel]')
    await page.waitForFunction(()=>!document.querySelector('[data-practice-review]'),wait)
    assert.deepEqual(fixture.received,['ready'])
    assert.equal(result.posts.length,0)
    assert.equal((await page.evaluate(()=>window.agentDesk.listSessions())).length,0)
    return
  }
  if(mode==='review'){
    await click(page,'[data-assist-back]')
    await element(page,'[data-desktop-target]')
    assert(!await page.$('[data-assist-review]'))
    await click(page,'[data-assist-cancel]')
    assert.equal(result.posts.length,0)
    assert.deepEqual(fixture.received,['ready'])
    return
  }
  if(mode==='before'){
    await change()
    await click(page,'[data-assist-start]')
    await element(page,'.da-footer-status[role=alert]')
    assert.equal(result.posts.length,0)
    assert.deepEqual(fixture.received,['ready','toggled|True'])
    assert.equal(await page.$eval('[data-assist-review]',n=>n.checked),false)
    return
  }
  const id=await start(page,result)
  result.stage='permissions'
  const needs=['assist','guide','reject','repeat','during'].includes(mode)
  const deadline=performance.now()+28000
  const seen=new Set()
  while(true){
    if(performance.now()>deadline)throw Error('Settlement timeout')
    const entry=await page.evaluate(async id=>({
      pending:(await window.agentDesk.getPermissionSnapshot(id)).pending,
      ended:window.desktopUpdates.some(e=>['ended','stopped'].includes(e.phase))&&
        (await window.agentDesk.listSessions()).some(s=>s.id===id&&['idle','error','closed'].includes(s.status))
    }),id)
    if(entry.ended)break
    const q=entry.pending[0]
    if(!q||seen.has(q.requestId)||!await page.$(allow)){await pause(90);continue}
    const safe=needs&&!seen.size&&entry.pending.length===1&&q.toolName===(guide?'gui_point':'gui_click')&&
      q.decisionReason.includes(fixture.title)&&q.decisionReason.includes('“Offline copy”')&&
      !q.guiGrantScope&&!q.toolGrantScope&&q.input.ref==='1.3'&&Object.keys(q.input).length===1
    seen.add(q.requestId)
    if(!safe){await click(page,deny);throw Error('Unexpected request refused')}
    assert.deepEqual(fixture.received,['ready'])
    if(mode==='during')await change()
    result.approvals.push({operation:q.toolName,allowed:mode!=='reject'})
    await click(page,mode==='reject'?deny:allow)
  }
  result.stage='verify'
  await collect(page,id,result)
  const terminal=await page.evaluate(async id=>{
    const event=(await window.agentDesk.getTranscript(id)).map(e=>e.event).findLast(e=>e.kind==='turn-result')
    return {subtype:event?.subtype,failed:event?.isError,proof:event?.desktopReceipt,
      misleading:/Provider:|接收方发生变化|模型请求失败/.test(event?.resultText||'')}
  },id)
  result.terminal=terminal
  assert.equal(result.evidence.pending,0)
  assert.equal(result.evidence.requests.length,Number(needs))
  assert.equal(result.approvals.length,Number(needs))
  assert(!terminal.misleading)
  assert(terminal.proof&&!JSON.stringify(terminal.proof).includes('Offline copy'))
  const steps=terminal.proof.steps.map(s=>s.outcome)
  assert.equal(result.posts[0].controls,1)
  assert.equal(result.posts[0].readback,'Off')
  assert(result.posts[0].selected)
  for(const p of result.posts){
    assert(p.single&&!p.auth&&!p.privateData)
    assert.deepEqual(p.tools,[guide?'gui_point':'gui_click','gui_list_windows'])
  }
  assert.deepEqual(fixture.received,['assist','during','repeat'].includes(mode)?['ready','toggled|True']:['ready'])
  assert.equal(result.posts.length,['assist','guide','repeat'].includes(mode)?2:1)
  if(mode==='assist'){
    assert.deepEqual(steps,['toggle'])
    assert.equal(result.posts[1].readback,'On')
    assert(!terminal.failed)
  }else if(mode==='guide'){
    assert(result.posts[1].shown)
    assert(steps.length===1&&['diagram','shown'].includes(steps[0]))
    assert(!terminal.failed)
  }else{
    assert(terminal.failed)
    if(mode==='reject'){
      assert.equal(terminal.subtype,'cancelled')
      assert.equal(result.evidence.status,'idle')
      assert.deepEqual(steps,['declined'])
    }else if(mode==='repeat'){
      assert.equal(result.posts[1].readback,'On')
      assert.deepEqual(steps,['toggle','blocked'])
    }else if(mode==='during'){
      assert(steps.length===1&&['unconfirmed','blocked','cancelled'].includes(steps[0]))
      result.externalFixtureChanges=1
    }else assert.deepEqual(steps,['blocked'])
  }
  if(['assist','reject','during'].includes(mode))await page.screenshot({path:path.join(dir,'result.png')})
}

async function one(root,protocol,mode){
  const key=protocol+'-'+mode
  const dir=path.join(root,key)
  fs.mkdirSync(dir,{recursive:true})
  const startTime=performance.now()
  const result={mode,protocol,key,stage:'start',posts:[],unexpected:0,approvals:[],exits:[]}
  const model='local-handoff-simulation'
  const sample=protocol==='anthropic'?randomUUID():undefined
  const server=fixtureProvider(result,'relay-'+mode,model,protocol,sample)
  const port=await listen(server)
  let fixture,bridge
  try{
    fixture=await openFixture({audit:true,checklist:true})
    const change=async()=>{
      bridge=new WindowsAssistBridge()
      const target=(await bridge.list()).find(c=>c.pid===fixture.pid&&c.title===fixture.title)
      assert(target)
      const view=await bridge.observe(target,false)
      const chosen=view.controls.find(c=>c.label==='Offline copy')
      assert.equal(chosen.state,'Off')
      assert.equal((await bridge.act(target,view.version,chosen.key,'toggle')).verified,'toggle')
    }
    const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-step-')),port)
    fs.mkdirSync(path.join(env.USERPROFILE,'.caogen'))
    fs.writeFileSync(path.join(env.USERPROFILE,'.caogen','rules.md'),'TEST_PERSONAL_RULE_NEVER_SHARE')
    env.EG_DESK_RENDER='1'
    env.EG_SILENT_TEST='1'
    env.EG_RULE_MARKER='1'
    await withDesktop(env,result,async(_browser,page)=>{
      await boot(page,port,model,protocol,sample)
      await exercise(page,fixture,mode,dir,result,change)
    },__filename)
    assert.deepEqual(result.exits,[0])
    assert.equal(result.unexpected,0)
    result.stage='passed'
  }catch(error){
    result.error=String(error.message).slice(0,236)
    result.line=String(error.stack).match(/desktop-practice-relay-loopback-required.cjs:(\d+)/)?.[1]
    process.exitCode=1
  }finally{
    bridge?.close()
    fixture?.close()
    server.closeAllConnections()
    server.close()
    delete result.windows
    result.ms=Math.round(performance.now()-startTime)
    save(dir,'result',result)
  }
  return {key,stage:result.stage,requests:result.posts.length,approvals:result.approvals.length,
    outcomes:result.terminal?.proof?.steps.map(s=>s.outcome),error:result.error,line:result.line,ms:result.ms}
}
async function main(){
  const dir=path.resolve(process.argv[2]||path.join('test-results','practice-relay',String(Date.now())))
  fs.mkdirSync(dir,{recursive:true})
  const picked=process.argv.slice(3)
  const all=protocols.flatMap(protocol=>modes.filter(mode=>protocol==='chat'||!['before','cancel','review'].includes(mode)).map(mode=>protocol+'-'+mode))
  const keys=picked.length?picked:all
  assert(keys.every(key=>all.includes(key)))
  const rows=[]
  for(const key of keys){
    const row=await one(dir,...key.split('-'))
    rows.push(row)
    console.log(JSON.stringify(row))
    save(dir,'summary',rows)
  }
  console.log(JSON.stringify({passed:rows.filter(r=>r.stage==='passed').length,total:rows.length}))
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename){
  // Positive control for the privacy check. The synthetic user rule really
  // is present at the path this isolated process would otherwise include.
  assert.equal(process.env.EG_RULE_MARKER,'1')
  assert.equal(path.resolve(os.homedir()),path.resolve(process.env.USERPROFILE))
  assert.equal(fs.readFileSync(path.join(os.homedir(),'.caogen','rules.md'),'utf8'),'TEST_PERSONAL_RULE_NEVER_SHARE')
  desktop({showAssistIndicators:true})
}else if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1})

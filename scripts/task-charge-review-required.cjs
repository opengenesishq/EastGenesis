'use strict'
// Offline: a real ledger and real main-process IPC handlers. Windows, dialogs,
// authority and time are controlled fixtures. Nothing leaves the temporary root.
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const { Module } = require('node:module')
const { Socket } = require('node:net')
require('tsx/cjs')
const root = mkdtempSync(join(tmpdir(),'eg-charge-proof-'))
let network = 0
global.fetch = Socket.prototype.connect = () => { network++; throw Error('Network disabled') }
const handlers = new Map()
const sender = {}, frame = {}, shell = { sender, senderFrame:frame }
const meta = { id:'owned-session', sdkSessionId:'sdk-one', createdAt:Date.now()-100000, costUsd:0,
  providerId:'local', workspaceId:'workspace', goalId:'linked', workItemId:'work', status:'idle' }
const session = { meta, pendingPermissions: () => runtime.pending }
const win = { isDestroyed: () => runtime.closed }
const defaults = () => ({ role:'main', trusted:true, own:meta.id, pending:[], closed:false, session, win, confirm:0,
  ready:true, root, dialogs:[], locale:'zh' })
let runtime=defaults()
const original = Module._load
Module._load = function (name,...args) {
  if(name==='electron')return {
    app:{getPath:()=>runtime.root,isPackaged:false}, ipcMain:{handle:(channel,handler)=>handlers.set(channel,handler)},
    BrowserWindow:{fromWebContents:contents=>contents===sender?runtime.win:null},
    dialog:{showMessageBox:async(w,detail)=>{
      assert.equal(w,runtime.win);runtime.dialogs.push(detail)
      return {response: typeof runtime.confirm==='function'?await runtime.confirm():runtime.confirm}
    }}
  }
  if(name==='../desktop-window-registry')return {desktopWindowRole:()=>runtime.role}
  if(name==='../task-window')return {taskSessionForWindow:()=>runtime.own}
  if(name==='../sessionManager')return {sessionManager:{get:id=>id===meta.id?runtime.session:undefined,list:()=>[meta]}}
  if(name==='../settings')return {getSettings:()=>({language:runtime.locale})}
  if(name==='../history')return {listHistory:()=>[]}
  if(name==='../budget/task-budget-projection')return {readTaskBudget:()=>({state:runtime.ready?'ready':'unavailable',
    goal:{id:meta.goalId,projectId:meta.workspaceId}, workItemId:meta.workItemId})}
  if(name==='./session-ready-handler')return {sessionReadyHandler:f=>f}
  if(name==='./workflow-ledger-handlers')return {assertTrustedWorkflowLedgerSender:event=>{ if(!runtime.trusted||event!==shell)throw Error('untrusted') }}
  return original.call(this,name,...args)
}
const store = require('../src/main/budget/request-budget-store.ts')
const { reviewedAmount } = require('../src/shared/task-charge-types.ts')
require('../src/main/ipc/task-charge-handlers.ts').registerTaskChargeIpc()
Module._load=original
const owner = { projectId:meta.workspaceId, goalId:meta.goalId, workItemId:meta.workItemId, createdAt:meta.createdAt }
const scope = { sessionId:meta.id,sdkSessionId:meta.sdkSessionId,sessionTextCostUsd:0,monthlyTextSpentUsd:0,
  observedSessions:[],aggregateBudgetIds:['goal:workspace:linked'],taskOwner:owner }
const source = join(root,'request-budget-reservations.json')
const before = () => readFileSync(source,'utf8')
const sha = t => createHash('sha256').update(t).digest('hex')
const charge = (id,kind='model',model='compact') => {
  store.reserveRequestBudget({rootDir:root,id,kind,providerId:'internal-provider-identifier',model,estimatedUsd:.6,scope})
  store.settleRequestBudget({rootDir:root,id,status:'unknown',observedUsd:.23})
}
const list = (id=meta.id) => handlers.get('taskCharges:list')(shell,id)
const month = () => handlers.get('taskCharges:month')(shell)
const confirm = (input,id=meta.id) => handlers.get('taskCharges:confirm')(shell,id,input)
const form = (tag='fixture-line-A',amount='0.43') => ({token:list().rows.find(row=>!row.receipt).token,
  referenceHash:sha(tag),amount})
let passed=0
async function check(name,body) {
  const originalMeta={...meta}
  runtime=defaults()
  shell.senderFrame=frame
  try { await body(); console.log('PASS '+name); passed++ }
  finally {
    for (const key of Object.keys(meta)) if (!Object.hasOwn(originalMeta,key)) delete meta[key]
    Object.assign(meta,originalMeta)
    runtime=defaults()
    shell.senderFrame=frame
  }
}
async function unchanged(input,expected) {
  const original=before()
  assert.equal(await confirm(input),expected)
  assert.equal(before(),original)
}
async function run(){
  charge('request-opaque-01','model','https://untrusted.invalid/private')
  charge('request-opaque-02','media')
  const input=form()
  await check('projected rows reveal no raw request, provider, secret, or statement line',()=>{
    const data=list()
    assert.equal(data.pending,2)
    assert.equal(data.rows[0].model,'')
    assert.match(data.rows[0].requestCode,/^[a-f0-9]{12}$/)
    assert.equal(new Set(data.rows.map(r=>r.requestCode)).size,2)
    assert.doesNotMatch(JSON.stringify(data),/request-opaque|internal-provider|untrusted|private|fixture-line-A/)
    assert.deepEqual(month().providers,[{providerId:'',usd:1.2}])
    assert.equal(month().unknownCount,2)
  })
  await check('malformed amount, unsupported precision and extra fields never open a dialog',async()=>{
    for(const amount of ['',true,1,'1e-3','-0','00','+0.1',' 1','1.','1,92','0.0000000001','9000000.000000001','9999999.99','NaN','Infinity']){
      assert.equal(reviewedAmount(amount),undefined)
      await unchanged({...input,amount},'invalid')
    }
    for(const invalid of [{...input,root},{...input,token:'x'},{...input,referenceHash:'no'},{...input,referenceHash:'X'.repeat(64)}, {}, [], null])
      await unchanged(invalid,'invalid')
    assert.equal(runtime.dialogs.length,0)
    assert.equal(reviewedAmount('0.000000001'),1e-9)
    assert.equal(reviewedAmount('0'),0)
  })
  await check('untrusted and wrong-task windows cannot inspect or confirm',async()=>{
    runtime.trusted=false
    assert.throws(list);await unchanged(input,'unavailable')
    assert.deepEqual(month(),{state:'unavailable'})
    runtime.trusted=true
    for(const role of ['hud','settings','task']){
      runtime.role=role;runtime.own='another'
      assert.throws(list);await unchanged(input,'unavailable');assert.deepEqual(month(),{state:'unavailable'})
    }
    runtime.own=meta.id
    assert.equal(list().pending,2)
    assert.equal(await confirm(input,'someone-else'),'unavailable')
    assert.equal(runtime.dialogs.length,0)
  })
  await check('rebound work item, Goal, workspace, SDK id or creation time does not inherit a charge',async()=>{
    for(const key of ['workItemId','goalId','workspaceId','sdkSessionId','createdAt']){
      const old=meta[key];meta[key]=key==='createdAt'?old+1:'other'
      assert.equal(list().pending,0)
      await unchanged(input,'stale')
      meta[key]=old
    }
    assert.equal(runtime.dialogs.length,0)
  })
  await check('running, pending permission, invalid budget and desktop session cannot record',async()=>{
    meta.status='running';await unchanged(input,'busy')
    meta.status='idle';runtime.pending=[{}];await unchanged(input,'busy')
    runtime.pending=[];runtime.ready=false;await unchanged(input,'unavailable')
    runtime.ready=true;meta.desktopAssistMode='guide';await unchanged(input,'unavailable')
    assert.equal(runtime.dialogs.length,0)
  })
  await check('dialog cancellation is default, rechecked, localized, and non-billable',async()=>{
    for(const language of ['zh','en']){
      runtime.locale=language
      await unchanged(input,'dismissed')
      const dialog=runtime.dialogs.at(-1)
      assert.equal(dialog.defaultId,0);assert.equal(dialog.cancelId,0)
      assert(dialog.detail.includes(list().rows[0].requestCode))
      assert(dialog.detail.includes(input.referenceHash.slice(0,12)))
      assert(!dialog.detail.includes(input.referenceHash))
      assert.match(dialog.message,/USD 0\.43/)
    }
  })
  for(const [name,change] of Object.entries({
    'closed window':()=>{runtime.closed=true},
    'new frame':()=>{shell.senderFrame={}},
    'another window':()=>{runtime.win={...win}},
    'new user-data directory':()=>{runtime.root=join(root,'another')},
    'new session object':()=>{runtime.session={...session}},
    'different work item':()=>{meta.workItemId='new'},
    'late approval':()=>{runtime.pending=[{}]},
    'active session':()=>{meta.status='running'}
  }))await check('confirmation loses authority on '+name,async()=>{
    runtime.confirm=()=>{change();return 1}
    await unchanged(input,'stale')
  })
  await check('confirmation expires, including sleep or a clock rollback',async()=>{
    const now=Date.now
    try {
      for(const offset of [120001,-1000]){
        runtime.confirm=()=>{Date.now=()=>now()+offset;return 1}
        await unchanged(input,'stale')
        Date.now=now
      }
    } finally { Date.now=now }
  })
  await check('two windows cannot confirm concurrently',async()=>{
    let release
    runtime.confirm=()=>new Promise(resolve=>{release=resolve})
    const first=confirm(input)
    assert.equal(typeof release,'function')
    await unchanged(input,'busy')
    assert.equal(runtime.dialogs.length,1)
    release(0);assert.equal(await first,'dismissed')
  })
  await check('a late update invalidates the token, not the stable request code',async()=>{
    const old=list().rows[0]
    runtime.confirm=()=>{
      store.settleRequestBudget({rootDir:root,id:'request-opaque-01',status:'unknown',observedUsd:.29})
      return 1
    }
    assert.equal(await confirm(input),'stale')
    assert.equal(list().rows[0].requestCode,old.requestCode)
    assert.notEqual(list().rows[0].token,old.token)
    assert.equal(list().pending,2)
    assert.equal(list().rows[0].observed,.29)
  })
  await check('a zero charge is final and its reference cannot be reused',async()=>{
    runtime.confirm=1;runtime.role='task'
    const row=form('zero-on-invoice','0')
    assert.equal(await confirm(row),'recorded')
    assert.equal(list().pending,1)
    const receipt=list().rows.find(r=>r.receipt)
    assert.equal(receipt.receipt.usd,0)
    assert.equal(receipt.observed,.29)
    assert.equal(receipt.receipt.referenceTag,row.referenceHash.slice(0,12))
    assert(!before().includes('zero-on-invoice'))
    await unchanged({...row,amount:'1'},'stale')
    await unchanged(form('zero-on-invoice','0.17'),'duplicate')
    assert.throws(()=>store.settleRequestBudget({rootDir:root,id:'request-opaque-01',status:'settled',actualUsd:1}))
    assert.throws(()=>store.settleRequestBudget({rootDir:root,id:'request-opaque-01',status:'released'}))
  })
  await check('smallest accepted charge survives a read and two orphan checks',async()=>{
    runtime.confirm=1
    assert.equal(await confirm(form('micro','0.000000001')),'recorded')
    assert.equal(store.recoverInterruptedRequestBudgets(root),0)
    assert.equal(store.recoverInterruptedRequestBudgets(root),0)
    assert.equal(list().pending,0);assert.equal(list().reviewed,2)
    assert.equal(month().accountedUsd,1e-9)
    assert.equal(month().unknownCount,0)
    assert.equal(month().mediaUsd,1e-9)
  })
  await check('concurrent provider receipt wins before confirmation commits',async()=>{
    charge('provider-price')
    runtime.confirm=()=>{store.settleRequestBudget({rootDir:root,id:'provider-price',status:'settled',actualUsd:.35});return 1}
    assert.equal(await confirm(form('old-statement')),'stale')
    assert.equal(list().pending,0)
    assert.equal(list().reviewed,2)
    assert.equal(month().textUsd,.35)
  })
  await check('ambiguous session history is withheld',async()=>{
    charge('shared-id')
    const doc=JSON.parse(before());doc.sessions[0].sessionIds.push('other-local-id')
    const copy=mkdtempSync(join(root,'alias-'))
    writeFileSync(join(copy,'request-budget-reservations.json'),JSON.stringify(doc))
    runtime.root=copy
    assert.equal(list().rows.length,0)
    await unchanged(input,'stale')
  })
  await check('invalid or duplicate ledger entries fail closed and errors are masked',async()=>{
    for(const corrupt of [
      doc=>{doc.reservations[1].operatorReceipt.referenceHash=doc.reservations[0].operatorReceipt.referenceHash},
      doc=>{doc.reservations[0].operatorReceipt.reviewedAt=-1},
      doc=>{doc.reservations[0].taskOwnerDigest='forged'},
      doc=>{doc.reservations[0].actualUsd=-.2},
      doc=>{doc.reservations[0].status='unknown'},
      doc=>{doc.reservations[0].kind=['model']},
      doc=>{doc.reservations[0].status=['settled']},
      doc=>{doc.reservations[0].createdAt=1e99},
      doc=>{doc.reservations[0].sessionKey='other'},
      doc=>{doc.reservations.push(doc.reservations[0])}
    ]){
      const doc=JSON.parse(before());corrupt(doc)
      const dir=mkdtempSync(join(root,'bad-')), file=join(dir,'request-budget-reservations.json')
      const data=JSON.stringify(doc);writeFileSync(file,data)
      runtime.root=dir
      assert.throws(list,/Task charge details unavailable/)
      assert.deepEqual(month(),{state:'unavailable'})
      await unchanged(input,'unavailable')
      assert.equal(readFileSync(file,'utf8'),data)
    }
  })
  assert.equal(network,0)
  console.log('Local receipt review '+passed+'/'+passed+' passed. Simulated dialogs. No network calls.')
}
run().catch(error=>{console.error(error);process.exitCode=1})

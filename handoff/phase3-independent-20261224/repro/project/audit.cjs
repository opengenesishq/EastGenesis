// Real audit serialization and native responses. The grant provider, effects and fault cases are synthetic.
'use strict'
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const { deepStrictEqual } = require('node:assert')
const root = process.cwd()
const local = createRequire(path.join(root, 'package.json'))
const { buildSync } = local('esbuild')
const { transformSync } = local('esbuild')
function loadFile(name, deps = {}) {
  const code = transformSync(readFileSync(name,'utf8'),{loader:'ts',format:'cjs',target:'node24'}).code
  const current = {exports:{}}
  new Function('module','exports','require',code)(current, current.exports, id => deps[id] ?? {})
  return current.exports
}
const fs=local('node:fs')
const temp=fs.mkdtempSync(path.join(local('node:os').tmpdir(),'eg-audit-'))
const app=path.join(temp,'app-profile')
const privateData=local('node:crypto').randomUUID()
const marker='test-only-'+local('node:crypto').randomUUID()
const bundle=buildSync({entryPoints:['src/main/permission/audit-log.ts'],platform:'node',target:'node24',format:'cjs',bundle:true,packages:'external',write:false}).outputFiles[0].text
const mod={exports:{}}
new Function('require','module','exports','__filename','__dirname',bundle)(local,mod,mod.exports,path.join(root,'audit.cjs'),root)
const log=mod.exports
log.configurePermissionAuditUserDataRoot(app)
async function main(){
  const reason=loadFile('src/main/native-tool-denial-reason.ts')
  const none=()=>undefined
  const failGrant=()=>{throw Error('synthetic failure, token='+privateData)}
  let cancelFails=false
  const {NativeToolRuntime}=loadFile('src/main/native-tool-runtime.ts',{
    'node:crypto':local('node:crypto'),'./native-tool-denial-reason':reason,
    './permission/permission-manager':{
      GUI_TEMPORARY_GRANT_MESSAGE:'temporary-gui',TOOL_TEMPORARY_GRANT_MESSAGE:'temporary-tool',
      grantTemporaryGuiAutomation:failGrant,grantTemporaryToolCapability:failGrant,
      temporaryGuiGrantScopeLabel:none,temporaryToolGrantScopeLabel:none
    },
    './permission/tool-capabilities':{classifyToolCapabilities:()=>[]},
    './permission/audit-log':log,
    './task/effect-runtime':{cancelEffectExecution:async()=>{if(cancelFails)throw Error('test ledger failure')}}
  })
  const cases=[]
  for(const strategy of ['execute','plan']){
    const cwd=path.join(temp,strategy);fs.mkdirSync(cwd)
    const out=strategy==='execute'?path.join(cwd,'.caogen','audit.log'):path.join(app,'task-audit','fixture.jsonl')
    const read=()=>fs.existsSync(out)?fs.readFileSync(out,'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse):[]
    for(const test of ['deny','allow','temporary-tool','temporary-gui','interrupt','change','ledger']){
      const events=[],before=read().length
      const runtime=new NativeToolRuntime({id:'fixture',cwd,taskStrategy:strategy},e=>events.push(e))
      const pending=runtime.requestToolPermission(test==='temporary-gui'?'gui_click':'write_file',{path:'demo.txt',content:marker},'unit')
      const info=runtime.pendingPermissions()[0]
      const grant=test.startsWith('temporary-')
      if(test==='interrupt')runtime.rejectAllPending('synthetic stopped')
      else if(test==='change')runtime.rejectAllPending('synthetic changed','authorization-lost')
      else runtime.respondPermission(info.requestId,test==='allow'||grant,grant?test:undefined)
      runtime.respondPermission(info.requestId,test!=='allow')
      const decision=await pending
      cancelFails=test==='ledger'
      const result=decision.allow?undefined:await runtime.settlePermissionDenial({id:'fixture-effect'},decision)
      const resolutions=events.filter(e=>e.kind==='permission-resolved')
      const records=read().slice(before)
      const row=records[0]||{}
      if((test==='deny'||grant||test==='allow')&&!records.length)throw Error('missing positive audit sample')
      const ids=Object.fromEntries(['sessionId','runId','toolUseId','requestId','executionId','effectId'].map(k=>[k,!!row[k]]))
      cases.push({strategy,test,auditEntries:records.length,approvalEvents:resolutions.length,
        behavior:resolutions[0]?.behavior,decisionAllowed:decision.allow,
        classifiedAs:decision.allow?null:reason.classifyDenialReason(decision),decisionReason:decision.reasonKind??null,
        auditUserDecision:row.userDecision??null,auditFinalDecision:row.finalDecision??null,
        reasonInEvent:resolutions[0]?.reasonKind??null,reasonInAudit:row.reasonKind??null,
        reasonInSettlement:result?.reasonKind??null,effectStatus:result?.effectStatus??null,ids,
        requestMatches:records.length>0?info.requestId===row.requestId:null,
        sensitiveInputAbsent:records.length>0?!JSON.stringify(records).includes(marker):null,
        syntheticErrorDetailRedacted:grant?(!JSON.stringify(records).includes(privateData)&&row.message?.includes('[REDACTED]')):null})
    }
  }
  const sink=path.join(temp,'unwritable');fs.writeFileSync(sink,'synthetic occupied path')
  let threw=false, result
  try{result=log.writeSessionAuditLog({id:'unit',taskStrategy:'execute',cwd:sink},{toolName:'write_file',action:'deny',source:'user'})}catch{threw=true}
  const failure={threw,returnsSignal:result!==undefined,fileCreated:fs.existsSync(path.join(sink,'.caogen','audit.log'))}
  const output={scope:'Direct permission handler, simulated effects and errors. Real temporary JSONL. No actual tool execution or model.',cases,
    bareDenial:reason.classifyDenialReason({allow:false}),planChangedProject:fs.existsSync(path.join(temp,'plan','.caogen')),
    auditWriteFailure:failure}
  console.log(JSON.stringify(output,null,2))
  process.exitCode=cases.some(c=>c.approvalEvents!==1||c.sensitiveInputAbsent===false||c.syntheticErrorDetailRedacted===false||!c.decisionAllowed&&(!c.reasonInEvent||!c.reasonInSettlement))||(!failure.returnsSignal&&!threw)?1:0
}
main().catch(e=>{console.error(e);process.exitCode=2})


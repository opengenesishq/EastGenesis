'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const hash=n=>require('node:crypto').createHash('sha256').update(fs.readFileSync(n)).digest('hex')
const load=relative=>JSON.parse(fs.readFileSync(path.join(__dirname,relative),'utf8'))
const base=load('frozen.json'),cases=['run-one','run-two','run-three']
if(process.argv[2]){
 const frozen=fs.realpathSync(process.argv[2])
 for(const [key,value] of Object.entries(base.sha256))assert.equal(hash(path.join(frozen,key)),value,key)
}
assert.equal(Object.keys(base.sha256).filter(k=>k.startsWith('out/')).length,180)
const trials=[]
for(const name of cases){
 const meta=load(name+'/isolation.json'),inputs=load(name+'/manifest.json')
 const report=load(name+'/save-kill/save.json'),summary=load(name+'/summary.json')
 assert.equal(meta.code,0)
 assert.equal(inputs.platform,'win32')
 assert.deepEqual(inputs.cases,['save-kill'])
 assert.equal(meta.verifiedFiles,Object.keys(base.sha256).length+1)
 assert.deepEqual(Object.keys(meta.changedFixtures).sort(),[
  'scripts/chat-revision-interrupted-loopback-required.cjs','scripts/guard.cjs','scripts/provider-first-save-restart-loopback-required.cjs','scripts/session-restart-loopback-required.cjs'
 ])
 for(const [k,v] of Object.entries(inputs.sha256))assert.equal(v,meta.changedFixtures[k]||base.sha256[k],k)
 for(const k of Object.keys(base.sha256).filter(k=>k.startsWith('out/main/')))assert.equal(base.sha256[k],inputs.sha256[k],k)
 const {initial,restart}=meta.initialAndRestart
 for(const events of [initial,restart]){
   const expected=events===initial?['guard','profile','lock','helper','ready']:['guard','profile','lock','ready']
   assert.deepEqual(events.slice(0,expected.length).map(e=>e.kind),expected)
   const [guard,profile,lock]=events
   assert(guard.ready===false&&guard.mainUserDataArg===false&&guard.appDataRedirected&&guard.homeRedirected&&guard.logsRedirected&&guard.crashDumpsRedirected&&guard.isolatedRoots===11)
   assert(profile.setByProduct&&profile.userDataMatches&&profile.sessionDataMatches)
   assert(lock.owned&&lock.beforeReady)
   const ready=events.find(row=>row.kind==='ready')
   assert(ready.profileMatches&&!ready.mainUserDataArg&&!ready.packaged)
 }
 assert.equal(initial[0].initialEmpty,true)
 const helper=initial[3]
 assert(helper.ownProfile&&helper.delegatedByProduct&&helper.helperUserDataArg&&helper.beforeReady&&helper.exitCode===0&&!helper.timeout)
 assert.equal(restart.length,4)
 assert.equal(initial.length,8)
 if(name==='run-one')assert(initial.slice(5).every(r=>r.kind==='external-blocked'))
 else{
    assert(initial.slice(5).every(r=>r.kind==='blocked'&&r.local&&r.transport==='node'))
    assert.deepEqual(initial.slice(5).map(r=>r.candidate).sort(),['lm-studio','ollama','vllm'])
 }
 assert.deepEqual([summary.passed,summary.total],[1,1])
 assert(report.passed&&report.stage==='complete'&&report.mode==='save-kill')
 assert.equal(report.interruption.signal,'SIGKILL')
 assert.deepEqual(report.exits,[0])
 assert.deepEqual(report.gaps,[])
 for(const r of [report.connection.saved,report.connection.restarted]){
   assert(r.sameConnection&&r.recordCount===1&&r.ready&&r.credentialSelectable&&r.credentialStorage==='encrypted'&&r.keyCount===1&&r.keyStorage==='encrypted'&&r.keyAvailable&&!r.keyBlockedCode&&!r.credentialBlockedCode)
 }
 assert.deepEqual([report.beforeRestart,report.onRestart,report.pending,report.unexpected],[0,0,0,0])
 assert.deepEqual(report.requests.map(r=>r.target),['keep','replace'])
 assert.deepEqual(report.requests.map(r=>r.seen),['100000000','111000000'])
 assert(report.requests.every(r=>r.authMatches&&r.expected&&r.status===200&&r.stream&&r.previous==='none'&&!r.privateInputSent))
 assert.deepEqual(report.dialogue.turns,['ok','ok'])
 assert(report.dialogue.same&&report.dialogue.status==='idle'&&report.dialogue.readback==='111100000'&&report.dialogue.visible===report.dialogue.readback)
 assert.deepEqual(report.afterRestart.map(r=>r.status),['succeeded','succeeded'])
 trials.push({name,helperMs:helper.elapsedMs,firstReadyMs:initial[4].elapsedMs,restartReadyMs:restart[3].elapsedMs,
   beforeExplicitSend:report.onRestart,explicitPosts:report.requests.length,unexpected:report.unexpected,
   firstLaunchBlockedSocketAttempts:initial.length-5,classified:name!=='run-one',restartBlockedSocketAttempts:restart.length-4})
}
assert.deepEqual(load('run-two/isolation.json').changedFixtures,load('run-three/isolation.json').changedFixtures)
console.log(JSON.stringify({node:load('run-one/manifest.json').node,electron:load('run-one/manifest.json').electron,
 platform:'win32',packaged:false,runs:trials.length,passed:trials.length,
 mainLaunches:trials.length*2,helperLaunches:trials.length,publicSampleOnlyInHelper:true,
 frozenInputs:Object.keys(base.sha256).length,outFiles:base.outCount,explicitModelPosts:trials.reduce((n,t)=>n+t.explicitPosts,0),
 automaticModelPosts:0,unexpectedModelPosts:0,unclassifiedDeniedSockets:3,localDiscoveryDeniedSockets:6,trials},null,2))

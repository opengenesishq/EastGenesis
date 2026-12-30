'use strict'
// Read only one pointer to a known synthetic, disposable fixture. Emit no
// message bodies, provider details, credentials, file contents or local paths.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const assert=require('node:assert/strict')
const {hash}=require('./score.cjs')
const {spec,names,fixture}=require('./fixture.cjs')
const lock=require('./freeze.cjs')()
const label='live-a02-r401'
const file=name=>fs.readFileSync(path.join(__dirname,label,name))
const row=JSON.parse(file('results.json').toString())
const monitor=JSON.parse(file('observer.json').toString())
assert.equal(monitor.result,hash(file('results.json')))
assert.equal(row.fingerprint['out/main/desktop.js'],require('./r401-build.json').desktop)
assert.deepEqual(row.lock,lock)
assert.equal(row.posts.length,10)
assert.equal(row.posts.length,monitor.observed.length)
assert.equal(row.modelPromptDigest,hash(spec.prompt))
const baseline=fixture('before')
function check(dir) {
  const real=fs.realpathSync(dir)
  const relative=path.relative(fs.realpathSync(os.tmpdir()),real)
  assert(/^eg-blind-[a-zA-Z0-9]{6}[\\/]CAOGEN_USER_DATA_DIR[\\/]transcripts$/.test(relative))
  const logs=fs.readdirSync(real).filter(n=>n.endsWith('.jsonl'))
  assert.equal(logs.length,1)
  const transcript=path.join(real,logs[0])
  const stat=fs.lstatSync(transcript)
  assert(stat.isFile()&&stat.nlink===1&&stat.size<2e6)
  const events=fs.readFileSync(transcript,'utf8').trim().split('\n').map(line=>JSON.parse(line).event)
  assert.equal(events.filter(e=>e.kind==='user-message'&&e.text===spec.prompt).length,1)
  const hooks=events.filter(e=>e.kind==='hook-event')
  const out=hooks.filter(e=>e.event==='outbound-response').map(e=>e.outboundResponse)
  assert.equal(out.length,row.posts.length)
  const compressed=hooks.filter(e=>/compress|summary|replay/i.test(e.event)&&e.event!=='confirmed-tool-replay-indexed')
  const calls=out.map((o,i)=>{
    const post=row.posts[i],observed=monitor.observed[i]
    assert(o.bodyDigest==='sha256:'+post.promptDigest)
    assert(o.bodyBytes===post.bytes&&o.status===post.status&&o.phase==='turn')
    assert(observed.max_tokens===1400&&observed.done&&observed.invalid===0)
    const [input,output]=observed.tokens
    return {step:i+1,bytes:post.bytes,ms:post.ms,historyAbsent:o.history==='none',
      digestMatches:true,input,output,cap:observed.max_tokens,tools:post.tools.length,finish:observed.finish}
  })
  const reads=events.filter(e=>e.kind==='tool-result'&&e.content.startsWith('{')).map(e=>JSON.parse(e.content))
  assert.equal(reads.length,names.length*2)
  const readChecks=reads.map((r,i)=>{
    const n=Math.floor(i/2),file=names[n],after=Boolean(i%2)
    assert(file===r.source&&typeof r.material==='string'&&r.page===undefined&&r.pages===undefined)
    assert(hash(r.material)===(after?row.rejectedFormat[n].digest:hash(baseline[file])))
    return {step:3*n+(after?3:1),chars:r.material.length,full:true,hashMatches:true}
  })
  const turns=events.filter(e=>e.kind==='turn-result')
  assert.equal(turns.length,1)
  const usage=turns[0].usage
  assert.equal(usage.input+usage.cacheRead,calls.reduce((n,c)=>n+c.input,0))
  assert.equal(usage.output,calls.reduce((n,c)=>n+c.output,0))
  const windows=events.filter(e=>e.kind==='meta'&&e.meta.contextWindowTokens).map(e=>e.meta.contextWindowTokens)
  assert(windows.length>0&&windows.every(n=>n===16384))
  const httpMs=calls.reduce((n,c)=>n+c.ms,0)
  return {label,lock,script:hash(fs.readFileSync(__filename)),result:monitor.result,monitor:hash(file('observer.json')),
    scope:'Fresh, synthetic, same-task retry. No evidence of message loss in tool results. Bodies were not stored by the observer. Digest equality does not establish model attention or token-level retention.',
    promptMatches:true,compressionOrReplayEvents:compressed.length,readChecks,calls,
    window:16384,peakInput:Math.max(...calls.map(c=>c.input)),peakByteGuardWithReserve:Math.max(...calls.map(c=>c.cap+c.bytes)),
    usage:{input:usage.input,output:usage.output,cacheRead:usage.cacheRead},httpMs,
    firstCallMs:calls[0].ms,firstCallShare:Math.round(1000*calls[0].ms/httpMs)/1000}
}
const dest=path.join(__dirname,'r401-context.json')
if(process.argv[2]==='create'){
  const dir=path.join(os.tmpdir(),'eg-blind-2Y2CGj','CAOGEN_USER_DATA_DIR','transcripts')
  fs.writeFileSync(dest,JSON.stringify(check(dir),null,2)+'\n',{flag:'wx'})
}
const report=JSON.parse(fs.readFileSync(dest,'utf8'))
assert.equal(report.script,hash(fs.readFileSync(__filename)))
assert.equal(report.result,monitor.result)
assert.equal(report.monitor,hash(file('observer.json')))
assert.equal(report.readChecks.length,6)
assert.equal(report.compressionOrReplayEvents,0)
assert(report.peakByteGuardWithReserve<report.window)
for(const [i,c] of report.calls.entries()){
  assert.deepEqual([c.input,c.output],monitor.observed[i].tokens)
  assert.equal(c.ms,row.posts[i].ms)
  assert.equal(c.bytes,row.posts[i].bytes)
}
console.log({verified:report.readChecks.length,calls:report.calls.length,window:report.window,
  maxInput:report.peakInput,maxGuard:report.peakByteGuardWithReserve,httpMs:report.httpMs,firstShare:report.firstCallShare})

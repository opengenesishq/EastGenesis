'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {hash}=require('./score.cjs')
const {spec,names,fixture}=require('./fixture.cjs')
const [tag,root]=process.argv.slice(2)
assert(/^[a-z0-9-]+$/.test(tag))
const base=path.join(__dirname,'retest-'+tag)
const read=file=>fs.readFileSync(path.join(base,file))
const sum=file=>hash(read(file))
const json=file=>JSON.parse(read(file).toString('utf8'))
const row=json('live/results.json'),monitor=json('live/observer.json')
const reportFile='read-context.json'
const checks=json('checks.json')
assert.equal(sum('live/results.json'),monitor.result)
assert.equal(checks.retry.result,monitor.result)
assert.equal(sum('live/observer.json'),checks.retry.observer)
assert.equal(row.modelPromptDigest,hash(spec.prompt))
if(root){
  assert(/^eg-blind-[A-Za-z0-9]{6}$/.test(root))
  const temp=fs.realpathSync(os.tmpdir())
  const home=fs.realpathSync(path.join(temp,root))
  assert.equal(path.relative(temp,home),root)
  const started=fs.statSync(home).birthtimeMs
  assert(started>=Date.parse(row.startedAt)&&started<=Date.parse(row.finishedAt))
  const dir=path.join(home,'CAOGEN_USER_DATA_DIR','transcripts')
  const logs=fs.readdirSync(dir).filter(f=>/^openai-[a-f0-9-]+\.jsonl$/.test(f))
  assert.equal(logs.length,1)
  const bytes=fs.readFileSync(path.join(dir,logs[0]))
  const events=bytes.toString('utf8').trim().split('\n').map(line=>JSON.parse(line).event)
  assert.deepEqual(events.filter(e=>e.kind==='user-message').map(e=>hash(e.text)),[hash(spec.objective),hash(spec.prompt)])
  const hooks=events.filter(e=>e.kind==='hook-event')
  const outbound=hooks.filter(e=>e.event==='outbound-response').map(e=>e.outboundResponse)
  assert.equal(outbound.length,row.posts.length)
  const traffic=outbound.map((o,i)=>{
    const request=row.posts[i],obs=monitor.observed[i]
    assert.equal(o.bodyDigest,'sha256:'+request.promptDigest)
    assert(o.bodyBytes===request.bytes&&o.status===request.status&&o.phase==='turn')
    return {bytes:o.bodyBytes,match:true,input:obs.tokens[0],output:obs.tokens[1],cap:obs.max_tokens}
  })
  const results=events.filter(e=>e.kind==='tool-result')
  assert.equal(results.length,row.turn.actions.length)
  const first=new Set(),baseline=fixture('before'),reads=[]
  for(const [i,[tool,name]] of row.turn.actions.entries()) {
    if(tool!=='read_file')continue
    const page=JSON.parse(results[i].content),index=names.indexOf(name),initial=!first.has(name)
    const expected=initial?hash(baseline[name]):(row.after?.hashes[name]??row.rejectedFormat[index].digest)
    assert(page.source===name&&page.pages===undefined&&hash(page.material)===expected)
    const signature=page.currentFunction?.parameters
    if(signature)assert.deepEqual(signature,spec.files[index].args)
    if(!initial)assert(!page.currentFunction)
    reads.push({step:i+1,file:name,initial,full:true,match:true,signatureCount:signature?.length??0})
    first.add(name)
  }
  const usage=events.find(e=>e.kind==='turn-result').usage
  const report={script:hash(fs.readFileSync(__filename)),result:monitor.result,monitor:checks.retry.observer,
    scope:'Only synthetic app events and loopback digests. Neither model attention nor exact field inclusion in each body follows from matching digests.',
    transcript:hash(bytes),reads,traffic,compressed:hooks.filter(e=>/compress|summary|replay/i.test(e.event)&&e.event!=='confirmed-tool-replay-indexed').length,
    peakInput:Math.max(...traffic.map(r=>r.input)),peakBytesPlusCap:Math.max(...traffic.map(r=>r.bytes+r.cap)),
    usageMatches:usage.input+usage.cacheRead===traffic.reduce((n,r)=>n+r.input,0)&&usage.output===traffic.reduce((n,r)=>n+r.output,0)}
  fs.writeFileSync(path.join(base,reportFile),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
}
const data=json(reportFile)
assert.equal(data.script,hash(fs.readFileSync(__filename)))
assert.equal(data.result,monitor.result)
assert.equal(data.monitor,checks.retry.observer)
assert.equal(data.traffic.length,row.posts.length)
assert(data.traffic.every((r,i)=>r.match&&r.input===monitor.observed[i].tokens[0]&&r.bytes===row.posts[i].bytes))
assert(data.reads.every(r=>r.match&&r.full&&row.turn.actions[r.step-1][1]===r.file))
console.log({tag,reads:data.reads.map(r=>r.signatureCount),requests:data.traffic.length,compressed:data.compressed,
  peakInput:data.peakInput,peakBytesPlusCap:data.peakBytesPlusCap,usageMatches:data.usageMatches})

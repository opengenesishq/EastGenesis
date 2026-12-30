'use strict'
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict')
const [base, lane, mode] = process.argv.slice(2)
assert([undefined,'seal'].includes(mode))
const root = fs.realpathSync(base)
assert([['suite-b','live-first'],['retest-r403','live']].some(([p,l])=>root===path.join(__dirname,p)&&l===lane))
const target = fs.realpathSync(path.join(root, lane))
assert.equal(target,path.join(root,lane))
const {spec, names, fixture} = require(path.join(root,'fixture.cjs'))
const {hash} = require(path.join(root,'score.cjs'))
const bytes = file=>fs.readFileSync(path.join(target,file))
const read = file=>JSON.parse(bytes(file).toString('utf8'))
const digest = file=>hash(bytes(file))
const data = read('results.json'), observer = read('observer.json')
assert(data.mode==='live'&&data.modelPromptDigest===hash(spec.prompt))
assert.equal(observer.result,digest('results.json'))
assert.equal(observer.observed.length,data.posts.length)
const name = 'tool-checks.json'
const origin = {observer:digest('observer.json'),results:digest('results.json'),script:hash(fs.readFileSync(__filename))}
function collect(){
  const tmp=fs.realpathSync(os.tmpdir())
  const options=fs.readdirSync(tmp).filter(f=>/^eg-blind-[a-zA-Z0-9]{6}$/.test(f)).filter(f=>{
    const s=fs.lstatSync(path.join(tmp,f))
    return s.isDirectory() && s.birthtimeMs>=Date.parse(data.startedAt)&&s.birthtimeMs<=Date.parse(data.finishedAt)
  })
  assert.equal(options.length,1)
  const dir=path.join(tmp,options[0],'CAOGEN_USER_DATA_DIR','transcripts')
  assert.equal(fs.realpathSync(dir),dir)
  const logs=fs.readdirSync(dir)
  assert.equal(logs.length,1)
  assert(/^openai-[a-f0-9-]+\.jsonl$/.test(logs[0]))
  const content=fs.readFileSync(path.join(dir,logs[0]))
  const events=content.toString('utf8').trim().split('\n').map(l=>JSON.parse(l).event)
  assert.deepEqual(events.filter(e=>e.kind==='user-message').map(e=>hash(e.text)),[hash(spec.objective),hash(spec.prompt)])
  const calls = events.filter(e=>e.kind==='assistant-message').flatMap(e=>e.blocks).filter(b=>b.type==='tool_use')
  const results=events.filter(e=>e.kind==='tool-result')
  const out=events.filter(e=>e.kind==='hook-event'&&e.event==='outbound-response').map(e=>e.outboundResponse)
  const changes=events.filter(e=>e.kind==='hook-event'&&/summary|compress/i.test(e.event))
  assert.equal(out.length, data.posts.length)
  assert(out.every((e,i)=>e.bodyDigest==='sha256:'+data.posts[i].promptDigest&&e.bodyBytes===data.posts[i].bytes&&e.status===data.posts[i].status))
  assert.deepEqual(calls.map(b=>[b.name,b.input.path||b.input.file_path]),data.turn.actions)
  assert.equal(calls.length,results.length)
  const initial=fixture('before'),seen=new Set(),saved=new Set(),verified=new Set()
  const actions=calls.map((b,i)=>{
    const r=results[i], f=b.input.path||b.input.file_path
    assert.equal(b.id,r.toolUseId)
    const j=names.indexOf(f)
    assert(j>=0)
    const info={step:i+1,file:j+1,tool:b.name,error:Boolean(r.isError),confirmed:r.effectStatus==='confirmed',allowed:r.permissionOutcome?.finalDecision==='allowed'}
    if(b.name==='search_replace'){
      const replacement=b.input.replacements?.[0]?.new_str
      if(info.confirmed)saved.add(f)
      if(typeof replacement==='string')info.proposal=hash(replacement)
      if(info.error)info.failure=r.content.includes('形参')?'parameter':r.content.includes('单行')?'shape':'other'
      return info
    }
    if(info.error)return info
    assert.equal(b.name,'read_file')
    const page=JSON.parse(r.content)
    assert.equal(page.source,f)
    info.full=page.pages===undefined
    info.input=!seen.has(f)
    info.signature=page.currentFunction?.parameters?.length??0
    if(page.currentFunction)assert.deepEqual(page.currentFunction.parameters,spec.files[j].args)
    if(page.fileProgress){
      info.prior=page.fileProgress.verified
      assert.deepEqual(page.fileProgress,{current:j+1,total:names.length,verified:verified.size})
    }
    info.digest=hash(page.material)
    if(info.input){
      assert.equal(info.digest,hash(initial[f]))
      seen.add(f)
    }else if(saved.has(f)){
      const expected=data.after?.hashes?.[f]??data.rejectedFormat?.[j]?.digest
      assert.equal(info.digest,expected)
      if(data.turn.readbacks[j])verified.add(f)
    }
    return info
  })
  return {...origin,logDigest:hash(content),actions,requests:out.length,bodyDigestsMatched:true,
    peakInput:Math.max(...observer.observed.map(s=>s.tokens[0])),compressionEvents:changes.length,
    confirmed:saved.size,verified:verified.size,errors:actions.filter(r=>r.error).length}
}
const report=mode==='seal'?collect():read(name)
for(const [k,v] of Object.entries(origin))assert.equal(report[k],v)
assert.equal(report.requests,data.posts.length)
assert.equal(report.confirmed,data.turn.confirmed)
assert.equal(report.verified,data.turn.readbacks.filter(Boolean).length)
assert.equal(report.errors,data.turn.failures)
assert.deepEqual(report.actions.map(r=>[r.tool,names[r.file-1]]),data.turn.actions)
assert.equal(report.peakInput,Math.max(...observer.observed.map(s=>s.tokens[0])))
assert(report.bodyDigestsMatched && /^[a-f0-9]{64}$/.test(report.logDigest))
assert.equal(report.errors,report.actions.filter(r=>r.error).length)
const inputs=new Set(),writes=new Set(),verified=new Set()
for(const [i,r] of report.actions.entries()) {
  const f=names[r.file-1]
  assert.equal(r.step,i+1)
  assert(f)
  if(r.tool==='search_replace'){
    if(r.confirmed)writes.add(f)
    continue
  }
  if(r.error)continue
  assert.equal(r.tool,'read_file')
  assert.equal(r.input,!inputs.has(f))
  if(r.prior!==undefined)assert.equal(r.prior,verified.size)
  if(r.signature)assert.equal(r.signature,spec.files[r.file-1].args.length)
  if(r.input) {
    inputs.add(f)
    assert.equal(r.digest,hash(fixture('before')[f]))
  } else if(writes.has(f)) {
    assert.equal(r.digest,data.after?.hashes?.[f]??data.rejectedFormat?.[r.file-1]?.digest)
    if(data.turn.readbacks[r.file-1])verified.add(f)
  }
}
assert.equal(writes.size,report.confirmed)
assert.equal(verified.size,report.verified)
if(mode==='seal') fs.writeFileSync(path.join(target,name),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log({requests:report.requests,peakInput:report.peakInput,verified:report.verified,confirmed:report.confirmed,errors:report.errors,signals:report.actions.filter(r=>r.input).map(r=>[r.signature,r.prior]),compressed:report.compressionEvents})


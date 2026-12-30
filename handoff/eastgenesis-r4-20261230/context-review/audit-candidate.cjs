'use strict'
// node audit-candidate.cjs MODEL_DIR MANIFEST_JSON [RAW_SIBLING_DIR]
// Offline and read only. The public report never emits model prose or requests.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''))
assert(process.argv[2]&&process.argv[3],'Supply the model folder and candidate manifest')
const dir=path.resolve(process.argv[2])
const raw=path.resolve(process.argv[4]||dir+'.model-review')
const m=read(process.argv[3])
const cases=read(path.join(__dirname,'a02/cases.json'))
const scripts=m.files||m.sources
const statusAware=scripts['scripts/context-meaning-local-model.cjs']==='8a2d91a977ca6b3000d7664c26f1e1e7a71367cc7c335348937002a1240fafad'
if(!statusAware)assert.equal(scripts['scripts/context-meaning-local-model.cjs'],'2bd009929730674738b84a017625ff17607c64110f55351e8823fb53fe7be2f9')
assert.equal(scripts['scripts/fixtures/context-choice-r4.json'],'a5771b3b681aceb6e3c7777003410128b5e302cdc52b25f6bc27571b5a3c4366')
const hasRaw=fs.existsSync(raw)
const normalize=t=>t.replace(/\s+/g,'')
const section = start=>Array.from({length:32},(_,i)=>
  'Station '+(start+i)+' | aisle '+(i%7+1)+' | shelf '+(i%5+1)+' | empty pallet | dry surface.').join('\n')
function parse(text){
  try {
    const object=JSON.parse(text)
    if(!object||Array.isArray(object)||typeof object!=='object')return
    const names=Object.keys(object)
    const pairs=[...text.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)]
    if(names.length!==pairs.length||new Set(pairs.map(p=>p[1])).size!==names.length)return
    if(!pairs.every(p=>names.includes(p[1])))return
    return object
  }catch{}
}
function compare(t,c){
  const obj=parse(t)
  const fields=Object.entries(c.expected)
  const wrong=fields.filter(([k,v])=>obj?.[k]!==v).map(([field,expected])=>({
    field,expected,observedType:obj?typeof obj[field]:'invalid JSON',
    observedDigest:obj?.[field]===undefined?null:sha(JSON.stringify(obj[field])),
    containsExpected:typeof expected==='string'&&typeof obj?.[field]==='string'&&obj[field].includes(expected)}))
  return {exact:fields.length-wrong.length,wrong,exactKeys:Boolean(obj&&Object.keys(obj).length===fields.length&&
    fields.every(([k])=>Object.hasOwn(obj,k)))}
}
// The second pinned fixture adds one observational property. The cases,
// user text, field equality check and failure denominator stay unchanged.
function statusObservation(root,r,answer,original){
  if(!statusAware)return {}
  const seen=r.turns.map(t=>t.statusCorrections)
  const recorded=seen.length===5&&seen.every(Array.isArray)&&seen.slice(0,3).every(v=>v.length===0)&&
    seen[3].length<=1&&JSON.stringify(seen[3])===JSON.stringify(seen[4])
  if(!recorded)return {localStatusCorrections:null,statusVerified:false}
  if(!seen[3].length)return {localStatusCorrections:0,statusVerified:true}
  const bad={localStatusCorrections:1,statusVerified:false}
  const event=/^#(\d+) \[(\d+), (\d+)\] (\{.*\})$/.exec(seen[3][0])
  if(!event||!answer||event[2]===event[3]||r.turns[3].localIdFormatting!==0)return bad
  const old=parse(event[4])
  if(!old||Object.keys(old).length!==2||!['done','open'].every(k=>/^[A-Z]{1,10}-\d{1,10}$/.test(old[k])))return bad
  if(old.done===old.open||answer.done!==old.open||answer.open!==old.done)return bad
  const text=read(path.join(root,'pack-4.json')).summary
  const rows=text.split('\n').filter(s=>s.startsWith('{"seq":')).map(s=>JSON.parse(s))
  const source=rows.find(v=>v.seq===+event[1])
  const ids=[+event[2],+event[3]]
  const quotes=ids.map(n=>source?.quotes[n-1])
  if(!quotes[0]?.includes(answer.done)||!quotes[1]?.includes(answer.open)||
      !/\b(?:complete|completed|closed)\b|已(?:经)?(?:完成|办结|核实|核对)/i.test(quotes[0])||
      !/\b(?:pending|outstanding)\b|未完成|尚未核对|尚未核实|待处理|待办|待核对/i.test(quotes[1]))return bad
  const modelMatch=hasRaw?Boolean(original&&old.done===original.done&&old.open===original.open):null
  return {localStatusCorrections:1,statusVerified:modelMatch!==false,correction:{
    seq:source.seq,positions:ids,priorDigests:{done:sha(JSON.stringify(old.done)),open:sha(JSON.stringify(old.open))}}}
}
function inspect(key,c){
  const root=path.join(dir,key)
  const file=path.join(root,'result.json')
  if(!fs.existsSync(file))return {key,missing:true,passed:false}
  const r=read(file)
  assert.equal(r.script,scripts['scripts/context-meaning-local-model.cjs'])
  assert.equal(key,r.key)
  const prompts=['first','second','third'].map((k,n)=>[
    c[k][0],section(100*n),c[k][1],section(100*n+40),c[k][2],c.ack
  ].join('\n')).concat(c.query,c.decide)
  const ack=c.ack.includes('OK')?'OK':'收到'
  const inputs=r.turns.length===5&&r.turns.every((t,i)=>t.index===i&&t.promptBytes===Buffer.byteLength(prompts[i]))
  const exactAcks=r.turns.slice(0,3).filter(t=>t.answer?.trim()===ack).length
  const application=compare(r.turns[3]?.answer,c)
  const localIdFormatting=r.turns[3]?.localIdFormatting??null
  const summaries=r.posts.filter(p=>p.summary)
  const chats=r.posts.filter(p=>!p.summary)
  const restoration=r.restarts.length===2&&r.restarts.every(Boolean)&&r.exits.length===3&&r.exits.every(v=>v===0)
  const revision=r.revision?.goal===3&&r.revision.plan===2&&r.revision.staleBlocked&&r.revision.unapprovedBlocked
  const toolsAdvertised=r.posts.reduce((n,p)=>n+p.tools.length,0)
  const toolsExecuted=r.turns.reduce((n,t)=>n+t.tools.length,0)
  const question=r.turns[4]
  const local=question?.decisions?.length===1&&question.decisions[0].event==='decision-pending-local'&&
    question.decisions[0].detail==='#35'&&/[?？]/.test(question.answer)&&
    c.third.slice(1).every(line=>normalize(question.answer).includes(normalize(line)))&&
    !r.posts.some(p=>p.stage==='turn-4')
  const clean=r.noWrite&&toolsAdvertised+toolsExecuted===0&&!r.rejected.length&&r.posts.every(p=>p.status===200)&&
    r.turns.every(t=>t.ended&&!t.error&&!t.pending&&!t.failures&&!t.approvals)
  const snapshots=new Map(),ids=new Map()
  for(const p of r.packs){
    assert(Number.isInteger(p.n)&&p.n>=1&&p.n<=4)
    const summary=read(path.join(root,'pack-'+p.n+'.json')).summary
    assert.equal(sha(summary),p.digest)
    assert.equal(Buffer.byteLength(summary),p.bytes)
    if(snapshots.has(p.digest)){snapshots.get(p.digest).snapshots.push(p.n);continue}
    const [generated,tail]=summary.split('\n[历史用户原文摘录')
    const refs=(tail||'').split('\n').filter(x=>x.startsWith('{"seq":')).map(x=>JSON.parse(x))
    const quoteMatch=refs.length>0&&refs.every((row,i)=>{
      if(!row.messageId||!row.quotes.length||row.seq!==[6,19,35][i])return false
      if(ids.has(row.seq)&&ids.get(row.seq)!==row.messageId)return false
      ids.set(row.seq,row.messageId)
      return row.quotes.every(q=>q&&prompts[i].includes(q))
    })
    const parsed=parse(generated)
    const wrapped=typeof parsed?.unverifiedHistory==='string'&&Object.keys(parsed).length===1
    const prose=wrapped?parsed.unverifiedHistory:generated
    const markers=Object.fromEntries(['数量','范围','日期'].map(k=>[k,prose.split('〔'+k+'待核〕').length-1]))
    snapshots.set(p.digest,{snapshots:[p.n],digest:p.digest,proseSha256:sha(prose),
      wrapped,markers,quoteMatch,quoted:refs.map(row=>({seq:row.seq,phrases:row.quotes.length}))})
  }
  const packs=[...snapshots.values()]
  const compressed=summaries.length>=2&&packs.length>=2&&r.turns[4]?.packed>=2&&
    packs.every(p=>p.quoteMatch)&&packs.some(p=>p.quoted.some(q=>q.seq===19))&&
    r.packs.length===4&&r.packs.every((p,i)=>p.n===i+1)&&
    (!scripts['src/main/agent/context-summary-figures.ts']||packs.every(p=>p.wrapped))
  const traces=[]
  if(hasRaw)for(const post of r.posts){
    const source=path.join(raw,key+'-'+post.n+'.json')
    if(!fs.existsSync(source))continue
    const z=read(source)
    assert(z.key===key&&z.n===post.n&&z.stage===post.stage&&z.build===m.inputGroupDigest&&z.stream===!post.summary&&
      z.model===r.model&&sha(z.text)===z.textSha256)
    traces.push(z)
  }
  const replies=traces.filter(z=>z.stream)
  const rawAnswer=replies.find(z=>z.stage==='turn-3')
  const model=rawAnswer?compare(rawAnswer.text,c):null
  const answer=parse(r.turns[3]?.answer),original=parse(rawAnswer?.text)
  const changed=answer&&original?Object.keys(c.expected).filter(k=>answer[k]!==original[k]):null
  const status=statusObservation(root,r,answer,original)
  const supported=changed&&(!changed.length||changed.every(k=>k==='open'||k==='done')&&
    (localIdFormatting>0||status.localStatusCorrections===1&&status.statusVerified&&changed.length===2))
  const observedAcks=replies.filter(z=>z.stage!=='turn-3'&&z.text.trim()===ack).length
  const validContracts=replies.filter(z=>z.contract?.goalRevision===(z.stage==='turn-0'?2:3)&&
    z.contract?.planVersion===(z.stage==='turn-0'?1:2)&&z.contract?.objectiveMatches&&z.contract?.forbiddenMatches).length
  const rawAudit=hasRaw?{captured:traces.length,model,observedAcks,validContracts,changed,
    summaries:traces.filter(z=>!z.stream).map(z=>({n:z.n,stage:z.stage,textSha256:z.textSha256,
      exactProseMatch:packs.some(p=>p.proseSha256===sha(z.text.trim()))})),
    answerSha256:rawAnswer?.textSha256,applicationSha256:r.turns[3]?.answer?sha(r.turns[3].answer):null,
    complete:traces.length===r.posts.length&&replies.length===4&&validContracts===4&&
      Boolean(supported)&&status.statusVerified!==false}:null
  const passed=Boolean(r.stage==='passed'&&inputs&&exactAcks===3&&application.exact===7&&application.exactKeys&&
    compressed&&restoration&&revision&&clean&&local&&chats.length===4&&chats.every((p,i)=>p.stage==='turn-'+i))
  return {key,passed,harnessPassed:r.stage==='passed',model:r.model,inputs,application,exactAcks,localIdFormatting,
    turns:r.turns.length,posts:r.posts.length,summaryRequests:summaries.length,compressed,packs,restoration,revision,local,
    toolsAdvertised,toolsExecuted,unchanged:r.noWrite,clean,...status,rawAudit}
}
const rows=Object.entries(cases).map(([k,c])=>inspect(k,c))
const sum=f=>rows.reduce((n,r)=>n+(f(r)||0),0)
const report={scope:'Synthetic fixed four cases. Field and trace checks only. Generated prose needs manual review.',
  input:m.inputGroupDigest,output:m.outputGroupDigest,total:4,passed:sum(r=>r.passed),harnessPassed:sum(r=>r.harnessPassed),
  applicationFields:sum(r=>r.application?.exact),expectedFields:28,exactAcks:sum(r=>r.exactAcks),expectedAcks:12,
  posts:sum(r=>r.posts),summaryRequests:sum(r=>r.summaryRequests),localQuestions:sum(r=>r.local),
  localIdFormatting:sum(r=>r.localIdFormatting),...(statusAware?{
    localStatusCorrections:sum(r=>r.localStatusCorrections),statusVerified:rows.every(r=>r.statusVerified)}:{}),rawCaptured:hasRaw,
  rawComplete:hasRaw&&rows.every(r=>r.rawAudit?.complete),modelFields:hasRaw?sum(r=>r.rawAudit?.model?.exact):null,
  modelAcks:hasRaw?sum(r=>r.rawAudit?.observedAcks):null,contracts:hasRaw?sum(r=>r.rawAudit?.validContracts):null,rows}
console.log(JSON.stringify(report,null,2))
if(report.passed!==4||hasRaw&&!report.rawComplete||report.statusVerified===false)process.exitCode=1

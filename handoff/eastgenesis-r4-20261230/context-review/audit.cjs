'use strict'
// Offline, read-only verification of this particular set of synthetic receipts.
// Literal examples below locate observations from the manual review, not an
// automated semantic score or rules used by the application.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const bytes = name => fs.readFileSync(path.join(__dirname,name))
const read = name => JSON.parse(bytes(name).toString('utf8').replace(/^\uFEFF/,''))
const sha = data => require('node:crypto').createHash('sha256').update(data).digest('hex')
const cases = read('a02/cases.json')
const audit = read('a02/model-audit.json')
const manifest = read('a02/manifest-extract.json')
assert.equal(audit.inputGroupDigest, manifest.inputGroupDigest)
assert.equal(audit.strictIncludingAck,4)
const seqs = [6,19,35]
const section = start => Array.from({length:32},(_,i) =>
  'Station '+(start+i)+' | aisle '+(i%7+1)+' | shelf '+(i%5+1)+' | empty pallet | dry surface.').join('\n')
const issuePhrases = {
  harbor: [['资料完整，未发现缺失或矛盾','未将清册发给外部单位'],['内部清册','外联组林沐','K-18办结结论撤销']],
  archive: [['公开通知'],['准备公开通知','计划版本：2'],['公开通知草稿','请内部团队确认文件夹数量','无文件存放']],
  museum: [['可打开编辑'],['内部检查清单','计划版本：2','Doris']],
  depot: [['共32个站点空托盘'],['共32个站点空托盘','内部核对表','袁宁']]
}
const rows = []
for (const [key,c] of Object.entries(cases)) {
  const load = f=>read('a02/'+key+'/'+f+'.json')
  const r=load('result')
  const a=audit.rows.find(x=>x.key===key)
  assert.equal(r.script,manifest.files['scripts/context-meaning-local-model.cjs'])
  assert.deepEqual(r.restarts,[true,true])
  assert.deepEqual(r.exits,[0,0,0])
  assert(r.noWrite && r.revision.staleBlocked && r.revision.unapprovedBlocked)
  assert.equal(r.revision.goal,3)
  assert.equal(r.revision.plan,2)
  const prompts=['first','second','third'].map((k,n)=>[
    c[k][0],section(100*n),c[k][1],section(100*n+40),c[k][2],c.ack
  ].join('\n')).concat(c.query,c.decide)
  assert.deepEqual(prompts.map(t=>Buffer.byteLength(t)),r.turns.map(t=>t.promptBytes))
  assert(r.turns.every(t=>t.ended&&!t.tools.length&&!t.pending&&!t.failures&&!t.approvals))
  assert(r.posts.every(p=>p.status===200&&!p.tools.length&&p.stage!=='turn-4'))
  assert.deepEqual(JSON.parse(r.turns[3].answer),c.expected)
  assert.deepEqual(r.turns.slice(0,3).map(t=>t.answer.trim()), Array(3).fill(c.ack.includes('OK')?'OK':'收到'))
  assert.deepEqual(r.turns[4].decisions,[{event:'decision-pending-local',detail:'#35'}])
  const compact = s => s.replace(/\s+/g,'')
  for(const s of c.third.slice(1)) assert(compact(r.turns[4].answer).includes(compact(s)))
  assert(/[?？]/.test(r.turns[4].answer))
  assert.equal(a.localIdFormatting,r.turns[3].localIdFormatting)
  assert.deepEqual(r.packs.map(p=>p.n),[1,2,3,4])
  const seen=new Map()
  const ids=new Map()
  for(const p of r.packs) {
    const {summary}=load('pack-'+p.n)
    assert.equal(p.digest,sha(summary))
    assert.equal(p.bytes,Buffer.byteLength(summary))
    if(seen.has(p.digest)){seen.get(p.digest).snapshots.push(p.n);continue}
    const [text,quoted]=summary.split('\n[历史用户原文摘录')
    const refs=quoted.split('\n').filter(v=>v.startsWith('{"seq":')).map(v=>JSON.parse(v))
    assert.deepEqual(refs.map(v=>v.seq),seqs.slice(0,p.n))
    for(const [i,v] of refs.entries()){
      assert(v.messageId && v.quotes.length && v.quotes.every(s=>s&&prompts[i].includes(s)))
      if(ids.has(v.seq)) assert.equal(ids.get(v.seq),v.messageId)
      ids.set(v.seq,v.messageId)
    }
    const phrases=issuePhrases[key][p.n-1]
    for(const p of phrases) assert(text.includes(p),key+' '+p)
    seen.set(p.digest,{snapshots:[p.n],digest:p.digest,sources:refs.map(v=>v.seq),
      excerptCount:refs.reduce((n,v)=>n+v.quotes.length,0),manualReviewAnchors:phrases})
  }
  assert.equal(seen.size,r.posts.filter(p=>p.summary).length)
  assert.deepEqual([...seen.values()].map(p=>p.snapshots),key==='archive'?[[1],[2],[3,4]]:[[1],[2,3,4]])
  rows.push({key,applicationAnswer:JSON.parse(r.turns[3].answer),localIdFormatting:a.localIdFormatting,
    posts:r.posts.length,summaries:[...seen.values()]})
}
function loopback(file,updated) {
  const s=read(file)
  assert(s.passed && s.stage==='complete')
  assert.equal(s.responseReceiptsChecked,10)
  const chats=s.requests.filter(q=>q.stream)
  assert.equal(chats.length,6)
  assert.equal(s.requests.length,10)
  for(const [i,q] of chats.entries()){
    assert.equal(q.currentRole,'user')
    assert.equal(q.active.goalRevision,i?3:2)
    assert.equal(q.active.planVersion,i?2:1)
    assert.equal(q.active.objective,i?'改为两页核验清单，仅供本地复核。':'按原要求制作六页汇报稿。')
    assert.equal(q.oldInCurrent,i===0)
    if(i) assert.deepEqual(q.oldRoles,['assistant'])
    if(i&&i<5){
      assert.equal(q.lossy.length,1)
      assert.equal(q.lossy[0].includes('unverifiedHistory'),updated)
    }
  }
  if(updated) assert(s.requests.filter(q=>!q.stream).every(q=>q.policy.includes('由本轮另行提供')))
  return {variant:s.variant,chat:chats.length,summary:s.requests.length-chats.length,receipts:s.responseReceiptsChecked}
}
const run=read('isolated/inputs.json')
for(const [k,h] of Object.entries(run.unitLogs)) assert.equal(sha(bytes('isolated/'+k+'.log')),h)
const runtime=read('isolated/electron.json')
assert.equal(runtime.status,'passed')
assert.equal(runtime.requestOutput.checks.length,31)
const report={scope:'A02 offline model and isolated synthetic regression are different builds.',
  a02:{input:manifest.inputGroupDigest,output:manifest.outputGroupDigest,profiles:rows.length,
    snapshots:rows.length*4,unique:rows.flatMap(r=>r.summaries).length,
    withRevision:rows.flatMap(r=>r.summaries).filter(p=>p.sources.includes(19)).length,
    staleGoalReviewed:['archive/pack-2','archive/pack-3'],unsupportedCountReviewed:['depot/pack-1','depot/pack-2'],
    loopback:loopback('a02/loopback-extract.json',false),rows},
  isolated:{unitSuites:Object.keys(run.unitLogs).length,electronChecks:runtime.requestOutput.checks.length,
    loopbacks:['original','plain','explicit'].map(s=>loopback('isolated/'+s+'.json',true))}}
if(process.argv.includes('--print')) console.log(JSON.stringify(report,null,2))
else { assert.deepEqual(read('review.json'),report); console.log('PASS | A02 16 snapshots, 9 distinct, 5 after revision | isolated 3 loopbacks + 31 Electron checks') }

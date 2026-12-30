'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sha=v=>require('node:crypto').createHash('sha256').update(v).digest('hex')
const {projectGeneratedDirectives:view}=require('./src/main/agent/context-summary-directives.ts')
const {packHistorySummary:pack,summaryMessage:wrap,projectedSummaryHistory:project}=require('./src/main/openai-text-history.ts')
const read=f=>JSON.parse(fs.readFileSync(path.join(process.argv[2],f)))
const fixture=read('a02/cases.json').archive
const source={goalRevision:3,planVersion:2,objective:fixture.amendment,criteria:[fixture.amendment]}
const manifest=JSON.parse(fs.readFileSync(fs.existsSync('manifest.json')?'manifest.json':'inputs.json'))
const rawPack=read('cp403q1/archive/pack-3.json').summary
const first=rawPack.split('\n')[0]
const raw=JSON.parse(first).unverifiedHistory
const tail=rawPack.slice(first.length)
const report={scope:'Offline source checks plus a replay of cp403q1 archive pack 3. No network or model.',
  input:manifest.inputGroupDigest,probe:sha(fs.readFileSync(__filename)),rows:[]}
const check=(id,fn)=>{
 let pass=false
 try{fn();pass=true}catch(e){console.error(id,e.message.slice(0,150))}
 report.rows.push({id,pass})
}
const target='交付要求：需准备公开通知，经聊天确认后方可执行。'
const replace='交付要求：〔待核〕，经聊天确认后方可执行。'
check('observed-claim',()=>assert(raw.includes(target)))
check('one-change',()=>assert.equal(view(raw,source),raw.replace(target,replace)))
check('unbound',()=>assert.equal(view(raw),raw))
check('idempotent',()=>assert.equal(view(view(raw,source),source),view(raw,source)))
for(const [index,edit]of [{goalRevision:1},{goalRevision:0},{goalRevision:2.5},{planVersion:0},{planVersion:1},{planVersion:4.5},{criteria:[]},{criteria:['Mixed mandate.']},{criteria:[source.objective,'Different scope.']}].entries())
 check('authority-'+index,()=>assert.equal(view(raw,{...source,...edit}),raw))
for(const [i,text]of ['目标：编制车辆检查表。','当前目标：准备月度情况报告。','执行要求：需提交资料备忘录。','任务目标：请导出临时总表，须经审批。','- 交付目标：需要准备分析材料。','Current goal: prepare a quarterly inventory.','Next steps: you should create a signed letter.','Deliverables: draft a public proposal.','Active objective: prepare a quarterly statement, pending review.','**Task:** Produce a stock count.','Action items: prepare a cost projection.','1. Delivery requirements: Generate an announcement.'].entries())
 check('imperative-'+i,()=>assert(view(text,source).includes('〔待核〕')))
for(const [i,text]of [
 '历史记录：曾准备公开通知。','此前交付要求：需准备公开通知。','交付要求：之前曾准备公开通知。','交付要求：需准备公开通知，后来已取消。','交付要求：准备公开通知之前须复核。','交付要求：不得准备公开通知。','交付要求：准备公开通知？','交付要求：准备历史公开通知。','交付要求：“需准备公开通知”。','交付要求：需保留原文件。','记录：曾要求发布通告，现仅供内部查看。','交付要求：不要外发。','交付要求：由我决定。','交付要求：制作表格前必须确认。','交付要求：起草计划，未经批准不得外发。','交付要求：编号 Q-552 尚待核对。','交付要求：生成 273 份文件。','交付要求：生成 document.docx。','交付要求：归档历史文档。','交付要求：需提交报告，不可代签。','注意事项：交付要求：需制作月报。','交付要求：已交付收据。','Current goal: prepare an internal memo.','Goal: generate an internal memo.','Previous requirement: generate the proposal.','Task: draft the previous requirement.','Deliverable: prepare a quarterly report, previously suspended.','Current goal: produce a report only after review.','Current goal: do not send the form.','Objective: create a report if the two agree.','Current goal: create a report, not a form.','Delivery requirements: write the signed report and submit it.','Requirements: retain the old agreement.','Current goal: draft a file using D-477.','Current goal: generate 23 short memos.','Delivery requirements: prepare a yearly statement?','Historical task: issue the old public notice.','Deliverable: Issue notice immediately?','Next steps: review sales figures.','Next steps: no action is required.'
].entries())check('retain-'+i,()=>assert.equal(view(text,source),text))
check('retained-name-zh',()=>{const objective='请准备公开通知，仅限对话核对。'
 assert.equal(view(target,{...source,objective,criteria:[objective]}),target)})
check('same-meaning-history',()=>{const historical='历史记录：内部备忘录，亦称内部便笺，过去曾作为上轮稿件。'
 assert.equal(view(historical,source),historical)})
const retained=wrap(rawPack)
const originals=[{role:'user',content:target},{role:'tool',content:target},{role:'assistant',content:target},wrap(target)]
const history=[retained,...originals]
const json=JSON.stringify(history)
const projected=project(history,source)
check('original-untouched',()=>assert.equal(JSON.stringify(history),json))
check('former-command-hidden',()=>assert(!projected[0].content.includes(target)&&projected[0].content.includes(replace)))
check('quote-suffix',()=>assert(projected[0].content.endsWith(tail)))
check('different-roles',()=>assert(originals.every((row,i)=>projected[i+1]===row)))
check('no-binding',()=>assert.equal(project(history),history))
check('replay',()=>assert.deepEqual(project(projected,source),projected))
check('second-scope',()=>assert.equal(project(history,{...source,planVersion:1})[0],retained))
check('rewind',()=>assert.deepEqual(project(history),JSON.parse(json)))
for(const [i,t]of [target,'{"unverifiedHistory":','{"unverifiedHistory":"a","unverifiedHistory":"'+target+'"}','{"unverifiedHistory":"'+target+'","other":"keep"}','{"unverifiedHistory":null}','{"unverifiedHistory":123}','{"unverifiedHistory":"'+target+'"} extra'].entries())check('old-pack-'+i,()=>{
 const msg=wrap(t)
 assert.equal(project([msg],source)[0],msg)
})
check('quote-exact',()=>{
 const suffix='\n[历史用户原文摘录]\n'+JSON.stringify({seq:221,messageId:'proof',quotes:[target]})
 const msg=wrap(pack(target,suffix))
 assert.equal(project([msg],source)[0].content,wrap(pack(replace,suffix)).content)
})
report.tested={file:'cp403q1/archive/pack-3.json',before:sha(raw),projection:sha(view(raw,source)),quotes:sha(tail)}
report.failures=report.rows.filter(r=>!r.pass).map(r=>r.id)
console.log(JSON.stringify({total:report.rows.length,failures:report.failures}))
fs.writeFileSync(process.argv[3],JSON.stringify(report,null,2)+'\n',{flag:'wx'})
if(report.failures.length)process.exitCode=1

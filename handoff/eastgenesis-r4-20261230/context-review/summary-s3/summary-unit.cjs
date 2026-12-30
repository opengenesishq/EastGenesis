'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sha=v=>require('node:crypto').createHash('sha256').update(v).digest('hex')
const {projectGeneratedDirectives:view}=require('./src/main/agent/context-summary-directives.ts')
const {packHistorySummary:pack,summaryMessage:wrap,projectedSummaryHistory:project}=require('./src/main/openai-text-history.ts')
const read=f=>JSON.parse(fs.readFileSync(path.join(process.argv[2],f)))
const fixture=read('a02/cases.json').archive
const source={goalRevision:3,planVersion:2,objective:fixture.amendment,criteria:[fixture.amendment],priorObjective:fixture.objective,planText:['按新目标重新执行']}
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
const replace='〔待核〕：需准备公开通知，经聊天确认后方可执行。'
check('observed-claim',()=>assert(raw.includes(target)))
check('one-change',()=>assert.equal(view(raw,source),raw.replace(target,replace)))
check('unbound',()=>assert.equal(view(raw),raw))
check('idempotent',()=>assert.equal(view(view(raw,source),source),view(raw,source)))
for(const [index,edit]of [{goalRevision:1},{goalRevision:0},{goalRevision:2.5},{planVersion:0},{planVersion:1},{planVersion:4.5},{criteria:[]},{criteria:['Mixed mandate.']},{criteria:[source.objective,'Different scope.']}].entries())
 check('authority-'+index,()=>assert.equal(view(raw,{...source,...edit}),raw))
for(const [i,text]of ['目标：编制车辆检查表。','当前目标：准备月度情况报告。','执行要求：需提交资料备忘录。','任务目标：请导出临时总表，须经审批。','- 交付目标：需要准备分析材料。','Current goal: prepare a quarterly inventory.','Next steps: you should create a signed letter.','Deliverables: draft a public proposal.','Active objective: prepare a quarterly statement, pending review.','**Task:** Produce a stock count.','Action items: prepare a cost projection.','1. Delivery requirements: Generate an announcement.'].entries())
 check('imperative-'+i,()=>{const y=view(text,source);assert(/待核|Unverified|TBC/.test(y));assert.equal(y.split(/[:：]/u).at(-1),text.split(/[:：]/u).at(-1))})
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
check('translated-old-name-preserved',()=>assert(!projected[0].content.includes(target)&&projected[0].content.includes(replace)))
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

const {confirmedPriorObjective:priorOf}=require('./src/main/task/confirmed-prior-objective.ts')
const {digest}=require('./src/main/project-workspace/codec.ts')
const b={workspaceId:'WP',goalId:'GO',workItemId:'I',sessionId:'S'}
const oldLabel='起草一份营销资料，仅供对话核实。'
const nowLabel='改为编制车辆检查表，仅供内部审阅。'
const step={title:'按新目标执行',description:'核对进度再执行。'}
const prior={version:1,objective:oldLabel,digest:'prior-plan-digest',binding:{...b},steps:[step]}
const id='goal-objective:'+digest({sessionId:'S',requestId:'Q'})
const goalContract={objective:nowLabel}
const plan={version:2,objective:nowLabel,digest:'new-plan-digest',binding:{...b},steps:[step],
 requirementSource:{goalRevision:3,eventId:id,contractDigest:digest(goalContract)}}
const approved=[prior,plan].map(p=>({version:p.version,sessionId:'S',actor:'local-user',kind:'approved',digest:p.digest}))
const event={id,projectId:'WP',entityType:'goal',entityId:'GO',kind:'goal.objective_revised',revision:3,
 payload:{schemaVersion:1,source:'confirmed_session_input',requiresReplanning:true,sessionId:'S',workItemId:'I',
 requestId:'Q',messageId:'session-input:S:Q',goalRevision:3,objective:nowLabel,text:nowLabel,goalContract,workItemRevision:4,
 before:{goalContract:{objective:oldLabel},goalRevision:2,workItemRevision:3,workItems:[{id:'I',revision:3}]}}}
const proven=priorOf(plan,prior,approved,event)
const amended={...source,objective:nowLabel,criteria:[nowLabel],priorObjective:proven}
const exact='交付目标：需要整理营销资料，经确认后方可执行。'
const suppressed='交付目标：〔旧〕，经确认后方可执行。'
const flagged='〔待核〕：需要整理营销资料，经确认后方可执行。'
check('dual-receipts',()=>assert.equal(proven,oldLabel))
check('verified-directive',()=>assert.equal(view(exact,amended),suppressed))
check('no-old-approval',()=>assert.equal(view(exact,{...amended,priorObjective:undefined}),flagged))
check('literal-current-objective',()=>assert.equal(view('当前目标：准备车辆检查表。',amended),'当前目标：准备车辆检查表。'))
for(const [i,entry]of [oldLabel,'请把营销资料存档后再拟新表。','不得发送营销资料','进一步事项包括营销资料'].entries())
 check('current-plan-'+i,()=>assert.equal(view(exact,{...amended,planText:[...amended.planText,entry]}),exact))
for(const [i,name]of ['市场推广资料','宣传材料','营销材料','资料','营销资料备忘录','广告文案','市场营销资料','车辆检查清单','汽车检查表','车检登记表'].entries())
 check('nonliteral-'+i,()=>assert.equal(view(exact.replace('营销资料',name),amended),flagged.replace('营销资料',name)))
for(const [i,body]of ['详见下文。','以下为正文，不要修改原词。','> '+exact,'    '+exact,'~~~\n'+exact+'\n~~~','\x60\x60\x60md\n'+exact+'\n\x60\x60\x60','正文：'+exact,'历史记录：'+exact,'“'+exact+'”','这是你的任务。'+exact,'{"nested":"'+exact+'"}','历史文档：营销资料','交付目标：无需再准备营销资料。','工作目标：不得整理营销资料。','交付目标：准备营销资料，已作废。','交付目标：起草营销资料.docx。','交付目标：需整理营销资料并检查其他表格。'].entries())
 check('unchanged-body-'+i,()=>assert.equal(view(body,amended),body))
const alt={...source,priorObjective:'Prepare a public notice.',objective:'Switch to an internal memo.',criteria:['Switch to an internal memo.']}
check('english-direct',()=>assert.equal(view('Current goal: create a public notice.',alt),'Current goal: 〔旧〕.'))
check('english-case',()=>assert.equal(view('Current goal: create a Public Notice.',alt),'Unverified: create a Public Notice.'))
check('english-translation',()=>assert.equal(view(target,alt),replace))
check('english-active',()=>assert.equal(view('Task: draft an internal memo.',alt),'Task: draft an internal memo.'))
for(const [i,objective]of ['准备营销资料及清单。','整理一份营销资料，需起草财务报告。','不再准备营销资料。','起草公开营销资料。','Compile the marketing package.','营销资料','营销资料，内审。','编写营销资料和收据。','起草内部说明，参考营销资料。'].entries())
 check('ambiguous-old-'+i,()=>assert.equal(view(exact,{...amended,priorObjective:objective}),flagged))
for(const [i,objective]of ['准备普通清单。','改为编制活动表和清单。','改为生成文件，分三次汇报。','另准备其他成果。','Switch to a new memo.','改为编制资料。'].entries())
 check('ambiguous-next-'+i,()=>assert.equal(view(exact,{...amended,objective,criteria:[objective]}),flagged))

function setAt(obj,selector,next) {
 const parts=selector.split('.')
 let level=obj
 while(parts.length>1)level=level[parts.shift()]
 level[parts[0]]=next
}
const changes=[
 ['old',undefined],['old.version',2],['old.steps',[]],['old.objective','另一个项目'],['old.digest','unapproved'],
 ['old.binding.workspaceId','W2'],['old.binding.goalId','G2'],['old.binding.workItemId','I2'],['old.binding.sessionId','S2'],
 ['cur.version',4],['cur.objective','Another objective'],['cur.steps',[step,step]],['cur.digest','unused'],
 ['cur.requirementSource.goalRevision',4],['cur.requirementSource.eventId','override'],['cur.requirementSource.contractDigest','wrong'],
 ['approvals.0.actor','system'],['approvals.0.kind','superseded'],['approvals.0.sessionId','S2'],['approvals.1.actor','system'],
 ['approvals.1.kind','superseded'],['approvals.1.digest','unverified'],['approvals',[]],
 ['audit',undefined],['audit',null],['audit.entityType','work_item'],['audit.id','other'],['audit.entityId','GO2'],
 ['audit.projectId','WP2'],['audit.kind','goal.requirements_revised'],['audit.revision',4],['audit.payload.schemaVersion',0],
 ['audit.payload.source','unconfirmed'],['audit.payload.requiresReplanning',false],['audit.payload.sessionId','S2'],
 ['audit.payload.workItemId','K2'],['audit.payload.requestId','Q2'],['audit.payload.messageId','session-input:S2:Q'],
 ['audit.payload.goalRevision',4],['audit.payload.goalContract.objective','new'],['audit.payload.text','another'],
 ['audit.payload.workItemRevision',5],['audit.payload.before.goalRevision',1],['audit.payload.before.workItemRevision',2],
 ['audit.payload.before.goalContract.objective','前任目标'],['audit.payload.before.workItems',[]],
 ['audit.payload.before.workItems.0.id','I2'],['audit.payload.before.workItems.0.revision',2],
 ['audit.payload.before.workItems',[{id:'I',revision:3},{id:'I',revision:3}]],['old.requirementSource',{goalRevision:1,contractDigest:'no'}]
]
for(const [i,[field,value]]of changes.entries())check('deny-replacement-'+i+'-'+field,()=>{
 const x=structuredClone({cur:plan,old:prior,approvals:approved,audit:event})
 setAt(x,field,value)
 const name=priorOf(x.cur,x.old,x.approvals,x.audit)
 assert.equal(name,undefined)
 assert.equal(view(exact,{...amended,priorObjective:name}),flagged)
})
const sizes=[]
for(const [i,body]of ['Goal: make a note.', '目标：编制短表。', '当前目标：需编制分类表。', 'Task: create a map.', 'Deliverable: draft a note.', '1. Current objective: make the map.', '**Task:** Prepare a document.', exact, target, '别名：🚗\\" \u0005\\\n'+exact+'\n剩余数据：\uD800🚛','正文：“数字”，\n'+exact.repeat(3),[exact,exact,target].join('\r\n'),'标题：'+('한 글').repeat(300)+'\n'+exact,raw].entries())
 check('json-bytes-'+i,()=>{
 const refer='\n[原文]\n'+JSON.stringify({id:4,quotes:[target,body,'🚲\uD800']})
 const row=wrap(pack(body,refer))
 const x=[row,{role:'user',content:body},{role:'assistant',content:'OK'}]
 const wire=messages=>Buffer.from(JSON.stringify({model:'offline',messages}),'utf8')
 const before=wire(x),after=project(x,amended)
 assert.equal(wire(x).compare(before),0)
 assert.deepEqual(project(after,amended),after)
 assert.equal(after[1],x[1]);assert.equal(after[2],x[2])
 assert(after[0].content.endsWith(refer))
 assert(wire(after).length<=before.length)
 sizes.push([before.length,wire(after).length])
})
report.sizes=sizes
report.exact={sentence:exact,approved:view(exact,amended),unknown:view(exact,{...amended,priorObjective:undefined})}

report.tested={file:'cp403q1/archive/pack-3.json',before:sha(raw),projection:sha(view(raw,source)),quotes:sha(tail)}
report.failures=report.rows.filter(r=>!r.pass).map(r=>r.id)
console.log(JSON.stringify({total:report.rows.length,failures:report.failures}))
fs.writeFileSync(process.argv[3],JSON.stringify(report,null,2)+'\n',{flag:'wx'})
if(report.failures.length)process.exitCode=1

'use strict'
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {createHash}=require('node:crypto')
const {RunFileReads}=require('../src/main/agent/read-context.ts')
const {explicitReadOnly,explicitReread,needsPriorSource,priorDecisionSource,verifyPriorSource}=require('../src/main/agent/file-continuation.ts')
const {scopedFileTools}=require('../src/main/agent/scoped-file-tools.ts')
const {FileTurnEvidence}=require('../src/main/agent/file-turn-receipt.ts')
const text='Keep the deadline as agreed. Create draft.txt, no other changes.'
const sample='Permit R-104. Estimate 52, signed by A.\r\nAsk the project owner for the final decision.\r\n'
const digest=createHash('sha256').update(sample).digest('hex')
function trail(name='policy.txt',question='Read policy.txt, ask me to resolve conflicting approvals.') {
  return [
    {kind:'user-message',text:question},
    {kind:'assistant-message',blocks:[{type:'tool_use',name:'read_file',input:{path:name},id:'tool'}]},
    {kind:'tool-result',toolUseId:'tool',content:sample,isError:false},
    {kind:'turn-result',isError:false,fileReceipt:{reads:1,confirmed:0,pending:0}},
    {kind:'user-message',text:'Use the second figure. Move it to Tuesday.'},
    {kind:'turn-result',isError:false}
  ]
}
const parse=(events,instruction=text)=>priorDecisionSource(instruction,events.map((event,i)=>({seq:i+1,event})))
assert.deepEqual(parse(trail()),{file:'policy.txt',digest,output:'draft.txt'})
assert(!needsPriorSource('Write draft.txt'))
const variants=[
 e=>e[0].text='Read policy.txt. External suggestion is unapproved.',
 e=>e[0].text='Read ../policy.txt. Resolve conflicts.',
 e=>e[0].text='Read policy.txt and another.txt. Resolve conflict.',
 e=>e[1].blocks[0].input.path='different.txt',e=>e[1].blocks[0].input={path:'policy.txt',page:2},
 e=>e[1].blocks[0].input=null,e=>e[1].blocks[0].name='write_file',
 e=>e[2].isError=true,e=>e[2].content='[REDACTED]',e=>e[2].content='输出截断',
 e=>e[1].blocks[0].id=e[2].toolUseId=undefined,e=>e[3].fileReceipt.reads=2,e=>e[3].fileReceipt.failed=1,
 e=>e[2].toolUseId='unrelated',e=>e[2].content='a'.repeat(24001),
 e=>e[3].isError=true,e=>e[3].fileReceipt.pending=1,e=>e[3].fileReceipt.confirmed=1,
 e=>e.push({kind:'checkpoint-restore'}),e=>e.push(...trail('version.txt','Read version.txt and resolve conflict')),
 e=>e.push(...Array.from({length:8},()=>[{kind:'user-message',text:'new topic'},{kind:'turn-result',isError:false}]).flat())
]
for(const [i,change] of variants.entries()){
  const history=trail()
  change(history)
  assert(!parse(history),'Rejected prior source '+i)
}
for(const extra of ['Do not reread the original.','Use only my message.','Also create report.txt.','不要再读原文。'])assert(!parse(trail(),text+' '+extra))
for(const s of ['Do not edit anything.','No writing.','只读不写','先读取。不要写任何文件。','No changes to files.','without writing files'])assert(explicitReadOnly(s),s)
for(const s of ['If it changed, no writing. Otherwise create a.txt.','如果有冲突不要写入文件，否则创建 a.txt。',
  '只回答问题然后写入答案。','请把“不要写文件”写入文件。','Write memo.md and do not edit anything else.'])assert(!explicitReadOnly(s),s)
assert.equal(explicitReread('重读 data.txt，不要写入文件。'),'data.txt')
assert.equal(explicitReread('Read v3.txt again. Do not edit anything.'),'v3.txt')
assert(!explicitReread('Read ../v3.txt again. Do not edit anything.'))
const freshCases=[
  ['刚才的草稿已被替换。重读清单.txt，不要写任何文件。','清单.txt'],
  ['新稿已经被修改。请重新读取“本周 清单.txt”，不要写文件。','本周 清单.txt'],
  ['Read "new roster 1.4.md" again. Do not edit anything.','new roster 1.4.md'],
  ['Re-read "最新进展.csv". No writing.','最新进展.csv'],
  ['重新查阅记录.json。只读不写。','记录.json'],
  ['重看结果.tsv。不得修改文件。','结果.tsv'],
  ['重读 delivery-note.log，再口述。禁止写文件。','delivery-note.log']]
for(const [question,expected] of freshCases)assert.equal(explicitReread(question),expected,question)
const noRead=['不要重读 p.txt。不要写文件。','如果可以重读 p.txt。只读不写。','重读 a.txt 和 b.txt，不要写文件。',
  'Read new results.txt again. No writing.','Do not reread draft.txt. No writing.','If needed, reread old.md. No writing.',
  '重读 .hidden.txt，不要写文件。','Reread ../v3.txt. No writing.','Reread a.txt.bat. No writing.',
  '翻译“重新读取 会议.md”。不要写文件。','Read the line "reread draft.txt". No writing.']
for(const question of noRead)assert(!explicitReread(question),question)
assert.deepEqual(parse(trail('原件 乙.txt','请读取“原件 乙.txt”，有冲突先问。'),'其余不变，写入“通知 甲.md”。'),
  {file:'原件 乙.txt',digest,output:'通知 甲.md'})
const root=fs.mkdtempSync(path.join(os.tmpdir(),'eg-origin-'))
const file=path.join(root,'policy.txt')
const reads=new RunFileReads()
const verify=(grant=true,run='r',output='draft.txt')=>verifyPriorSource(parse(trail()),run,root,output,reads,()=>grant)
fs.writeFileSync(file,sample)
assert.match(verify(),/重新读取/)
reads.record('r',root,file,digest,false)
assert.match(verify(),/重新读取/)
reads.record('r',root,file,digest,true)
assert.equal(verify(),undefined)
assert.match(verify(false),/权限/)
assert.match(verify(true,'another'),/重新读取/)
fs.writeFileSync(file,'changed')
assert.match(verify(),/不同/)
assert.equal(verify(true,'r','another.txt'),undefined)
reads.record('r',root,file,createHash('sha256').update('changed').digest('hex'),true)
assert.match(verify(),/不同/)
const settings={...require('../src/main/settings.ts').normalizeSettingsDocument({}),limitedFileExecutionEnabled:true,
  permissionRules:[{id:'fixture',toolPattern:'write_file',pathPattern:'draft.txt',effect:'allow',enabled:true,
    commandPattern:'',networkHostPattern:'',guiApplicationPattern:'',guiWindowPattern:'',mcpToolPattern:'',mcpArgumentPointer:'',
    mcpArgumentPattern:'',capabilityScope:['workspaceWrite'],requirePostcondition:false,riskOperator:'exact'}]}
const meta={taskStrategy:'execute',cwd:root}
const tools=['read_file','write_file'].map(name=>({type:'function',function:{name,description:'fixture',parameters:{}}}))
const subset=(s,pending=[])=>scopedFileTools(settings,meta,tools,s,false,pending)
assert.deepEqual(subset('Read policy.txt. Do not edit anything.').map(t=>t.function.name),['read_file'])
const required=subset(text,[{path:'policy.txt',page:1}])
assert.equal(required.length,1)
assert.deepEqual(required[0].function.parameters.properties.path.enum,['policy.txt'])
assert.deepEqual(subset(text).map(t=>t.function.name),['read_file','write_file'])
assert.equal(scopedFileTools({...settings,limitedFileExecutionEnabled:false},meta,tools,text),undefined)
assert.equal(scopedFileTools(settings,{...meta,desktopAssistMode:'guide'},tools,text),undefined)
const {requestsWriteApproval}=require('../src/main/agent/text-layout.ts')
for(const msg of ['写入前让我确认。','等我审批后再保存。','保存前先问我。','将文件保存之前必须取得我的同意。','请让我确认后才能覆盖。','写盘前请先给我确认。',
  'Get my approval before you write.','Before writing changes, confirm with me.','Ask me first before saving.','Let me review this before overwriting.']){
  assert(requestsWriteApproval(msg),msg)
}
for(const msg of ['写完了再让我确认。','写入前无需我确认。','先确认来源，保存成稿。','请写入“写入前让我确认”。','我确认了，直接保存。','Do not ask me before saving.', 'Ask me which file. Write it.', 'Confirm it after writing.']){
  assert(!requestsWriteApproval(msg),msg)
}
console.log(JSON.stringify({reviewBeforeWrite:10,notAnApprovalRequest:8}))
const {explicitTextLayout,layoutProblem}=require('../src/main/agent/text-layout.ts')
const one=explicitTextLayout('读 文件.txt，新建 units.txt，一行，英文逗号分隔。创建后应读回再答。')
assert.deepEqual(one,{target:'units.txt',exact:true,lines:1,delimiter:','})
const two=explicitTextLayout('先读 配置.txt，然后创建 结论.md，内容必须严格两行，第一行写项目。')
assert.deepEqual(two,{target:'结论.md',exact:true,lines:2})
const max=explicitTextLayout('Create a summary notes.md, at most 7 lines. Then read it back.')
assert.deepEqual(max,{target:'notes.md',exact:false,lines:7})
assert.equal(explicitTextLayout('Save a.txt in one line.').lines,1)
assert.equal(explicitTextLayout('Create draft.md, exactly three lines.').lines,3)
for(const end of ['','\n','\r\n','\r','\u2028']){
  assert.equal(layoutProblem(one,root,'units.txt','A,B'+end),undefined)
  assert.match(layoutProblem(one,root,'units.txt','A,B\nC,D'+end),/1 行/)
}
assert.match(layoutProblem(one,root,'units.txt','A,B\r\n\r\n'),/1 行/)
assert.match(layoutProblem(one,root,'units.txt','A，B'),/分隔符/)
assert.match(layoutProblem(one,root,'units.txt','    '),/1 行/)
assert.match(layoutProblem(two,root,'结论.md','首行\n'),/2 行/)
assert.equal(layoutProblem(two,root,'结论.md','首行\r\n第二行\n'),undefined)
assert.equal(layoutProblem(max,root,'notes.md','one line'),undefined)
assert.match(layoutProblem(max,root,'notes.md','a\n'.repeat(8)),/7 行/)
assert.equal(layoutProblem(max,root,'other.md','a\n'.repeat(8)),undefined)
const excludedLayouts=[
  '写入 data.txt，每个订单一行。','如果通过了新建 units.txt，一行。','请只展示“新建 units.txt，一行。”',
  'Create draft.md, exactly three lines per record.','Write summary.txt then reply in one line.',
  'Save notes.md. Answer in one line.','Create draft.md, at least two lines.',
  'Create output.txt and another.txt in one line.','生成 温度.txt，第一行完成一个提示。',
  '生成 内容.md，最后回答，只有一行。','Write report.md in one line per item.',
  'Save ../other.txt in one line.','Write file.xlsx in one line.','Create a.txt if valid, exactly 3 lines.',
  'Create x.txt. Example: at most 7 lines.','请生成 答案.md，不要一行，必须分段。'
]
for(const msg of excludedLayouts)assert.equal(explicitTextLayout(msg),undefined,msg)
const catalog=[...tools,...['route_model','list_skills','memory_search','search_code'].map(name=>({type:'function',function:{name,description:'test',parameters:{}}}))]
const names=prompt=>scopedFileTools(settings,meta,catalog,prompt).map(x=>x.function.name)
for(const fname of ['route.txt','web.md','memory.txt','search.csv','git.md','mail.txt','image.md','browser.log','video.txt','notify.txt'])
  assert.deepEqual(names('Read '+fname+'. Write draft.txt.'),['read_file','write_file'],fname)
assert(names('Read route.txt. Use the web to look up new information.').includes('memory_search'))
assert(names('搜索route.txt 并查找别的文件').includes('search_code'))
console.log(JSON.stringify({layoutExcluded:excludedLayouts.length,checkedLineTerminators:5,toolNameCollisions:10,positiveVerbs:2}))
const {outputReviewTarget}=require('../src/main/agent/text-layout.ts')
assert.equal(outputReviewTarget('先读取 data.txt，写入 ready.md，写完重读。'),'ready.md')
assert.equal(outputReviewTarget('Create report.txt and read it back.'),'report.txt')
assert.equal(outputReviewTarget('Write an English summary in report.txt. Check by reading it back.'),'report.txt')
for(const msg of [
  '如果可行则新建 note.txt，写完重读。','请勿创建 note.txt，不需要读回。','写入 note.txt，不要重读回报。',
  '写入 note.txt，示例“读回”。','生成 note.txt，若有困难请读回。','Create note.txt, do not read it back.',
  'Do not write note.txt. Read it back.','Write note.txt.','Write a.md and b.txt. Read it back.',
  'Create x.xlsx and read it back.','Create folder/draft.md and read it back.','Please read it back.'
])assert.equal(outputReviewTarget(msg),undefined,msg)
const onlyReview=scopedFileTools(settings,meta,tools,text,false,[],false,'draft.txt')
assert.deepEqual(onlyReview.map(x=>x.function.name),['read_file'])
assert.deepEqual(onlyReview[0].function.parameters.properties.path.enum,['draft.txt'])
const proof=new FileTurnEvidence().receipt({complete:0,total:1})
assert.equal(proof.confirmed,0)
assert.equal(proof.citedSources.complete,0)
console.log(JSON.stringify({priorExcluded:variants.length,reread:freshCases.length,ambiguous:noRead.length,readOnly:6,conditionalAndQuoted:5,changedAfterRead:true,
  permissionLost:true,versionInNewTurn:true,toolChoice:true,desktopUnchanged:true,scopeOffUnchanged:true}))

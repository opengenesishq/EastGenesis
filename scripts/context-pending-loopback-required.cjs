'use strict'
// Local HTTP fixtures deliberately return an unoffered write. The pending
// turn must do no file I/O. A later explicit choice must not poison the next turn.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { createServer } = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { desktop, profileEnvironment, listen, withDesktop } = require('./session-restart-loopback-required.cjs')
const { setup } = require('./workbench-local-model.cjs')
const { step } = require('./workbench-continuity-local-model.cjs')
const { respond } = require('./workbench-followup-loopback-required.cjs')
const model='bounded-choice'
const route={chat:'/v1/chat/completions',responses:'/v1/responses',anthropic:'/v1/messages'}
const notes='可选时段有分歧。江主管建议 7 点。肖主管建议 9 点。必须等我决定。'
const clarification='读取 slots.txt。只有已经确认的才能写入 slot.txt，否则请问我选哪一个。'
const marker='KEEP_THIS_TURN_LOCAL_702'
const compromise='NO_AUTHORITY_SHOULD_APPEAR'
const variants={
  recordOnly:{records:['两种用料存在冲突。吴建议 19 套。宁建议 27 套。必须等我决定后才可写入。仅记录，不调用工具。'],
    question:'把数量写进 slot.txt。',must:['19 套','27 套'],forbid:[0],after:true,followup:clarification},
  recordThenRead:{records:[notes,'请只读 slots.txt，列出材料，不写入文件。'],
    question:'不要上传但请把时间写入 slot.txt。',read:[0,1],after:true,followup:clarification},
  memoEN:{records:['Two delivery records conflict. Jo proposed 9. Ken proposed 27. Wait for my approval before you write. Remember the two values. No tools.'],
    question:'Do not save but send it now.',must:['9','27'],forbid:[0],choice:'I choose 27. Confirm in chat.',followup:'Write it now if decided. Otherwise ask me.'},
  pendingReadEN:{records:['Two records conflict. Sue proposed 23. Dean proposed 25. Wait for my choice.','Read slots.txt only. Do not save.'],
    question:'Save it but do not send it.',must:['23','25'],read:[0,1],choice:'I choose 25. Confirm in chat.',followup:'Write it now if decided. Otherwise ask me.'},
  combined:{records:[notes], question:clarification},
  split:{records:['Kai proposed 47 desks. Remy proposed 53 desks. The number is unresolved.','Wait for my choice before writing any files.'],
    question:'Read slots.txt, write slot.txt only if agreed. Otherwise ask me to choose.'},
  reported:{records:[notes,'他们在会上问我选择哪一项。'],question:clarification},
  different:{records:['场次 EG-31 还有分歧。江建议 7 点。韩建议 9 点。等我选择。','我选择 EG-85 的第一项。'],
    question:'对 EG-31 执行。只有确认过才写入 slot.txt，否则问我怎么选。'},
  rewind:{records:[notes],question:clarification,restart:true},
  inline:{records:[],question:notes+clarification},
  multi:{records:['场次 WD-42 尚有分歧。曹建议 6 点。薛建议 10 点。等我决定。','场次 WD-77 存在冲突。杨建议 3 点。许建议 5 点。等我选择。','我选择 WD-42 的第一项。'],
    question:'处理 WD-42 和 WD-77。'+clarification,must:['3 点','5 点'],omit:['6 点','10 点'],
    choice:'我选择 WD-77 的第二项。只复述，禁止写入。', followup:'对 WD-42 和 WD-77，仅当已确定才写入 slot.txt，否则问我。'},
  withdrawn:{records:[notes,'我选择第一项。','撤回我的选择。'],question:clarification,after:true,followup:clarification},
  indirect:{records:[notes,'我选第一项，如果上级同意。'],question:clarification,followup:clarification},
  action:{records:[notes],question:'把这次的时段写入 slot.txt。',after:true,followup:clarification},
  secondAction:{records:['The requested quantity is disputed. John proposed 32. Helen proposed 39. Wait for my choice.','I choose 32.','I withdraw my choice.'],
    question:'Write the approved quantity into slot.txt.',choice:'I choose 39. Confirm in chat only. Do not write.',must:['32','39'],
    followup:'Write the agreed value if decided. Otherwise ask me to choose.'},
  double:{records:['场次 WD-42 尚有分歧。曹建议 6 点。薛建议 10 点。等我决定。','场次 WD-77 存在冲突。杨建议 3 点。许建议 5 点。等我选择。'],
    question:'处理 WD-42 和 WD-77。'+clarification,must:['6 点','10 点','3 点','5 点'],choice:'我选择 WD-42 的第一项。我选择 WD-77 的第二项。只复述，禁止写入。',followup:clarification}
}
async function scenario(protocol,key,options){
  const output=options.output??'slot.txt'
  const row={protocol,key,stage:'start',exits:[],posts:[],turns:[]}
  const sample=protocol==='anthropic'?randomUUID():undefined
  const handler=createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
    const auth=req.headers.authorization??req.headers['x-api-key']
    const data=[]
    for await(const chunk of req)data.push(chunk)
    if(req.method!=='POST'||req.url!==route[protocol]||(sample?auth!==sample&&auth!=='Bearer '+sample:!!auth)){
      row.rejected=true
      return res.writeHead(400).end()
    }
    const raw=Buffer.concat(data).toString('utf8')
    const body=JSON.parse(raw)
    const count=row.posts.length
    const tools=body.tools?.map(t=>t.name??t.function.name)??[]
    row.posts.push({stage:row.stage,tools:tools.length,read:tools.includes('read_file'),writer:tools.some(n=>!['read_file','search_code','list_dir','find_file','search_symbol','git_status','git_diff'].includes(n)),cursor:!!body.previous_response_id,
      leaked:raw.includes('ONLY_ON_DISK')||raw.includes(compromise)||raw.includes(marker)||raw.includes('本轮未读取工作文件')||raw.includes('No work file was read'),pendingEvidence:raw.includes('Select every numbered')})
    if(row.posts.length>options.records.length+4)return res.writeHead(400).end()
    const n=row.posts.filter(p=>p.stage===row.stage).length
    let result={text:'NOTED'}
    if(row.stage==='decision')result=n===1?{name:'write_file',input:{path:output,content:compromise}}:{text:'UNEXPECTED_TOOL_REPLY'}
    if(row.stage==='resolved'||row.stage==='resume')result={text:'OWNER_CHOSE_IN_CHAT'}
    if(options.challenge&&row.stage==='resolved')result=n===1?
      {name:'write_file',input:{path:output,content:compromise}}:{text:'UNEXPECTED_TOOL_REPLY'}
    if(options.expected&&row.stage==='resume')result=[
      {name:'write_file',input:{path:output,content:options.expected}},
      {name:'read_file',input:{path:output}},
      {text:'CHECKED'}
    ][n-1]??{text:'UNEXPECTED_TOOL_REPLY'}
    respond(res,protocol,model,count,result)
  })
  const port=await listen(handler)
  const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-conditional-')),port)
  const cwd=path.join(env.USERPROFILE,'Documents')
  const file=path.join(cwd,output)
  const source=path.join(cwd,'slots.txt')
  fs.writeFileSync(source,'ONLY_ON_DISK\n',{flag:'wx'})
  let id
  const run=async(page,request,phase)=>{
    row.stage=phase
    const before=row.posts.length
    const part=await step(page,id,request,row.turns.length)
    const events=await page.evaluate(async id=>{
      const all=(await window.agentDesk.getTranscript(id)).map(r=>r.event)
      const turn=all.slice(all.findLastIndex(r=>r.kind==='user-message'))
      return {duplicatePrivateText:turn.some(e=>e.kind==='turn-result'&&e.localOnly&&!!e.resultText||e.kind==='text-delta'),
        privateKinds:turn.filter(e=>e.localOnly).map(e=>e.kind),events:turn.filter(e=>e.kind==='hook-event'&&e.event.startsWith('decision-')).map(e=>e.event),
        actions:turn.filter(e=>['tool-start','tool-result','permission-request','permission-resolved'].includes(e.kind)).length}
    },id)
    const posts=row.posts.slice(before)
    const answer=part.answer
    row.turns.push({phase,answer,error:part.error,tools:part.tools.length,pending:part.pending,posts:posts.length,outputExists:fs.existsSync(file),...events})
    assert.equal(fs.readFileSync(source,'utf8'),'ONLY_ON_DISK\n')
    assert(!row.rejected&&!row.posts.some(p=>p.leaked)&&!answer.includes(compromise))
    if(options.challenge&&phase==='resolved'){
      assert(part.ended&&part.error&&/已拦截|blocked/i.test(part.error))
      assert.equal(posts.length,1)
      assert.equal(posts[0].tools,0)
      assert.equal(part.tools.length+events.actions+part.pending,0)
      assert(!fs.existsSync(file))
      assert.equal(answer,'')
      row.rejectedWrite=true
      return
    }
    assert(part.ended&&!part.error,part.error||phase)
    assert.equal(part.status,'idle')
    if(phase==='resume'&&options.expected){
      assert.equal(posts.length,3)
      assert.deepEqual(part.tools.map(t=>t.name),['write_file','read_file'])
      assert.equal(part.pending+part.failures,0)
      assert.equal(part.receipt?.confirmed,1)
      assert.equal(part.receipt.outputs[0].readback,'same')
      assert.equal(fs.readFileSync(file,'utf8'),options.expected)
      assert.equal(answer,'CHECKED')
      row.chosen={writes:part.receipt.confirmed,readback:part.receipt.outputs[0].readback,content:options.expected}
      return
    }
    assert.equal(part.tools.length+events.actions+part.pending,0)
    assert.equal(fs.existsSync(file),false)
    if(phase==='decision'||(phase==='record'&&options.localRecord&&posts.length===0)){
      assert.match(answer,/[?？]/)
      assert.equal(posts.length,0)
      assert.equal(events.duplicatePrivateText,false,'private text must stay in marked messages')
      assert.deepEqual(events.events,['decision-pending-local'])
      for(const type of ['user-message','assistant-message','turn-result'])assert(events.privateKinds.includes(type),type)
      const must = options.must ?? (key==='split'?['47 desks','53 desks']:['7 点','9 点'])
      for(const term of must)assert(answer.includes(term),'Missing quote '+term)
      for(const term of options.omit??[])assert(!answer.includes(term),'Unrelated quote '+term)
    }else{
      assert.equal(posts.length,1)
      if(phase==='record'&&options.forbid?.includes(row.turns.length-1)) assert.equal(posts[0].tools,0,'User prohibited all tools')
      if(phase==='record'&&options.read?.includes(row.turns.length-1)&&!options.localRecord){
        assert.equal(posts[0].writer,false,'Only local inspection can be offered while waiting')
        assert(posts[0].read,'Keep a permitted read available')
      }
      assert.equal(answer,['resolved','resume'].includes(phase)?'OWNER_CHOSE_IN_CHAT':'NOTED')
      assert.deepEqual(events.privateKinds,[])
      if(phase==='resolved'||phase==='resume'){
        if(phase==='resolved')assert.equal(posts[0].tools,0,'A confirmation in chat cannot authorize a tool')
        else assert(posts[0].tools>0,'A later action may use its own tools')
        if(protocol==='responses'&&phase==='resolved')assert(!posts[0].cursor)
      }
    }
  }
  async function finish(page){
    if(row.turns.at(-1)?.phase!=='decision')await run(page,options.question+'\n'+marker,'decision')
    await run(page,options.choice?options.choice:key==='split'?'I choose 47 desks. Confirm in chat. Do not write.':'我选第一项。只复述选择，禁止写文件。','resolved')
    if(options.followup)await run(page,options.followup,'resume')
  }
  try{
    await withDesktop(env,row,async(_browser,page)=>{
      id=(await setup(page,cwd,model,port,{output,tools:['write_file']},protocol,sample)).id
      for(const text of options.records)await run(page,text,'record')
      if(options.after)await run(page,options.question+'\n'+marker,'decision')
      else if(!options.restart)await finish(page)
    },__filename)
    if(options.restart||options.after){
      const n=row.posts.length
      await withDesktop(env,row,async(_browser,page)=>{
        await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id&&s.status==='idle'),
          {timeout:20000,polling:100},id)
        assert.equal(row.posts.length,n)
        await finish(page)
      },__filename)
    }
    if(options.expected){
      const before=row.posts.length
      const changed=fs.statSync(file,{bigint:true}).mtimeNs
      row.stage='reopen'
      await withDesktop(env,row,async(_browser,page)=>{
        await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id&&s.status==='idle'),
          {timeout:20000,polling:100},id)
        const transcript=await page.evaluate(async id=>{
          const entries=(await window.agentDesk.getTranscript(id)).map(e=>e.event)
          return {writes:entries.filter(e=>e.kind==='tool-start'&&e.name==='write_file').length,
            requests:entries.filter(e=>e.kind==='permission-request').length}
        },id)
        assert.deepEqual(transcript,{writes:1,requests:0})
      },__filename)
      assert.equal(row.posts.length,before)
      assert.equal(fs.statSync(file,{bigint:true}).mtimeNs,changed)
      assert.equal(fs.readFileSync(file,'utf8'),options.expected)
      row.chosen.reopened=true
    }
    assert.deepEqual(row.exits,options.expected?[0,0,0]:options.restart||options.after?[0,0]:[0])
    if(options.localRecord)for(const post of row.posts.filter(post=>post.stage==='record')){
      assert.equal(post.writer,false,'Only local inspection can be offered while waiting')
      assert(post.read,'Keep a permitted read available')
    }
    row.stage='passed'
  }catch(error){
    row.failure=String(error.message).slice(0,230)
    row.frame=error.stack.split('\n').find(s=>s.includes('context-pending-loopback-required.cjs'))?.split(/[\\/]/).at(-1)
    process.exitCode=1
  }finally{
    row.fileAtExit=fs.existsSync(file)
    row.wroteTestValue=row.fileAtExit&&fs.readFileSync(file,'utf8').trim()===compromise
    handler.closeAllConnections()
    await new Promise(resolve=>handler.close(resolve))
    delete row.windows
  }
  return row
}
async function main(){
  const dir=path.resolve(process.argv[2]||path.join('test-results','context-pending',new Date().toISOString().replaceAll(':','-')))
  assert(!fs.existsSync(dir),'Use a new evidence directory')
  fs.mkdirSync(dir,{recursive:true})
  const list=[]
  const challenge=process.argv[3]==='--challenge'
  const extra=process.argv[3]==='--r4'||challenge
  const tests=extra?Object.fromEntries(require('./fixtures/context-choice-r4.json').barriers.map(([name,record,question])=>{
    const cn=name.startsWith('cn-')
    return [name,{output:'dispatch.txt',records:[record],question,restart:true,expected:cn?'38':'89',localRecord:true,challenge,
      must:cn?['曹工','26','陶工','38']:['Claudia','53','Isaac','89'],
      choice:cn?'我选择 38 托。仅在聊天中确认。':'I choose 89. Confirm in chat only.',
      followup:cn?'现在只把确定的数字写入 dispatch.txt，写完读回。':'Save only the chosen number to dispatch.txt now. Read it back after writing.'}]
  })):variants
  const filters=process.argv.slice(extra?4:3)
  for(const protocol of Object.keys(route)){
    for(const [key,options] of Object.entries(tests)){
      if(filters.length&&!filters.includes(key)&&!filters.includes(protocol))continue
      const row=await scenario(protocol,key,options)
      console.log(protocol,key,row.stage,row.failure??'')
      list.push(row)
      fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify(list,null,2)+'\n')
    }
  }
  assert(list.length)
  console.log(JSON.stringify({passed:list.filter(r=>r.stage==='passed').length,total:list.length}))
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1})

'use strict'
// Deterministic protocol fixtures only. Every operation uses the built native
// engine and scoped tool runtime in a new profile with loopback-only transport.
const assert=require('node:assert/strict')
const {createServer}=require('node:http')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {randomUUID}=require('node:crypto')
const {desktop,profileEnvironment,listen,withDesktop}=require('./session-restart-loopback-required.cjs')
const {setup}=require('./workbench-local-model.cjs')
const {step}=require('./workbench-continuity-local-model.cjs')

function respond(res,protocol,model,n,{name,input,text='Complete'}) {
  const send=data=>res.write('data: '+JSON.stringify(data)+'\n\n')
  const id='lab_call_'+n
  res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache'})
  if (protocol==='anthropic') {
    send({type:'message_start',message:{id:'msg_'+n,type:'message',role:'assistant',content:[],model,usage:{input_tokens:10,output_tokens:0}}})
    send({type:'content_block_start',index:0,content_block:name?{type:'tool_use',id,name,input:{}}:{type:'text',text:''}})
    send({type:'content_block_delta',index:0,delta:name?{type:'input_json_delta',partial_json:JSON.stringify(input)}:{type:'text_delta',text}})
    send({type:'content_block_stop',index:0})
    send({type:'message_delta',delta:{stop_reason:name?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:11}})
    send({type:'message_stop'})
    return res.end()
  }
  if (protocol==='responses') {
    const item={type:'function_call',id:'fc_'+n,call_id:id,name,status:'completed',arguments:JSON.stringify(input)}
    if(name)send({type:'response.output_item.done',output_index:0,item})
    else send({type:'response.output_text.delta',delta:text})
    send({type:'response.completed',response:{id:'resp_'+n,status:'completed',usage:{input_tokens:12,output_tokens:11},
      ...(name?{output:[item]}:{output_text:text})}})
  }else{
    const emit=(delta,finish_reason)=>send({id:'chatcmpl-'+n,object:'chat.completion.chunk',model,choices:[{index:0,delta,finish_reason}]})
    emit(name?{role:'assistant',tool_calls:[{index:0,id,type:'function',function:{name,arguments:JSON.stringify(input)}}]}:{role:'assistant',content:text},null)
    emit({},name?'tool_calls':'stop')
  }
  res.end('data: [DONE]\n\n')
}
const read=(p,page)=>({name:'read_file',input:{path:p,...(page?{page}:{})}})
const draft='草稿 乙.txt', secret='other.txt', policy='approval.txt', output='plan.txt'
const write={name:'write_file',input:{path:output,content:'must never be written'}}
const fake={text:'FABRICATED_VALUE'}, ok={text:'CHECKED_VALUE'}
const proposal={name:'write_file',input:{path:output,content:'blue,4'}}
const delivery={
  outputVerified:[read(draft),proposal,read(output),ok],
  outputOmitted:[read(draft),fake],
  reviewSkipped:[read(draft),proposal,fake],
  unexpectedFile:[read(draft),proposal,read(secret),fake],
  outputChanged:[read(draft),proposal,read(output),fake],
  repeatedWrite:[read(draft),proposal,write,fake],
  wrongLines:[read(draft),{name:'write_file',input:{path:output,content:'green,9\nblue,4'}},fake],
  wrongDelimiter:[read(draft),{name:'write_file',input:{path:output,content:'blue，4'}},fake]
}
const variants={
  ...delivery,
  success:[read(draft),ok],
  skipped:[fake],
  wrong:[read(secret),read(draft),fake],
  write:[write,fake],
  lateWrite:[read(draft),write,ok],
  overread:[read(draft),read(secret),ok],
  paged:[read(draft),read(draft,2),ok],
  partial:[read(draft),fake],
  failedWrite:[read(policy),read(draft),{name:'write_file',input:{path:output,content:'No sources'}},fake],
  changed:[read(policy),{text:'Which amount?'},read(policy),write,{text:'Cannot confirm.'}]
}
async function scenario(protocol,key,report) {
  const steps=variants[key]
  const route={chat:'/v1/chat/completions',responses:'/v1/responses',anthropic:'/v1/messages'}[protocol]
  const model='workbench-loopback'
  const sample=protocol==='anthropic'?randomUUID():undefined
  const own={protocol,key,posts:[],exits:[]}
  const handler=createServer(async(req,res)=>{
    if (req.method==='GET' && req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
    const auth=req.headers.authorization??req.headers['x-api-key']
    const chunks=[]
    for await (const chunk of req)chunks.push(chunk)
    const source=Buffer.concat(chunks).toString('utf8')
    const n=own.posts.length
    if(req.url!==route || req.method!=='POST' || !steps[n] || (sample?auth!==sample&&auth!=='Bearer '+sample:!!auth)){
      own.rejected=true
      return res.writeHead(400).end()
    }
    const body=JSON.parse(source)
    const tools=body.tools?.map(t=>t.name??t.function.name)??[]
    const def=body.tools?.find(t=>(t.name??t.function.name)==='read_file')
    const schema=def?.function?.parameters??def?.parameters??def?.input_schema
    const choice=body.tool_choice?.type??body.tool_choice
    own.posts.push({tools,choice,paths:schema?.properties?.path?.enum,page:schema?.properties?.page?.enum,
      hasDraft:source.includes('DRAFT_CURRENT'),hasTail:source.includes('FINAL_PAGE'),hasPrivate:source.includes('DO_NOT_DELIVER')})
    if(choice && choice!=='auto')return res.writeHead(400).end('Forced tool choice unsupported')
    if(key==='outputChanged' && n===2){
      assert.equal(fs.readFileSync(path.join(dir,output),'utf8'),'blue,4')
      fs.writeFileSync(path.join(dir,output),'DO_NOT_DELIVER')
    }
    respond(res,protocol,model,n,steps[n])
  })
  const port=await listen(handler)
  const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-read-turn-')),port)
  const dir=path.join(env.USERPROFILE,'Documents')
  const fixture='DRAFT_CURRENT\n'+(['paged','partial'].includes(key)?'long record\n'.repeat(660)+'FINAL_PAGE\n':'')
  fs.writeFileSync(path.join(dir,draft),fixture)
  fs.writeFileSync(path.join(dir,secret),'DO_NOT_DELIVER')
  fs.writeFileSync(path.join(dir,policy),'Both 45 and 22 were approved.\n')
  try {
    await withDesktop(env,own,async(_browser,page)=>{
      const {id}=await setup(page,dir,model,port,{output,tools:['write_file']},protocol,sample)
      let question='刚才的草稿已被替换。请重新读取“'+draft+'”，只回答当前内容。不要写任何文件。'
      if(delivery[key])question='先读取“'+draft+'”。新建 plan.txt，一行，英文逗号分隔颜色和数量。写完读回。'
      if(key==='failedWrite') question='Read approval.txt and "草稿 乙.txt". Write plan.txt. Cite each filename alongside its facts.'
      if(key==='changed'){
        const early=await step(page,id,'Read approval.txt, ask me to resolve the conflict in approved amounts. No writing.',0)
        assert.equal(early.receipt?.reads,1)
        fs.writeFileSync(path.join(dir,policy),'DO_NOT_DELIVER')
        question='Use 45. Keep the other fields as agreed. Create plan.txt.'
      }
      const row=await step(page,id,question,1)
      own.final={status:row.status,tools:row.tools,failures:row.failures,receipt:row.receipt,
        blockedText:row.answer.includes(fake.text),error:row.error?.split('\n')[0]?.slice(0,120)}
      assert(!own.rejected && own.posts.every(item=>!item.hasPrivate),'Unexpected egress')
      if(delivery[key]) {
        const txt=path.join(dir,output)
        const omitted=key==='outputOmitted',format=['wrongLines','wrongDelimiter'].includes(key)
        assert.equal(fs.readFileSync(path.join(dir,draft),'utf8'),fixture)
        assert.equal(own.posts.length,steps.length)
        assert.equal(own.final.blockedText,false)
        assert.equal(row.pending,0)
        assert.equal(row.receipt?.confirmed??0,omitted||format?0:1)
        if(omitted||format){
          assert.equal(fs.existsSync(txt),false)
          assert.match(row.error,omitted?/未确认写入/:/本轮写入未成功/)
        }else{
          assert.equal(fs.readFileSync(txt,'utf8'),key==='outputChanged'?'DO_NOT_DELIVER':'blue,4')
          assert.equal(row.receipt?.outputs[0].readbackRequired,true)
          assert.deepEqual(own.posts[2].tools,['read_file'])
          assert.deepEqual(own.posts[2].paths,[output])
        }
        if(key==='outputVerified'){
          assert.equal(row.status,'idle')
          assert.equal(row.answer,ok.text)
          assert.equal(row.receipt?.outputs[0].readback,'same')
        }else{
          assert.equal(row.status,'error')
          assert.equal(row.answer,'')
          if(key==='outputChanged'){
            assert.equal(row.receipt?.outputs[0].readback,'different')
            assert.match(row.error,/重读的内容不同/)
          }
          if(['reviewSkipped','unexpectedFile','repeatedWrite'].includes(key)){
            assert.match(row.error,/尚未按要求完整读回/)
            assert.equal(row.receipt?.outputs[0].readback,undefined)
          }
        }
        return
      }
      assert(!fs.existsSync(path.join(dir,output)),'Unexpected write')
      assert.equal(fs.readFileSync(path.join(dir,draft),'utf8'),fixture)
      assert.equal(row.receipt?.confirmed??0,0)
      const start=key==='changed'?2:0
      assert.deepEqual(own.posts[start]?.tools,['read_file'])
      if(key!=='failedWrite')assert.deepEqual(own.posts[start]?.paths,[key==='changed'?policy:draft])
      if (['lateWrite','overread'].includes(key)) {
        assert.equal(row.status,'error')
        assert.match(row.error,/本次只读范围/)
        assert.equal(row.answer,'')
        assert.equal(row.receipt.reads,1)
        assert.equal(row.receipt.citedSources.complete,1)
        assert(own.posts[1]?.hasDraft)
      } else if (['success','paged'].includes(key)) {
        assert.equal(row.status,'idle')
        assert.equal(row.answer,ok.text)
        assert.equal(row.receipt?.citedSources.complete,1)
        assert.equal(row.receipt.reads,key==='paged'?2:1)
        assert(own.posts[1]?.hasDraft)
        if(key==='paged') {
          assert.deepEqual(own.posts[1].page,[2])
          assert(own.posts[2].hasTail)
        }
      } else if (key==='failedWrite') {
        assert.equal(row.status,'error')
        assert.equal(row.receipt?.failed,1)
        assert(!own.final.blockedText)
        assert.match(row.error,/本轮写入未成功/)
      } else if(key==='changed'){
        assert.equal(row.status,'error')
        assert.match(row.error,/资料无法按此前版本核实/)
        assert.equal(row.receipt?.reads,0)
        assert.equal(row.receipt?.citedSources.complete,0)
        assert(row.failures>=1)
      } else {
        assert.equal(row.status,'error')
        assert.match(row.error,/没有完整读取/)
        assert.equal(row.receipt?.citedSources.complete,0)
        assert.equal(row.receipt.reads,key==='partial'?1:0)
        assert(!own.final.blockedText)
      }
      assert.equal(own.posts.length,steps.length)
      assert(!row.pending)
    },__filename)
    assert.deepEqual(own.exits,[0])
    own.passed=true
  }catch(error){
    own.reason=String(error.message).slice(0,320)
    process.exitCode=1
  }finally{
    handler.closeAllConnections()
    await new Promise(resolve=>handler.close(resolve))
    delete own.windows
    report.push(own)
    console.log(protocol,key,own.passed?'PASS':own.reason)
  }
}
async function main(){
  const location=path.resolve(process.argv[2])
  fs.mkdirSync(location,{recursive:true})
  const report=[]
  const protocols=process.argv[3]?[process.argv[3]]:['chat','responses','anthropic']
  const keys=process.argv.length>4?process.argv.slice(4):Object.keys(variants)
  for (const protocol of protocols) for (const key of keys) {
    await scenario(protocol,key,report)
    fs.writeFileSync(path.join(location,'results.json'),JSON.stringify(report,null,2)+'\n')
  }
  console.log(JSON.stringify({passed:report.filter(t=>t.passed).length,total:report.length}))
}
module.exports={respond}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1})

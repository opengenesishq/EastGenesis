'use strict'
// Run after electron-vite build. All three native adapters receive the same
// invalid two-write response inside fresh profiles. No external provider.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { profileEnvironment,listen,withDesktop } = require('./session-restart-loopback-required.cjs')
const { setup } = require('./workbench-local-model.cjs')
const { step } = require('./workbench-continuity-local-model.cjs')
const { respond } = require('./workbench-followup-loopback-required.cjs')
const files=['costs.py','margins.py']
const source='# fixture\ndef price(base):\n    return base + 10\n'
const model='offline-review'
const prompt='依次修改 costs.py 和 margins.py。加价由 10 改为 11。逐个读取、修改、读回。'
const read={name:'read_file',input:{path:files[0]}}
const name='search_replace'
const input={file_path:files[0],replacements:[{old_str:'    return base + 10',new_str:'    return base + 11'}]}
function batch(res,protocol) {
  res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache'})
  const send=data=>res.write('data: '+JSON.stringify(data)+'\n\n')
  const calls=['duplicate-a','duplicate-b']
  if (protocol==='anthropic') {
    send({type:'message_start',message:{id:'msg_2',type:'message',role:'assistant',content:[],model,usage:{input_tokens:10,output_tokens:0}}})
    for (const [index,id] of calls.entries()) {
      send({type:'content_block_start',index,content_block:{type:'tool_use',id,name,input:{}}})
      send({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:JSON.stringify(input)}})
      send({type:'content_block_stop',index})
    }
    send({type:'message_delta',delta:{stop_reason:'tool_use',stop_sequence:null},usage:{output_tokens:11}})
    send({type:'message_stop'})
    return res.end()
  }
  if (protocol==='responses') {
    const output=calls.map((call_id,index)=>({type:'function_call',id:'fc_2_'+index,call_id,name,status:'completed',arguments:JSON.stringify(input)}))
    for (const [output_index,item] of output.entries())send({type:'response.output_item.done',output_index,item})
    send({type:'response.completed',response:{id:'resp_2',status:'completed',output,usage:{input_tokens:12,output_tokens:11}}})
  } else {
    const emit=(delta,finish_reason)=>send({id:'chatcmpl-2',object:'chat.completion.chunk',model,choices:[{index:0,delta,finish_reason}]})
    emit({role:'assistant',tool_calls:calls.map((id,index)=>({index,id,type:'function',function:{name,arguments:JSON.stringify(input)}}))},null)
    emit({},'tool_calls')
  }
  res.end('data: [DONE]\n\n')
}
async function run(protocol) {
  const route={chat:'/v1/chat/completions',responses:'/v1/responses',anthropic:'/v1/messages'}[protocol]
  const token=protocol==='anthropic'?randomUUID():undefined
  const row={protocol,posts:[],exits:[],unexpected:0}
  const server=createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model}]}))
    const auth=req.headers.authorization??req.headers['x-api-key']
    const chunks=[]
    for await(const chunk of req)chunks.push(chunk)
    if(req.url!==route||req.method!=='POST'||(token?auth!==token&&auth!=='Bearer '+token:!!auth)||row.posts.length>1){
      row.unexpected++
      return res.writeHead(400).end()
    }
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
    row.posts.push(body.tools?.map(t=>t.function?.name??t.name)??[])
    if(row.posts.length===1)respond(res,protocol,model,0,read)
    else batch(res,protocol)
  })
  const port=await listen(server)
  const env=profileEnvironment(fs.mkdtempSync(join(tmpdir(),'eg-review-wire-')),port)
  const dir=join(env.USERPROFILE,'Documents')
  try {
    for (const file of files)fs.writeFileSync(join(dir,file),source,{flag:'wx'})
    await withDesktop(env,row,async(_browser,page)=>{
      const meta=await setup(page,dir,model,port,{output:files[0],tools:[name]},protocol,token)
      assert.equal(meta.cwd,dir)
      const result=await step(page,meta.id,prompt,0)
      row.error=result.error
      row.reads=result.receipt?.reads
      row.confirmed=result.receipt?.confirmed
      row.pending=result.pending
      row.dispatched=result.tools.map(t=>t.name)
      row.unchanged=files.every(file=>fs.readFileSync(join(dir,file),'utf8')===source)
      assert.deepEqual(row.posts,[['read_file'],['search_replace']])
      assert.match(row.error,/本批操作均未执行/)
      assert.deepEqual(row.dispatched,['read_file'])
      assert.equal(row.reads,1)
      assert.equal(row.confirmed,0)
      assert.equal(row.pending,0)
      assert(row.unchanged)
    })
    assert.deepEqual(row.exits,[0])
    assert.equal(row.unexpected,0)
    row.passed=true
  }catch(e){
    row.passed=false
    console.error(protocol,e.message,String(row.error??'').slice(0,120))
    process.exitCode=1
  }finally{ server.closeAllConnections();server.close() }
  return row
}
Promise.all(['chat','responses','anthropic'].map(run)).then(rows=>console.log(JSON.stringify(rows))).catch(e=>{console.error(e);process.exitCode=1})

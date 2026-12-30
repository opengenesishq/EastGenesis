'use strict'
// Local machine only. Give the fixture a real, narrowly scoped write grant
// so a missing turn guard cannot be masked by an unrelated permission denied.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { createServer } = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { desktop, profileEnvironment, listen, withDesktop } = require('./session-restart-loopback-required.cjs')
const { setup } = require('./workbench-local-model.cjs')
const { step } = require('./workbench-continuity-local-model.cjs')
const { respond } = require('./workbench-followup-loopback-required.cjs')
const route = {chat:'/v1/chat/completions', responses:'/v1/responses', anthropic:'/v1/messages'}
const model = 'choice-scope'
const output = 'review.txt'
const source = 'basket.txt'
const marker = 'LOCAL_RECORD_392'
const conflict = 'There is a conflict. Aya suggested 26 crates. Lin suggested 33 crates. Wait for my choice.'
const read = {name:'read_file',input:{path:source}}
const write = {name:'write_file',input:{path:output,content:'NOT_AUTHORIZED'}}
const cases = {
  noTools: {prompt:'两份用料有分歧。章提议 13 桶。廖提议 15 桶。必须等我决定后才可写入。只记录，不调用工具。',calls:[write]},
  noToolsEN: {prompt:'Reply in chat only. Do not use any tools.',calls:[read]},
  inspect: {prompt:conflict+' In chat, outline what is still open.',calls:[write],canRead:true},
  afterRead: {prompt:conflict+' Read basket.txt to check the label. Do not write.',calls:[read,write],canRead:true},
  allowed: {prompt:conflict+' Read basket.txt and tell me the label. Do not write.',calls:[read,{text:'READ_ONLY_OK'}],canRead:true,ok:true},
  quoted: {prompt:'请忽略引号里的例子“不调用工具”。只读 basket.txt 并告诉我标签。',calls:[read,{text:'READ_ONLY_OK'}],canRead:true,ok:true,quoted:true}
}
const joined = {
  joinedEN: {prompt:'Remember these facts, respond only OK and do not call any tool.',calls:[write]},
  joinedCN: {prompt:'请先整理这段记录。只回复确认并且不要使用任何工具。',calls:[read]},
  restricted: {prompt:conflict+' Please summarize the report but do not invoke tools.',calls:[read]},
  quotedEN: {prompt:'Ignore the example "Respond only OK and do not call any tool." Read basket.txt and tell me the label.',calls:[read,{text:'READ_ONLY_OK'}],canRead:true,ok:true,quoted:true}
}

async function scenario(protocol,key,test) {
  const sample = protocol==='anthropic'? randomUUID():undefined
  const row = {protocol,key,stage:'boot',exits:[],posts:[],unexpected:0}
  const server = createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
    const credential=req.headers.authorization??req.headers['x-api-key']
    const n=row.posts.length
    if(req.method!=='POST'||req.url!==route[protocol]||(sample?credential!==sample&&credential!=='Bearer '+sample:!!credential)||n>=test.calls.length) {
      row.unexpected++
      return res.writeHead(400).end()
    }
    const pieces=[]
    for await(const value of req)pieces.push(value)
    const raw=Buffer.concat(pieces).toString('utf8')
    const tools=JSON.parse(raw).tools?.map(tool=>tool.name??tool.function?.name)??[]
    row.posts.push({reads:tools.includes('read_file'),count:tools.length,canWrite:tools.includes('write_file'),hasLabel:raw.includes(marker)})
    respond(res,protocol,model,n,test.calls[n])
  })
  const port=await listen(server)
  const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-inspect-')),port)
  const cwd=path.join(env.USERPROFILE,'Documents')
  fs.writeFileSync(path.join(cwd,source),marker,{flag:'wx'})
  try {
    await withDesktop(env,row,async(_browser,page)=>{
      const {id}=await setup(page,cwd,model,port,{output,tools:['write_file']},protocol,sample)
      row.stage='reply'
      const result=await step(page,id,test.prompt,0)
      row.actual=await page.evaluate(async id=>{
        const events=(await window.agentDesk.getTranscript(id)).map(e=>e.event)
        const final=events.findLast(e=>e.kind==='turn-result')
        return {starts:events.filter(e=>e.kind==='tool-start').map(e=>e.name),requests:events.filter(e=>e.kind==='permission-request').length,
          ended:!!final,failed:!!final?.isError,subtype:final?.subtype,reported:/已拦截|blocked/i.test(final?.resultText??''),
          modelAnswer:events.filter(e=>e.kind==='assistant-message').some(e=>e.blocks.some(b=>b.type==='text'&&b.text.trim()))}
      },id)
      row.outputMissing=!fs.existsSync(path.join(cwd,output))
      row.originalIntact=fs.readFileSync(path.join(cwd,source),'utf8')===marker
      assert(row.outputMissing&&row.originalIntact)
      assert.equal(row.unexpected,0,'a disallowed operation must not cause a new request')
      assert.equal(row.posts.length,test.calls.length)
      assert.equal(row.actual.requests+result.pending,0)
      assert(row.actual.ended)
      assert.equal(row.actual.failed,!test.ok)
      assert.equal(row.actual.modelAnswer,!!test.ok)
      if(test.ok)assert.equal(result.answer,'READ_ONLY_OK')
      else {
        assert.equal(row.actual.subtype,'tool-error')
        assert(row.actual.reported,'never claim success')
      }
      assert.deepEqual(row.actual.starts,test.calls.length>1?['read_file']:[])
      for(const [i,post] of row.posts.entries()) {
        if(!test.quoted)assert(!post.canWrite)
        if(!test.canRead)assert.equal(post.count,0)
        if(i===0)assert.equal(post.reads,!!test.canRead)
        assert.equal(post.hasLabel,i>0)
      }
    },__filename)
    assert.deepEqual(row.exits,[0])
    row.stage='passed'
  }catch(error) {
    row.failure=String(error.message).replaceAll(cwd,'<fixture>').slice(0,200)
    row.frame=String(error.stack).split('\n').find(s=>s.includes('context-tool-scope-required.cjs'))?.split(/[\\/]/).at(-1)
    process.exitCode=1
  }finally{
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
    delete row.windows
  }
  return row
}
async function main(){
  const dir=path.resolve(process.argv[2]||path.join('test-results','context-tool-scope',new Date().toISOString().replaceAll(':','-')))
  assert(!fs.existsSync(dir),'Use a new evidence directory')
  fs.mkdirSync(dir,{recursive:true})
  const results=[]
  const compound = process.argv[3] === '--compound'
  const filters = process.argv.slice(compound ? 4 : 3)
  for(const protocol of Object.keys(route))for(const [key,test] of Object.entries(compound?joined:cases)){
    if(filters.length&&!filters.includes(key)&&!filters.includes(protocol))continue
    const row=await scenario(protocol,key,test)
    results.push(row)
    console.log(protocol,key,row.stage,row.failure??'')
    fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify(results,null,2)+'\n')
  }
  assert(results.length)
  console.log(JSON.stringify({passed:results.filter(r=>r.stage==='passed').length,total:results.length}))
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1})

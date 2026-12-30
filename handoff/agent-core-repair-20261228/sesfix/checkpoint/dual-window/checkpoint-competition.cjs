#!/usr/bin/env node
'use strict'
// Copy beside session-restart-loopback-required.cjs in the isolated build.
// node scripts/checkpoint-competition.cjs shared|distinct|edit|mixed
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createServer } = require('node:http')
const { setTimeout: pause } = require('node:timers/promises')
const { desktop, profileEnvironment, listen, withDesktop, element, click, view } =
  require('./session-restart-loopback-required.cjs')
const mode = process.argv[2]
const wait = { timeout: 15000, polling: 100 }
const marks = ['FIRST-599','TRACE-599','ASK-431','REPLY-431','EDIT-082','ANSWER-082']
const send = (page,id,mark) => page.evaluate((id,t) => window.agentDesk.sendMessage(id,t),id,mark)
const status = (page,id) => page.evaluate(async id => {
  const meta = (await window.agentDesk.listSessions()).find(x=>x.id===id)
  return { status:meta.status,retryPrompt: /重新预览/.test(meta.lastError||'') }
},id)
const preview = (page,id) => page.evaluate(async id => {
  const api = window.agentDesk
  const key=(await api.getTranscript(id)).filter(e=>e.event.kind==='checkpoint').at(-1)?.event.messageId
  if(!key) throw Error('No checkpoint')
  const p = await api.restoreCheckpoint(id,key,'chat',true)
  if(!p.canRewind || !p.previewToken) throw Error('No preview')
  return {checkpointId:key,previewToken:p.previewToken}
},id)
const revise=(page,id,receipt)=>page.evaluate(async(id,r,text)=>{
  const api=window.agentDesk
  const messages=async()=>JSON.stringify((await api.getTranscript(id))
    .filter(e=>['user-message','assistant-message'].includes(e.event.kind)))
  const before=await messages()
  const response=await api.sendMessageWithReceipt(id,{text},r)
  return {applied:response.accepted,preserved:before===await messages()}
},id,receipt,marks[4])
const restore=(page,id,receipt)=>page.evaluate(async(id,r)=>{
  const result=await window.agentDesk.restoreCheckpoint(id,r.checkpointId,'chat',false,r.previewToken)
  return {applied:result.applied,needsPreview:/重新预览/.test(result.error||'')}
},id,receipt)
const visible=async(pages,tokens)=>Promise.all(pages.map(page=>page.waitForFunction(
  marks=>marks.every(mark=>document.querySelector('.chat-scroll')?.innerText.includes(mark)),wait,tokens)))
const count=(page,id)=>page.evaluate(async id=>{
  const items=await window.agentDesk.getTranscript(id)
  const count=kind=>items.filter(e=>e.event.kind===kind).length
  return {users:count('user-message'),replies:count('assistant-message'),restores:count('checkpoint-restore')}
},id)
const ready=async(page,id)=>page.waitForFunction(async id=>(await window.agentDesk.listSessions())
  .find(m=>m.id===id)?.status==='idle',wait,id)
function provider(result){
  return createServer(async (req,resp)=>{
    if(req.method==='GET'&&req.url==='/v1/models') return resp.writeHead(200,{'content-type':'application/json'})
      .end(JSON.stringify({data:[{id:'eg-local-only',object:'model'}]}))
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'){
      result.unexpected++
      return resp.writeHead(404).end()
    }
    const chunks=[]
    for await (const chunk of req) chunks.push(chunk)
    const messages=JSON.stringify(JSON.parse(Buffer.concat(chunks).toString('utf8')).messages)
    result.posts.push({auth:Boolean(req.headers.authorization||req.headers['x-api-key']),
      contains:marks.map(mark=>messages.includes(mark))})
    const content=messages.includes(marks[4])?marks[5]:messages.includes(marks[2])?marks[3]:marks[1]
    const emit=(delta,finish_reason)=>resp.write('data: '+JSON.stringify({id:'chatcmpl-'+result.posts.length,
      object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]})+'\n\n')
    resp.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache'})
    emit({role:'assistant',content},null)
    emit({},'stop')
    resp.end('data: [DONE]\n\n')
  })
}
async function run(){
  assert(['shared','distinct','edit','mixed'].includes(mode))
  const result={mode,passed:false,stage:'start',mainSha256:createHash('sha256').update(
    fs.readFileSync(path.join(__dirname,'../out/main/index.js'))).digest('hex'),exits:[],posts:[],unexpected:0}
  const server=provider(result)
  try{
    const port=await listen(server)
    const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-checkpoint-test-')),port)
    await withDesktop(env,result,async(browser,main)=>{
      result.stage='isolated-session'
      const id=await main.evaluate(async(port,cwd)=>{
        const api=window.agentDesk
        if((await api.listProviders()).length||(await api.listSessions()).length) throw Error('Profile not empty')
        const p=await api.createProvider({name:'Local fixture',baseUrl:'http://127.0.0.1:'+port+'/v1',
          authMode:'none',engine:'openai',openaiProtocol:'chat',models:['eg-local-only']})
        if(!p.ready||p.hasToken)throw Error('Provider unavailable')
        return (await api.createSession({cwd,model:'eg-local-only',providerId:p.id,routingScope:'fixed',
          engine:'openai',taskStrategy:'view',title:'Two windows',unassigned:true})).id
      },port,path.join(env.USERPROFILE,'Documents'))
      await ready(main,id)
      result.stage='open-windows'
      assert(await send(main,id,marks[0]))
      await ready(main,id)
      await main.reload({waitUntil:"domcontentloaded"})
      const card='[data-session-id="'+id+'"] .session-card-open'
      await element(main,card)
      await click(main,card)
      await element(main,'.composer-input')
      await main.evaluate(id=>window.agentDesk.openTaskWindow(id),id)
      const target=await browser.waitForTarget(t=>t.type()==='page'&&t!==main.target()&&t.url().startsWith('file:'),{timeout:15000})
      const task=await target.page()
      await element(task,'[data-task-window-session="'+id+'"] .composer-input')
      const pages=[main,task]
      await visible(pages,marks.slice(0,2))
      result.stage='new-message-after-preview'
      const old=await preview(task,id)
      assert(await send(main,id,marks[2]))
      await ready(main,id)
      await visible(pages,marks.slice(0,4))
      result.stage='stale-edit'
      result.stale={...await revise(task,id,old),...await status(main,id),...await count(task,id),posts:result.posts.length}
      assert(!result.stale.applied&&result.stale.preserved&&result.stale.posts===2)
      assert(result.stale.users===2&&result.stale.replies===2&&result.stale.restores===0)
      await visible(pages,marks.slice(0,4))
      result.stage='two-previews'
      const primary=await preview(main,id)
      const secondary=mode==='shared'?primary:await preview(task,id)
      assert(primary.checkpointId===secondary.checkpointId)
      assert((primary.previewToken===secondary.previewToken)===(mode==='shared'))
      result.stage='race'
      result.decisions=await Promise.all([
        (mode==='edit'||mode==='mixed'?revise:restore)(main,id,primary),
        (mode==='edit'?revise:restore)(task,id,secondary)
      ])
      assert.equal(result.decisions.filter(r=>r.applied===true).length,1)
      const expectEdit=mode==='edit'||(mode==='mixed'&&result.decisions[0].applied)
      if(expectEdit)await visible(pages,marks.slice(4))
      result.stage='verify'
      await pause(350)
      result.after={...await status(main,id),...await count(main,id),posts:result.posts.length}
      result.rendered=await Promise.all(pages.map(async page=>(await view(page,marks)).visible))
      assert.equal(result.after.restores,1)
      assert.equal(result.after.posts,expectEdit?3:2)
      assert.equal(result.after.users,expectEdit?2:1)
      assert.equal(result.after.replies,expectEdit?2:1)
      assert.equal(result.unexpected,0)
      assert(result.posts.every(p=>!p.auth))
      for(const values of result.rendered) assert.deepEqual(values,[true,true,false,false,expectEdit,expectEdit])
      if(expectEdit)assert.deepEqual(result.posts[2].contains,[true,true,false,false,true,false])
      if(mode==='shared'||mode==='distinct')assert(result.decisions.some(d=>!d.applied&&d.needsPreview))
      result.stage='complete'
    },__filename)
    result.passed=true
  }catch(error){
    delete result.windows
    result.errorKind=error.name
    result.errorLine=error.stack?.match(/checkpoint-competition\.cjs:(\d+)/)?.[1]??'unknown'
    process.exitCode=1
  }finally{
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
    console.log(JSON.stringify(result,null,2))
  }
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else run().catch(()=>{process.exitCode=1})


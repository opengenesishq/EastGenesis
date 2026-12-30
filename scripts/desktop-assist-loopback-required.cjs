'use strict'
// Production main/preload/renderer + anonymous loopback transport + a real,
// uniquely titled WinForms window owned by this test. Never use host data.
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const assert=require('node:assert/strict')
const {createServer}=require('node:http')
const {setTimeout:pause}=require('node:timers/promises')
const {performance}=require('node:perf_hooks')
const {desktop,profileEnvironment,listen,withDesktop,element,click}=require('./session-restart-loopback-required.cjs')
const {openFixture}=require('./desktop-assist-fixture.cjs')

function fixtureProvider(result,mode,model,protocol='chat',sample) {
  const route={chat:'/v1/chat/completions',responses:'/v1/responses',anthropic:'/v1/messages'}[protocol]
  return createServer(async(request,response)=>{
    if(request.method==='GET' && request.url==='/v1/models') return response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
    if(request.method!=='POST'||request.url!==route) { result.unexpected++;return response.writeHead(404).end() }
    const parts=[]
    for await(const part of request) parts.push(part)
    const source=Buffer.concat(parts).toString('utf8')
    const body=JSON.parse(source)
    const tools=body.tools?.map(t=>t.function?.name??t.name)??[]
    const n=result.posts.length
    const history=body.messages??body.input
    const user=history.find(m=>m.role==='user')
    const text=typeof user?.content==='string'?user.content:user?.content?.find(m=>m.type==='text'||m.type==='input_text')?.text
    const lastTool=history.filter(m=>m.role==='tool').at(-1)
    const lastResult=lastTool?.content??history.findLast(m=>m.type==='function_call_output')?.output??
      history.flatMap(m=>Array.isArray(m.content)?m.content:[]).findLast(m=>m.type==='tool_result')?.content
    const auth=request.headers.authorization || request.headers['x-api-key']
    const post={n,tools,auth:sample?(auth!==sample && auth!=='Bearer '+sample):!!auth,
      privateData:/TEST_PERSONAL_RULE_NEVER_SHARE|ORIGINAL_PRIVATE_VALUE|data:image|data:audio|East test |win32:|\b[A-F0-9]{64}\b/.test(source),
      scoped:!/(Draft workshop|Offline copy|Save draft|Change page|Pending)/.test(source)&&source.includes('Project name'),
      bytes:Buffer.byteLength(source),selected:!!text&&/用户指向的控件 ref|User pointed to ref/.test(text)}
    result.posts.push(post)
    const emit=(delta,finish_reason)=>response.write('data: '+JSON.stringify({
      id:'chatcmpl-desktop-'+n,object:'chat.completion.chunk',model,choices:[{index:0,delta,finish_reason}]
    })+'\n\n')
    response.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache'})
    let controls
    try{
      const data=n===0?JSON.parse(text.split(/窗口控件数据 |Window controls /).at(-1).split('\n')[0]):JSON.parse(Array.isArray(lastResult)?lastResult[0].text:lastResult)
      controls=data.controls
      if(n===0 && result.preflight) {
        post.exactPreview=result.preflight.partial===data.partial && Array.isArray(controls) &&
          controls.length===result.preflight.controls.length && controls.every((c,i)=>{
            const rendered=result.preflight.controls[i]
            return rendered.ref===c.ref && rendered.label===c.label &&
              rendered.description===[c.role,c.state,c.actions?.join(', ')].filter(Boolean).join(' · ') &&
              Object.keys(c).every(key=>['ref','role','label','actions','state'].includes(key))
          })
      }
      post.observed=data.observed
      if(data.shown) post.shown=true
    } catch {post.parseFailed=true; post.reason=String(lastResult??'').slice(0,120)}
    const ref=label=>controls?.find(item=>item.label===label)?.ref
    if(mode.startsWith('relay-')){
      post.single=!/(DRAFT_MUST_STAY_LOCAL|Show grid|Save draft|Change page|Project name|Draft workshop|Pending)/.test(source)&&
        (!controls||controls.length===1&&controls[0].label==='Offline copy')
      post.controls=controls?.length
      if(controls?.length===1)post.readback=controls[0].state
    }
    const relayClick=['gui_click',{ref:ref('Offline copy')}]
    const plan=mode==='relay-guide'?[['gui_point',{ref:ref('Offline copy')}]]
      :mode==='relay-other'?[['gui_click',{ref:'1.4'}]]
      :mode==='relay-type'?[['gui_type',{ref:ref('Offline copy'),text:'BLOCKED'}]]
      :mode==='relay-repeat'?[relayClick,relayClick]
      :mode==='relay-blockguide'?[relayClick]
      :mode==='relay-refresh'?[['gui_list_windows',{}],relayClick]
      :mode.startsWith('relay-')?[relayClick]
      :mode==='scope'?[['gui_type',{ref:ref('Project name'),text:'原型 Alpha'}],['gui_click',{ref:'2.4'}]]
      :/^guide-(practice|cancel|closed|timeout|revoke)$/.test(mode)?[['gui_point',{ref:ref('Offline copy')}]]
      :mode==='guide'?[['gui_point',{ref:ref('Save draft')}]]
      :mode==='escape'?[['write_file',{path:'forbidden.txt',content:'REFUSED'}]]
      :mode==='stale'?[['gui_type',{ref:ref('Project name'),text:'回归样例'}],['gui_click',{ref:'1.4'}]]
      :mode==='invalid'?[['gui_click',{ref:ref('Save draft'),x:700,y:900}]]
      :mode==='guide-write'?[['gui_click',{ref:ref('Save draft')}]]
      :mode==='uncertain'?[['gui_click',{ref:ref('Change page')}]]
      :['approve','midstop'].includes(mode)?[['gui_type',{ref:ref('Project name'),text:'原型 Alpha'}],
        ['gui_click',{ref:ref('Offline copy')}],['gui_click',{ref:ref('Save draft')}]]
      :[['gui_click',{ref:ref('Save draft')}]]
    if(mode==='relay-batch'){
      const name='gui_click', args={ref:ref('Offline copy')}
      const send=record=>response.write('data: '+JSON.stringify(record)+'\n\n')
      if(protocol==='chat'){
        emit({role:'assistant',tool_calls:[0,1].map(index=>({index,id:'multi_'+index,type:'function',function:{name,arguments:JSON.stringify(args)}}))},null)
        emit({},'tool_calls')
      }else if(protocol==='anthropic'){
        send({type:'message_start',message:{id:'multi',type:'message',role:'assistant',content:[],model,usage:{input_tokens:8,output_tokens:0}}})
        for(let index=0;index<2;index++){
          send({type:'content_block_start',index,content_block:{type:'tool_use',id:'multi_'+index,name,input:{}}})
          send({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:JSON.stringify(args)}})
          send({type:'content_block_stop',index})
        }
        send({type:'message_delta',delta:{stop_reason:'tool_use'},usage:{output_tokens:11}})
        send({type:'message_stop'})
        return response.end()
      }else{
        const output=[0,1].map(i=>({id:'fc_multi_'+i,type:'function_call',call_id:'multi_'+i,name,status:'completed',arguments:JSON.stringify(args)}))
        output.forEach((item,output_index)=>send({type:'response.output_item.done',output_index,item}))
        send({type:'response.completed',response:{id:'resp_multi',status:'completed',usage:{input_tokens:12,output_tokens:11},output}})
      }
      return response.end('data: [DONE]\n\n')
    }
    if(protocol!=='chat'){
      const send=record=>response.write('data: '+JSON.stringify(record)+'\n\n')
      const [name,input]=plan[n]??[]
      const id='desk_call_'+n
      const answer='受控测试结束，请核对回读。'
      if(name)post.call={name,ref:input.ref}
      if(protocol==='anthropic'){
        send({type:'message_start',message:{id:'msg_'+n,type:'message',role:'assistant',content:[],model,usage:{input_tokens:10,output_tokens:0}}})
        send({type:'content_block_start',index:0,content_block:name?{type:'tool_use',id,name,input:{}}:{type:'text',text:''}})
        send({type:'content_block_delta',index:0,delta:name?{type:'input_json_delta',partial_json:JSON.stringify(input)}:{type:'text_delta',text:answer}})
        send({type:'content_block_stop',index:0})
        send({type:'message_delta',delta:{stop_reason:name?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:11}})
        send({type:'message_stop'})
        return response.end()
      }
      const item={type:'function_call',id:'fc_'+n,call_id:id,name,status:'completed',arguments:JSON.stringify(input)}
      if(name)send({type:'response.output_item.done',output_index:0,item})
      else send({type:'response.output_text.delta',delta:answer})
      send({type:'response.completed',response:{id:'resp_'+n,status:'completed',usage:{input_tokens:12,output_tokens:11},
        ...(name?{output:[item]}:{output_text:answer})}})
      return response.end('data: [DONE]\n\n')
    }
    if(plan[n]) {
      const [name,input]=plan[n]
      post.call={name,ref:input.ref}
      emit({role:'assistant',tool_calls:[{index:0,id:'eg_desk_'+n,type:'function',function:{name,arguments:JSON.stringify(input)}}]},null)
      emit({},'tool_calls')
    } else {
      emit({role:'assistant',content:'受控测试结束，请核对回读。'},null)
      emit({},'stop')
    }
    response.end('data: [DONE]\n\n')
  })
}

const wait={timeout:18000,polling:120}
const allow='.permission-card .permission-actions button.btn-primary:not(:disabled)'
const deny='.permission-card .permission-actions button.btn-ghost:not(:disabled)'
async function openPanel(page,fixture,result,mode,dir,request,selectSave=true) {
  result.stage='open'
  await element(page,'[data-desktop-assist-open]')
  await click(page,'[data-desktop-assist-open]')
  result.stage='select-target'
  await page.waitForFunction(title=>Array.from(document.querySelectorAll('[data-desktop-target] strong')).some(n=>n.textContent===title) ||
    !!document.querySelector('.da-footer-status[role=alert]'),wait,fixture.title)
  const own=await page.evaluate(title=>Array.from(document.querySelectorAll('[data-desktop-target]')).find(n=>n.querySelector('strong').textContent===title)?.dataset.desktopTarget,fixture.title)
  assert(own,await page.$eval('.da-footer-status',n=>n.textContent))
  await click(page,'[data-desktop-target="'+own+'"]')
  result.stage='observe'
  await page.waitForFunction(()=>document.querySelector('[data-assist-instruction],.da-footer-status[role=alert]'),wait)
  if(!await page.$('[data-assist-instruction]')) throw Error(await page.$eval('.da-footer-status',n=>n.textContent))
  const target=await page.evaluate(()=>{
    const controls=Array.from(document.querySelectorAll('[data-assist-ref]'))
    return {count:controls.length, ref:controls.find(n=>n.textContent.includes('Save draft'))?.dataset.assistRef,
      preview:!!document.querySelector('.da-preview img'), blocked:document.querySelector('[data-assist-start]').disabled,
      sensitive:controls.some(n=>n.textContent.includes('ORIGINAL_PRIVATE_VALUE'))}
  })
  result.target=target
  assert(target.ref && target.preview && !target.sensitive && target.blocked)
  result.stage='review'
  if(selectSave) await click(page,'[data-assist-ref="'+target.ref+'"]')
  if(!mode.startsWith('guide')) await click(page,'[data-assist-mode=assist]')
  await page.focus('[data-assist-instruction]')
  await page.keyboard.sendCharacter(request)
  if(await page.$('[data-assist-enable]')) await click(page,'[data-assist-enable]')
  await element(page,'[data-assist-review]')
  await click(page,'[data-assist-review]')
  await element(page,'[data-assist-start]:not(:disabled)')
  await page.focus('[data-assist-instruction]')
  await page.keyboard.press('End')
  await page.keyboard.sendCharacter('。')
  await page.waitForFunction(()=>!document.querySelector('[data-assist-review]').checked && document.querySelector('[data-assist-start]').disabled,wait)
  result.consentInvalidated=true
  await click(page,'[data-assist-review]')
  await element(page,'[data-assist-start]:not(:disabled)')
  assert.equal(result.posts.length,0)
  if(dir) await page.screenshot({path:path.join(dir,'selected.png')})
}
async function boot(page,port,model,protocol='chat',sample,second=false){
  await page.setViewport({width:1320,height:880,deviceScaleFactor:1})
  await page.evaluate(async({port,model,protocol,sample,second})=>{
    const api=window.agentDesk
    if((await api.listProviders()).length||(await api.listSessions()).length) throw Error('isolated profile required')
    const provider=await api.createProvider({name:'Local lab',baseUrl:'http://127.0.0.1:'+port+'/v1',
      ...(sample?{engine:'anthropic',token:sample}:{authMode:'none',engine:'openai',openaiProtocol:protocol}),models:second?[model,'alternate']: [model]})
    if(!provider.ready || (!sample && provider.hasToken))throw Error('isolated fixture required')
    await api.updateSettings({defaultProviderId:provider.id,defaultModel:model,language:'zh',guiAutomationEnabled:false})
  },{port,model,protocol,sample,second})
  await page.reload({waitUntil:'domcontentloaded'})
  await element(page,'[data-desktop-assist-open]')
  await page.evaluate(()=>{
    window.desktopUpdates=[]
    window.agentDesk.onDesktopAssist(e=>window.desktopUpdates.push(e))
  })
}
async function start(page,result){
  result.stage='start'
  await click(page,'[data-assist-start]')
  await page.waitForFunction(()=>document.querySelector('.da-footer-status[role=alert]') || window.desktopUpdates.length,wait)
  const error=await page.evaluate(()=>document.querySelector('.da-footer-status[role=alert]')?.textContent)
  if(error) throw Error(error)
  await page.waitForFunction(()=>!document.querySelector('.desktop-assist-shell') || document.querySelector('.da-footer-status[role=alert]'),wait)
  const id=await page.evaluate(()=>window.desktopUpdates[0]?.sessionId)
  assert(id)
  return id
}
async function collect(page,id,result) {
  const evidence=await page.evaluate(async id=>{
    const api=window.agentDesk
    const events=(await api.getTranscript(id)).map(e=>e.event)
    const meta=(await api.listSessions()).find(s=>s.id===id)
    return {
      status:meta?.status, active:meta?.routingScope, taskStrategy:meta?.taskStrategy,
      mode:meta?.desktopAssistMode, isolated:!!document.querySelector('[data-desktop-record]')&&!document.querySelector('.composer-input'),
      userMessageClean:events.filter(e=>e.kind==='user-message').every(e=>!JSON.stringify(e).includes('窗口控件数据')),
      pending:(await api.getPermissionSnapshot(id)).pending.length,
      updates:window.desktopUpdates.map(e=>({phase:e.phase,sequence:e.sequence,ref:e.ref,verified:e.verification})),
      tools:events.filter(e=>e.kind==='tool-result').map(e=>({error:!!e.isError,effect:e.effectStatus,reason:e.permissionOutcome?.reasonKind})),
      decisions:events.filter(e=>e.kind==='permission-resolved').map(e=>e.behavior),
      requests:events.filter(e=>e.kind==='permission-request').map(e=>({name:e.request.toolName,temporary:!!e.request.guiGrantScope})),
      errors:events.filter(e=>e.kind==='error').length
    }
  },id)
  result.evidence=evidence
}
async function checkHistory(page,id,result,dir,mode,restart=false) {
  const key='[data-desktop-receipt]'
  const proof=await page.evaluate(async id=>(await window.agentDesk.getTranscript(id))
      .findLast(entry=>entry.event.kind==='turn-result')?.event.desktopReceipt,id)
  assert(proof && proof.version===1,'Missing native desktop receipt')
  const raw=JSON.stringify(proof)
  assert(!/ORIGINAL_PRIVATE_VALUE|East test|原型|Alpha|Offline copy|Save draft|Project name|data:image|hwnd|label|text|title|[A-F0-9]{64}/i.test(raw))
  assert(proof.steps.every(s=>Object.keys(s).every(k=>['ref','op','outcome'].includes(k))))
  const outcomes=proof.steps.map(r=>r.outcome)
  if(mode==='approve')assert.deepEqual(outcomes,['value','toggle','changed'])
  if(mode==='midstop')assert.deepEqual(outcomes,['value','cancelled'])
  if(mode==='uncertain')assert.deepEqual(outcomes,['unconfirmed'])
  if(mode==='guide')assert(outcomes.length===1 && ['diagram','shown'].includes(outcomes[0]))
  if(mode==='reject')assert.deepEqual(outcomes,['declined'])
  if(['stop','revoke','deny-live','provider-live'].includes(mode))assert(outcomes.length===1 && ['blocked','cancelled'].includes(outcomes[0]))
  if(restart)assert.deepEqual(proof,result.receipt)
  else result.receipt=proof
  const start=result.posts.length
  await element(page,key)
  await click(page,key+' > summary')
  await page.waitForFunction(key=>document.querySelector(key).open,wait,key)
  assert.equal(await page.$$eval(key+' li',items=>items.length),proof.steps.length)
  const visible=await page.$eval(key,el=>el.innerText)
  assert(!/ORIGINAL_PRIVATE_VALUE|East test|原型|Alpha|Offline copy|Save draft|Project name/i.test(visible))
  if(mode==='approve')assert(visible.includes('文字回读一致') && visible.includes('操作结果待核对'))
  if(mode==='midstop')assert(visible.includes('文字回读一致') && visible.includes('已取消，未执行'))
  if(mode==='uncertain')assert(visible.includes('请勿重复执行'))
  if(dir)await page.screenshot({path:path.join(dir,restart?'receipt-reopened.png':'receipt.png')})
  await page.focus(key+' > summary')
  await page.keyboard.press('Enter')
  await page.waitForFunction(key=>!document.querySelector(key).open,wait,key)
  assert.equal(result.posts.length,start)
}

async function rapidConsent(page,result,dir) {
  const valid=async(expected,label)=>{
    const value=await page.evaluate(()=>({
      checked:document.querySelector('[data-assist-review]').checked,
      disabled:document.querySelector('[data-assist-start]').disabled
    }))
    assert.equal(value.checked,expected,label)
    assert.equal(value.disabled,!expected,label)
    assert.equal(result.posts.length,0)
    result.checks++
  }
  const approve=async()=>{
    await click(page,'[data-assist-review]')
    await valid(true,'checked proposal')
  }
  result.checks=0
  await valid(true,'initial')
  for(let i=0;i<12;i++){
    await click(page,'[data-assist-ref="1.'+(i%2?4:3)+'"]')
    await valid(false,'point change '+i)
    await click(page,'[data-assist-restrict]')
    await valid(false,'sharing change '+i)
    await approve()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    await valid(true,'stable after paint '+i)
  }
  for(const mode of ['guide','assist']){
    await click(page,'[data-assist-mode='+mode+']')
    await valid(false,'mode '+mode)
    await approve()
  }
  const options=await page.$$eval('[data-assist-model] option',els=>els.map(n=>n.value))
  assert.equal(options.length,2)
  for(const model of [options[1],options[0]]){
    await page.select('[data-assist-model]',model)
    await valid(false,'model switch')
    await approve()
  }
  await page.focus('[data-assist-instruction]')
  await page.keyboard.sendCharacter('。')
  await valid(false,'edit after consent')
  await page.keyboard.press('Backspace')
  await valid(false,'restoring message must not restore consent')
  if(dir)await page.screenshot({path:path.join(dir,'fresh-review-required.png')})
  await click(page,'[data-assist-cancel]')
  assert.equal(result.posts.length,0)
  assert.equal(await page.evaluate(async()=>(await window.agentDesk.listSessions()).length),0)
}

async function checkShared(page,result,dir) {
  await element(page,'[data-assist-data] > summary')
  await click(page,'[data-assist-data] > summary')
  await element(page,'[data-shared-ref]')
  const view=await page.$eval('[data-assist-data]',e=>({
    partial:e.dataset.assistData==='partial',
    controls:[...e.querySelectorAll('li')].map(item=>({
      ref:item.dataset.sharedRef,label:item.querySelector('bdi').textContent,
      description:item.querySelector('small').textContent,pointed:item.matches('[aria-current=true]')
    })),
    widthOK:e.scrollWidth<=e.clientWidth+1,
    clean:!e.textContent.includes('ORIGINAL_PRIVATE_VALUE')
  }))
  assert(view.widthOK && view.clean)
  assert.equal(view.controls.filter(c=>c.pointed).length,1)
  assert.equal(result.posts.length,0)
  result.preflight=view
  if(dir)await page.screenshot({path:path.join(dir,'sharing.png')})
  await page.focus('[data-assist-data] > summary')
  await page.keyboard.press('Enter')
  await page.waitForFunction(()=>!document.querySelector('[data-assist-data]').open,wait)
  assert(await page.$eval('[data-assist-review]',node=>node.checked))
}

async function exercise(browser,page,result,fixture,mode,dir) {
  const practice=/^guide-(practice|cancel|closed|timeout|revoke)$/.test(mode)
  await openPanel(page,fixture,result,mode,dir,practice?'教我勾选这个开关，标出位置即可。':mode.startsWith('guide')?'标记保存草稿的位置，不要点击':'仅在实验窗口演练后台草稿操作')
  if(practice) {
    await click(page,'[data-assist-ref="1.3"]')
    await click(page,'[data-assist-restrict]')
    assert(await page.$eval('[data-share-ref="1.3"]',n=>n.checked))
    await click(page,'[data-assist-review]')
    await element(page,'[data-assist-start]:not(:disabled)')
  }
  if(mode==='scope'){
    await click(page,'[data-assist-ref="1.2"]')
    await click(page,'[data-assist-restrict]')
    assert.equal(await page.$$eval('[data-share-ref]:checked',els=>els.length),1)
    assert(await page.$eval('[data-share-ref="1.2"]',e=>e.checked))
    await click(page,'[data-share-ref="1.2"]')
    assert(await page.$eval('[data-assist-start]',b=>b.disabled))
    await click(page,'[data-assist-ref="1.2"]')
    await click(page,'[data-assist-review]')
    await element(page,'[data-assist-start]:not(:disabled)')
    if(dir)await page.screenshot({path:path.join(dir,'restricted.png')})
  }
  if(mode==='consent')return rapidConsent(page,result,dir)
  if(mode==='media')return require('./desktop-assist-media-required.cjs').mediaTest(page,result,dir)
  if(['follow','moved','layout'].includes(mode))return require('./desktop-assist-review-required.cjs').reviewTest(page,result,fixture,mode,dir)
  const reviseReceiver=()=>page.evaluate(async ()=>{
    const api=window.agentDesk
    const [provider]=await api.listProviders()
    if(!provider.baseUrl.startsWith('http://127.0.0.1:')||provider.hasToken)throw Error('Unexpected provider')
    const original=provider.baseUrl
    await api.updateProvider(provider.id,{baseUrl:original+'/changed'})
    await api.updateProvider(provider.id,{baseUrl:original})
  })
  if(mode==='provider-before'){
    await reviseReceiver()
    if(!await page.$eval('[data-assist-review]',r=>r.checked))await click(page,'[data-assist-review]')
    await click(page,'[data-assist-start]')
    await element(page,'.da-footer-status[role=alert]')
    assert.equal(result.posts.length,0)
    assert.deepEqual(fixture.received,['ready'])
    assert.equal(await page.evaluate(async ()=>(await window.agentDesk.listSessions()).length),0)
    result.priorConnectionStopped=true
    return
  }
  const denyRule=async tool=>page.evaluate(async tool=>{
    const rule={id:'desk-deny-test',enabled:true,effect:'deny',toolPattern:tool,pathPattern:'',commandPattern:'',
      networkHostPattern:'',guiApplicationPattern:'powershell',guiWindowPattern:'East test *',mcpToolPattern:'',
      mcpArgumentPointer:'',mcpArgumentPattern:'',requirePostcondition:false,riskOperator:'exact',capabilityScope:[]}
    const updated=await window.agentDesk.updateSettings({permissionRules:[rule]})
    if(updated.permissionRules?.[0]?.id!==rule.id)throw Error('Test rule missing')
  },tool)
  if(mode==='deny-read'){
    await denyRule('gui_list_windows')
    await click(page,'[data-assist-start]')
    await element(page,'.da-footer-status[role=alert]')
    assert.equal(result.posts.length,0)
    assert.deepEqual(fixture.received,['ready'])
    return
  }
  if(['approve','scope','guide','guide-practice'].includes(mode))await checkShared(page,result,dir)
  if(mode==='deny-tool')await denyRule('gui_click')
  const id=await start(page,result)
  result.historyId=id
  result.stage='approvals'
  const count=mode==='approve'?3:mode==='midstop'?2:['escape','guide-write','invalid','deny-tool'].includes(mode)?0:1
  for(let i=0;i<count;i++){
    await page.waitForFunction((n,selector)=>{
      const active=document.querySelector(selector)
      return Boolean(active && document.querySelector('.permission-card')?.innerText.includes(n===0?'1.':(n+1)+'.')) ||
        window.desktopUpdates.some(e=>['ended','stopped'].includes(e.phase))
    },wait,i,allow)
    if(!await page.$(allow)) {
      await collect(page,id,result)
      throw Error('Missing approval '+i)
    }
    const details=await page.$eval('.permission-card',c=>({buttons:c.querySelectorAll('.permission-actions button').length,
      target:c.innerText.includes('East test'),text:c.innerText.includes('原型 Alpha')}))
    result.approvals.push(details)
    assert.equal(details.buttons,2)
    assert(details.target)
    assert.equal(await page.evaluate(()=>window.desktopUpdates.at(-1).phase),'waiting')
    assert(await page.$('[data-desktop-approval]'))
    if(mode==='approve' && i===0)assert(details.text)
    if(dir && i===0) await page.screenshot({path:path.join(dir,'approval.png')})
    if(mode==='provider-live'){
      await reviseReceiver()
      if(await page.$(allow))await click(page,allow)
    } else if(mode==='stop'||(mode==='midstop'&&i===1)) {
      const indicator=await browser.waitForTarget(t=>t.type()==='page' && t.url().startsWith('data:') && decodeURIComponent(t.url()).includes('id="stop"'),{timeout:5000})
      const hud=await indicator.page()
      assert(hud)
      const pending=async()=>page.evaluate(async id=>{
        const {pending}=await window.agentDesk.getPermissionSnapshot(id)
        return pending.map(q=>({id:q.requestId,ref:q.input.ref}))
      },id)
      const original=await pending()
      assert.equal(original.length,1)
      await hud.waitForFunction(ref=>document.querySelector('#mission-progress')?.textContent===ref+' 等你确认 · 返回任务',wait,original[0].ref)
      const safe=await hud.evaluate(()=>document.querySelector('#mission-dot')?.dataset.active==='warn' &&
        document.querySelector('#mission-progress').scrollWidth<=document.querySelector('#mission-progress').clientWidth+1 &&
        !window.agentDesk && !/East test|Save draft|Offline copy|Alpha|ORIGINAL_PRIVATE_VALUE/.test(document.body.innerText))
      assert(safe)
      if(dir)await hud.screenshot({path:path.join(dir,'hud.png')})
      const previous=result.posts.length
      await click(page,'[data-sidebar-action="activity"]')
      await page.waitForFunction(()=>!!document.querySelector('.experience-activity') &&
        !document.querySelector('[data-desktop-approval]'),wait)
      await click(hud,'#show')
      await page.waitForFunction(()=>!!document.querySelector('.experience-session') &&
        !!document.querySelector('[data-desktop-approval]'),wait)
      assert.deepEqual(await pending(),original)
      assert.equal(result.posts.length,previous)
      result.indicator={waiting:true,safe,returnedToApproval:true,unchangedRequest:true}
      await click(hud,'#stop')
    } else if(mode==='deny-live') {
      await denyRule('gui_click')
      await click(page,allow)
    } else if(mode==='revoke') await page.evaluate(()=>window.agentDesk.updateSettings({guiAutomationEnabled:false}))
    else await click(page,mode==='reject'?deny:allow)
  }
  result.stage='settle'
  await page.waitForFunction(async id=>{
    const s=(await window.agentDesk.listSessions()).find(s=>s.id===id)
    return s && ['idle','error','closed'].includes(s.status) && window.desktopUpdates.some(e=>['ended','stopped'].includes(e.phase))
  },{...wait,timeout:35000},id)
  await pause(250)
  await collect(page,id,result)
  result.saved=fixture.received.filter(s=>s.startsWith('saved|')).length
  result.stage='verify'
  assert.equal(result.unexpected,0)
  if(result.preflight)assert.equal(result.posts[0].exactPreview,true,'display and native model control data differ')
  assert(result.posts.length)
  assert(!result.posts.some(p=>p.privateData||p.auth))
  assert(result.posts[0].selected)
  assert.deepEqual(result.posts[0].tools,mode.startsWith('guide')?['gui_point','gui_list_windows']:
    ['gui_type','gui_click','gui_scroll','gui_list_windows'])
  assert.equal(result.evidence.pending,0)
  assert.equal(result.evidence.mode,mode.startsWith('guide')?'guide':'assist')
  assert(result.evidence.userMessageClean && result.evidence.isolated,'Desktop history leaked into normal composer')
  const previous=result.posts.length
  const replay=await page.evaluate(async id=>{try{return await window.agentDesk.sendMessage(id,'unexpected regular follow-up')}catch{return false}},id)
  assert.equal(replay,false)
  assert.equal(result.posts.length,previous)
  result.followupBlocked=true
  assert(!result.evidence.requests.some(r=>r.temporary))
  assert.equal(result.evidence.requests.length,count)
  assert.equal(result.saved,mode==='approve'?1:0)
  if(mode==='scope'){
    assert(result.posts.length>=2 && result.posts.every(post=>post.scoped))
    assert.equal(result.evidence.updates.filter(e=>e.verified==='value').length,1)
    assert(result.evidence.tools.some(t=>t.reason==='policy'))
  }
  if(mode==='deny-tool'||mode==='deny-live')assert(result.evidence.tools.some(t=>t.error))
  if(mode==='provider-live'){
    assert.equal(result.posts.length,1)
    assert.deepEqual(fixture.received,['ready'])
    assert(result.evidence.tools.some(t=>t.error))
    result.priorConnectionStopped=true
  }
  if(mode==='approve'){
    assert.deepEqual(fixture.received,['ready','saved|1|原型 Alpha|True'])
    assert.deepEqual(result.evidence.updates.map(e=>e.verified).filter(Boolean),['value','toggle','changed'])
    assert.deepEqual(result.evidence.decisions,['allow','allow','allow'])
    assert.equal(result.posts.length,4)
    assert(result.posts.slice(1).every(p=>p.observed))
  } else if(mode==='guide') {
    assert(result.evidence.updates.some(e=>e.verified==='shown'||e.verified==='diagram'))
    assert(result.posts[1]?.shown)
  } else if(mode==='stop'||mode==='revoke') {
    assert(result.evidence.updates.some(e=>e.phase==='stopped'))
    assert.equal(result.posts.length,1)
  } else if(mode==='reject') assert.deepEqual(result.evidence.decisions,['deny'])
  if(mode==='midstop') {
    assert.deepEqual(fixture.received,['ready','typed|原型 Alpha'])
    assert.deepEqual(result.evidence.decisions,['allow','deny'])
    assert.equal(result.evidence.updates.filter(e=>e.phase==='executing').length,1)
    assert.equal(result.posts.length,2)
  }
  if(mode==='uncertain') {
    assert.deepEqual(fixture.received,['ready','renamed'])
    assert.equal(result.posts.length,1)
  }
  if(dir) await page.screenshot({path:path.join(dir,'outcome.png')})
  if(['approve','guide','midstop','stop','reject','revoke','deny-live','provider-live','uncertain'].includes(mode)) {
    await checkHistory(page,id,result,dir,mode)
  }
  if(practice) await require('./desktop-assist-practice-required.cjs').practiceTest(page,id,result,fixture,mode,dir)
  if(mode==='revoke')assert.equal(await page.$('[data-assist-return]'),null)
  if(['approve','stop','guide','reject'].includes(mode)){
    await element(page,'[data-assist-return]')
    const blocked=await page.evaluate(async()=>{try{await window.agentDesk.reopenDesktopTarget('unknown');return false}catch{return true}})
    assert(blocked)
    await click(page,'[data-assist-return]')
    await element(page,'[data-assist-instruction]')
    const state=await page.evaluate(()=>({
      empty:document.querySelector('[data-assist-instruction]').value==='',
      restricted:document.querySelector('[data-assist-restrict]').checked,
      shared:document.querySelectorAll('[data-share-ref]:checked').length,
      reviewed:document.querySelector('[data-assist-review]')?.checked,
      blocked:document.querySelector('[data-assist-start]').disabled,
      observed:document.querySelector('.da-controls').innerText.includes('Saved 1'),
      guide:document.querySelector('[data-assist-mode=guide]').getAttribute('aria-pressed')
    }))
    result.reopened=state
    assert.deepEqual(state,{empty:true,restricted:true,shared:0,reviewed:false,blocked:true,observed:mode==='approve',guide:'true'})
    assert.equal(result.posts.length,previous)
    assert.equal(await page.evaluate(async id=>{try{await window.agentDesk.reopenDesktopTarget(id);return false}catch{return true}},id),true)
    if(dir)await page.screenshot({path:path.join(dir,'reopened.png')})
  }
}
async function main(){
  const protocol=['anthropic','responses'].includes(process.argv[2])?process.argv[2]:'chat'
  const sample=protocol==='anthropic'?require('node:crypto').randomUUID():undefined
  const mode=protocol==='chat'?process.argv[2]||'approve':'approve'
  const dir=process.argv[3]&&path.resolve(process.argv[3])
  if(dir) fs.mkdirSync(dir,{recursive:true})
  const model='eg-desktop-test'
  const result={mode,protocol,scope:'native WinForms, real desktop IPC + scripted loopback model',exits:[],approvals:[],unexpected:0,posts:[],stage:'init'}
  const server=fixtureProvider(result,mode,model,protocol,sample)
  const port=await listen(server)
  const begin=performance.now()
  let fixture
  try{
    fixture=await openFixture({top:mode==='guide',audit:mode==='midstop'||mode.startsWith('guide-')})
    const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-desk-')),port)
    env.EG_DESK_RENDER='1'
    env.EG_SILENT_TEST='1'
    fs.mkdirSync(path.join(env.USERPROFILE,'.caogen'))
    fs.writeFileSync(path.join(env.USERPROFILE,'.caogen','rules.md'),'TEST_PERSONAL_RULE_NEVER_SHARE')
    await withDesktop(env,result,async(browser,page)=>{
      try{
        await boot(page,port,model,protocol,sample,mode==='consent')
        await exercise(browser,page,result,fixture,mode,dir)
      }catch(e){
        result.failure=String(e.message).slice(0,250)
        result.details=await page.evaluate(async()=>{
          const api=window.agentDesk
          const sessions=(await api.listSessions()).map(s=>({status:s.status,error:s.lastError?.slice(0,240),mode:s.routingScope}))
          return {sessions,updates:window.desktopUpdates?.map(e=>e.phase),alert:document.querySelector('.da-footer-status[role=alert]')?.textContent}
        }).catch(()=>null)
        if(dir && result.stage!=='select-target' && result.stage!=='open' && !await page.$('.da-windows')) {
          await page.screenshot({path:path.join(dir,'failure.png')}).catch(()=>undefined)
        }
        throw e
      }
    },__filename)
    if (['approve','midstop','uncertain'].includes(mode) && protocol==='chat') {
      result.stage='receipt-restart'
      const n=result.posts.length
      await withDesktop(env,result,async(_browser,page)=>{
        // Interrupted sessions reopen on demand from the sidebar archive.
        const card='[data-session-id="'+result.historyId+'"] .session-card-open'
        await element(page,card)
        await click(page,card)
        await element(page,'[data-desktop-record]')
        await checkHistory(page,result.historyId,result,dir,mode,true)
        assert.equal(await page.$('[data-assist-return]'),null)
        assert.equal(await page.$('.composer-input'),null)
        assert.equal(result.posts.length,n)
        result.historyVerified=true
      },__filename)
    }
    result.stage='passed'
  }catch(error){result.failure??=String(error.message).slice(0,200);process.exitCode=1}
  finally{
    delete result.historyId
    delete result.windows
    result.ms=Math.round(performance.now()-begin)
    fixture?.close()
    server.closeAllConnections();server.close()
    if(dir)fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(result,null,2))
    console.log(JSON.stringify(result,null,2))
  }
}
if(process.versions.electron && process.env.EG_DESKTOP_SCRIPT===__filename)desktop({showAssistIndicators:true})
else if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1})
else module.exports={boot,start,openPanel,collect,fixtureProvider,exercise,wait,allow,deny}

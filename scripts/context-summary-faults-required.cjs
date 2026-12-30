#!/usr/bin/env node
'use strict'

// Isolated Electron with a loopback-only responder. First create a valid pack,
// then fail a later summary. The current request must not be sent while over
// capacity. A restart alone must not resend either request.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { createServer } = require('node:http')
const { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { listen, profileEnvironment, withDesktop, desktop, click, element } = require('./session-restart-loopback-required.cjs')
const { initialize, revise, pack, packPath, send, fixture, chatReply, model, models } = require('./context-fidelity-loopback-required.cjs')

const cases = {
  empty: '未返回摘要正文', malformed: '响应格式无效', mid: '未返回摘要正文',
  truncated: '摘要未完整生成', refused: '摘要未完整生成', disconnected: '响应体未读完',
  http: '服务返回错误', oversize: '压缩后仍超出容量', cancelled: null, merge: '未返回摘要正文'
}
const marker = 'PRIVATE-RESPONSE-93Z'
const sha = value => createHash('sha256').update(value).digest('hex')
function localServer(state, result) {
  return createServer(async (req, res) => {
    try {
      assert(!req.headers.authorization && !req.headers['x-api-key'] && !req.headers.cookie)
      if (req.method === 'GET' && req.url === '/v1/models') {
        return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({data:[{id:model}]}))
      }
      assert.equal(req.method, 'POST')
      assert.equal(req.url, '/v1/chat/completions')
      const buffers = []
      for await (const b of req) buffers.push(b)
      const raw = Buffer.concat(buffers).toString('utf8')
      const body = JSON.parse(raw)
      assert.equal(body.model, model)
      const capacity = Buffer.byteLength(raw) + (body.max_tokens ?? body.max_completion_tokens)
      assert(capacity <= models[model])
      assert(!raw.includes(marker))
      const turn = state.chats.length
      if (body.stream) {
        state.chats.push(raw)
        const more = turn === 1 && ['mid','merge'].includes(result.mode) ? ' trail'.repeat(6400) : ''
        const content = chatReply(turn) + more
        const delta = (delta, finish_reason, usage) => 'data: ' + JSON.stringify({
          id:'test-' + turn,object:'chat.completion.chunk',model,
          choices:[{ index:0,delta,finish_reason }],usage
        }) + '\n\n'
        res.writeHead(200, {'content-type':'text/event-stream'})
        res.end(delta({ role:'assistant',content }, null) +
          delta({}, 'stop', {prompt_tokens:800,completion_tokens:128,total_tokens:928}) + 'data: [DONE]\n\n')
        return
      }
      assert.equal(body.stream, false)
      assert(!raw.includes('CHECK-FAULT-CURRENT') && !raw.includes('USER-RETRY-ONLY'))
      const input = body.messages.at(-1).content
      const merging = input.includes('MERGE-PART-')
      const inFault = state.fault
      if (inFault) result.segments++
      const injection = inFault && (result.mode === 'mid' ? result.segments === 2 :
        result.mode === 'merge' ? merging : true)
      const fail = injection ? (result.mode.startsWith('ui-')?'empty':result.mode) : ''
      if (fail) result.injected++
      state.requests.push({ turn, raw, merging })
      const respond = (content, finish_reason = 'stop', extra = {}) => res.end(JSON.stringify({
        choices: [{message:{role:'assistant',content,...extra},finish_reason}],
        usage: {prompt_tokens:200,completion_tokens:40,total_tokens:240}
      }))
      res.writeHead(fail === 'http' ? 400 : 200, {'content-type':'application/json'})
      switch (fail) {
        case 'http': return res.end(JSON.stringify({error:{message:marker}}))
        case 'malformed': return res.end('{"private":"' + marker + '","choices":[')
        case 'empty': case 'mid': case 'merge': return respond('   ', 'stop', {reasoning_content:marker})
        case 'truncated': return respond(marker, 'length')
        case 'refused': return respond(marker, 'content_filter')
        case 'oversize': return respond('over-limit '.repeat(1620))
        case 'cancelled':
          res.write('{"choices":[')
          state.cancellable = true
          return
        case 'disconnected':
          res.write('{"private":"' + marker + '",')
          await delay(180)
          return res.destroy()
        default:
          if (inFault && result.mode === 'merge') return respond('MERGE-PART-' + result.segments + 'x'.repeat(3320))
          return respond('SUMMARY-' + turn + '-' + state.requests.length)
      }
    } catch {
      result.invalidRequests++
      if (!res.headersSent) res.writeHead(400)
      res.end()
    }
  })
}
async function turn(page, id, text, count, interrupt, state, keyboard=false) {
  if (keyboard) {
    await element(page,'.composer-input')
    await page.focus('.composer-input')
    await page.keyboard.down('Control')
    await page.keyboard.press('A')
    await page.keyboard.up('Control')
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  const accepted = keyboard || await page.evaluate(async (id,text) => {
    const api = window.agentDesk
    const payload = {text, images:[], documents:[]}
    const { outboundPreviewDigest } = await api.previewOutboundContext(id,payload)
    const receipt = await api.sendMessageWithReceipt(id,{...payload,outboundPreviewDigest})
    if (!receipt.accepted) throw Error((await api.listSessions()).find(s=>s.id===id)?.lastError || 'Rejected on send')
    return true
  }, id,text)
  assert.equal(accepted, true)
  if (interrupt) {
    for (let i=0; !state.cancellable && i<200; i++) await delay(75)
    assert(state.cancellable)
    await page.evaluate(id => window.agentDesk.interrupt(id),id)
  }
  await page.waitForFunction(async (id,count) => {
    const api=window.agentDesk
    const session=(await api.listSessions()).find(s => s.id===id)
    return ['idle','error'].includes(session?.status) &&
      (await api.getTranscript(id)).filter(e => e.event.kind==='turn-result').length >= count
  },{ polling:90, timeout:25000 },id,count)
  return page.evaluate(async id => {
    const events=(await window.agentDesk.getTranscript(id)).map(e=>e.event)
    const last = events.filter(e=>e.kind==='turn-result').at(-1)
    return {
      subtype:last.subtype, error:!!last.isError, overflow:last.contextOverflow?.source,
      details:events.filter(e=>e.event==='context-compression-skipped').map(e=>e.detail),
      packed:events.filter(e=>e.event==='context-compressed').length,
      approvals:events.filter(e=>e.kind==='permission-request').length,
      tools:events.filter(e=>e.kind==='tool-start').length,
      responseCount:events.filter(e=>e.event==='outbound-response').length
    }
  },id)
}
async function reviewWindow(browser,page,id,lang,output,result) {
  const {click,element}=require('./session-restart-loopback-required.cjs')
  const root='.task-charge-review'
  const open=async selector=>{await element(task,selector);await click(task,selector)}
  const audit = result.reviewWindow={lang,errors:[],stage:'open'}
  await page.evaluate(async ({id,lang})=>{
    const api=window.agentDesk
    await api.updateSettings({language:lang})
    await api.openTaskWindow(id)
  },{id,lang})
  const target=await browser.waitForTarget(t=>t.type()==='page' && t!==page.target() && t.url().startsWith('file:'),{timeout:15000})
  const task=await target.page()
  task.on('pageerror',()=>audit.errors.push('pageerror'))
  await task.setViewport({width:lang==='zh'?1240:940,height:900,deviceScaleFactor:1})
  const capture=async name=>{
    if(!output)return
    await task.screenshot({path:join(output,result.mode+'-'+lang+'-'+name+'.png')})
  }
  try {
    await element(task,'[data-task-window-session] .composer-input')
    await open('.header-more > button')
    await open('[data-header-action="execution"]')
    await open(root+' > summary')
    await open(root+' .task-charge-row > button')
    audit.stage='edit'
    const fields=root+' input'
    const usd=root+' input[inputmode="decimal"]'
    const ref=root+' input[placeholder]'
    const checked=root+' input[type="checkbox"]'
    const button=root+' .task-charge-actions button:last-child'
    const status=root+' [role="status"]'
    await element(task,usd)
    assert.equal(await task.$$eval(fields,all=>all.length),3)
    assert.equal(await task.$eval(button,e=>e.disabled),true)
    await task.focus(usd)
    await task.keyboard.type('3e-9')
    await task.focus(ref)
    await task.keyboard.type('INV-001-L03')
    assert.equal(await task.$eval(checked,e=>e.disabled),true)
    assert.equal(await task.$eval(usd,e=>e.getAttribute('aria-invalid')),'true')
    await task.focus(usd)
    await task.keyboard.down('Control')
    await task.keyboard.press('A')
    await task.keyboard.up('Control')
    await task.keyboard.type('0.0034')
    await open(checked+':enabled')
    await element(task,button+':enabled')
    const layout = await task.$eval(root,el=>({
      width:el.clientWidth, scroll:el.scrollWidth, language:el.querySelector('summary').innerText,
      labeled:[...el.querySelectorAll('input')].every(n=>n.labels.length>0)
    }))
    audit.layout=layout
    assert(layout.width>140 && layout.scroll<=layout.width+1 && layout.labeled)
    assert(layout.language.includes(lang==='zh'?'逐笔':'Review'))
    await capture('before')
    audit.stage='dismiss'
    await open(button)
    const wait=async text=>task.waitForFunction((selector,text)=>document.querySelector(selector)?.textContent.includes(text),
      {polling:100,timeout:9000},status,text)
    await wait(lang==='zh'?'已取消':'Cancelled')
    assert.equal(await task.$eval(button,e=>e.disabled),true)
    const hold=await task.evaluate(id=>window.agentDesk.listTaskCharges(id),id)
    assert.equal(hold.pending,1)
    audit.stage='record'
    await open(checked+':enabled')
    await open(button+':enabled')
    await wait(lang==='zh'?'已按人工':'Recorded')
    await task.waitForFunction(s=>document.querySelector(s)?.textContent.includes('$0.0034') &&
      !document.querySelector(s+' input'),{polling:100,timeout:9000},root)
    const after=await task.evaluate(id=>window.agentDesk.listTaskCharges(id),id)
    assert.equal(after.pending,0)
    assert.equal(after.reviewed,1)
    assert.equal(after.rows[0].receipt.usd,0.0034)
    assert.equal(after.rows[0].requestCode,hold.rows[0].requestCode)
    assert.notEqual(after.rows[0].token,hold.rows[0].token)
    assert(!JSON.stringify(after).includes('INV-001-L03'))
    await task.$eval(root,e=>e.scrollIntoView({block:'center',behavior:'instant'}))
    await capture('after')
    assert.deepEqual(audit.errors,[])
    audit.stage='verified'
  } catch(error) {
    await capture('failed').catch(()=>{})
    throw error
  }
}
async function run(name,output) {
  const lang = name==='ui-zh'?'zh':name==='ui-en'?'en':undefined
  const mode = lang?'empty':name
  const result = { mode:name, stage:'initialize', invalidRequests:0,segments:0,injected:0,exits:[],passed:false }
  const state = { chats:[],requests:[],fault:false }
  const server = localServer(state,result)
  const root = mkdtempSync(join(tmpdir(),'eg-summary-check-'))
  try {
    const port = await listen(server)
    const env = profileEnvironment(root,port)
    if (lang) { env.EG_DESK_RENDER='1'; env.EG_CHARGE_REVIEW_TEST=lang }
    let id,revision
    const hashPack = () => sha(readFileSync(packPath(env,id)))
    await withDesktop(env,result,async (_,page)=>{
      id = await initialize(page,join(env.USERPROFILE,'Documents'),port)
      result.stage = 'first compression'
      await send(page,id,0)
      revision = await revise(page,id)
      assert(revision.staleBlocked && revision.unapprovedBlocked)
      await send(page,id,1)
      result.before = hashPack()
      result.stage = 'inject'
      state.fault = true
      const stop = mode === 'cancelled'
      const observed = await turn(page,id,'CHECK-FAULT-CURRENT 请核对目前约束。',3,stop,state)
      state.fault = false
      result.failedTurn = observed
      result.stage = 'validate failure'
      assert.equal(state.chats.length,2)
      assert.equal(result.invalidRequests,0)
      assert(result.injected > 0)
      assert.equal(observed.tools + observed.approvals,0)
      assert.equal(observed.packed,1)
      assert(observed.error)
      if (stop) {
        assert.equal(observed.subtype,'interrupted')
        assert.equal(observed.details.length,0)
      } else {
        assert.equal(observed.overflow,'history')
        assert.equal(observed.details.length,1)
        const detail = observed.details[0]
        assert(detail.includes(cases[mode]))
        assert(!/PRIVATE|http:|127\.0|CHECK-|SUMMARY-|BEGIN-|MERGE-PART|trail|顾晓棠/.test(detail))
        if (mode !== 'oversize') {
          assert.equal(result.injected,1)
          assert(detail.includes(mode === 'http' ? 'HTTP 400' : 'HTTP 200'))
          assert(detail.includes(mode === 'mid' ? '第 2 段' : '第 1 段'))
          if (mode === 'merge') assert(detail.includes('合并第 1 轮'))
        }
      }
      result.after = hashPack()
      assert.equal(result.before,result.after)
      if (lang) await page.evaluate(language=>window.agentDesk.updateSettings({language}),lang)
      result.stage = 'restart'
    })
    const sent = state.requests.length
    await withDesktop(env,result,async (browser,page)=>{
      const drawer='[data-task-recovery-drawer]'
      const open=async selector=>{await element(page,selector);await click(page,selector)}
      const capture=async suffix=>{
        if(output)await page.screenshot({path:join(output,name+'-'+suffix+'.png')})
      }
      if(lang) {
        await page.setViewport({width:1270,height:920,deviceScaleFactor:1})
        await open('[data-sidebar-action="recovery-center"]')
        await element(page,drawer+' .task-recovery-row')
        await page.waitForFunction(sel=>getComputedStyle(document.querySelector(sel)).opacity==='1',
          {polling:45,timeout:3000},drawer)
        await capture('restart')
        const row = drawer+' .task-recovery-row'
        const labels = await page.$eval(row,node=>({
          actions:[...node.querySelectorAll('.task-recovery-actions button')].map(n=>n.innerText.trim()),
          heading:node.querySelector('.task-recovery-boundary')?.getAttribute('aria-label'),
          fields:[...node.querySelectorAll('.task-recovery-boundary-grid > span')].map(n=>n.innerText.trim()),
          timeline:node.querySelector('.task-recovery-timeline summary')?.textContent.trim(),
          hasChineseLabel:[...node.querySelectorAll('.task-recovery-timeline .task-recovery-timeline-head strong')]
            .some(n=>/[\u4e00-\u9fff]/.test(n.textContent.split(' · ')[0]))
        }))
        const zh=lang==='zh'
        assert.deepEqual(labels.actions,zh?['恢复','删除']:['Restore','Delete'])
        assert.equal(labels.heading,zh?'恢复边界':'Recovery details')
        assert.deepEqual(labels.fields,zh?['本地转录','账本完整性','服务端上下文','检查点','外部效果']:
          ['Local transcript','Ledger integrity','Server context','Checkpoint','External actions'])
        assert(labels.timeline?.startsWith(zh?'最近事件':'Recent events'))
        assert.equal(labels.hasChineseLabel,zh)
        result.localized=labels
        await open(drawer+' .task-recovery-row .task-recovery-actions button:first-child:enabled')
        await element(page,'.context-overflow-notice')
        await open('.task-recovery-drawer-close:enabled')
        await open('.context-overflow-notice summary')
        await capture('overflow')
        result.resume='clicked task recovery'
      } else result.resume = await page.evaluate(async id=>{
        const api=window.agentDesk
        if ((await api.listSessions()).some(s=>s.id===id)) return 'active'
        const delayed = (await api.listTaskSnapshots()).filter(s=>s.sessionId===id)
        if (delayed.length!==1 || delayed[0].replayCandidate ||
            !['failed','cancelled'].includes(delayed[0].run?.status)) throw Error('Unexpected task recovery state')
        if (delayed[0].run.status === 'cancelled') {
          let blocked = false
          try { await api.recoverTaskSnapshot(delayed[0].id) } catch(e){ blocked = /终态.*cancelled/.test(e.message) }
          if (!blocked) throw Error('Terminal cancellation must not be resumed')
          return 'cancelled, recovery refused'
        }
        const recovered=await api.recoverTaskSnapshot(delayed[0].id)
        if (recovered.id!==id) throw Error('Wrong task restored')
        return 'explicit snapshot'
      },id)
      if (mode === 'cancelled') {
        assert.equal(result.resume,'cancelled, recovery refused')
        assert.equal(state.chats.length,2)
        assert.equal(state.requests.length,sent)
        assert.equal(hashPack(), result.before)
        return
      }
      await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).find(s=>s.id===id)?.status==='idle',
        {polling:100,timeout:12000},id)
      const identity = await page.evaluate(async r=>{
        const api=window.agentDesk
        const meta=(await api.listSessions()).find(s=>s.id===r.sessionId)
        const goal=await api.getProjectGoal(meta.goalId), plan=await api.getTaskPlan(meta.id)
        return meta.workItemId === r.workItemId && goal.revision === r.goalRevision &&
          goal.objective === r.objective && plan.approvedDigest === r.digest && plan.approvedVersion === 2
      },revision)
      assert(identity)
      assert.equal(hashPack(), result.before)
      assert.equal(state.chats.length,2)
      assert.equal(state.requests.length,sent)
      result.stage = 'receipt'
      const posted = mode==='oversize' ? 0 : 0.0034
      if (lang) await reviewWindow(browser,page,id,lang,output,result)
      else result.bill = await page.evaluate(async ({id,posted})=>{
        const api=window.agentDesk
        const before=await api.getTaskBudget(id)
        const list=await api.listTaskCharges(id)
        if (!posted) {
          if (list.pending || before.uncertainCount) throw Error('Unexpected receipt requirement')
          return {pending:0}
        }
        if (before.remainingState!=='unknown' || before.remainingUsd!==undefined || before.uncertainCount!==1 ||
            list.pending!==1 || list.rows.length!==1) throw Error('Incorrect hold '+JSON.stringify([before.state,before.remainingState,before.uncertainCount,list.pending]))
        const meta=(await api.listSessions()).find(s=>s.id===id)
        const run=async ()=>(await api.listSupervisorRuns({projectId:meta.workspaceId})).find(r=>
          r.status==='failed' && r.origin==='task_run' && r.goalId===meta.goalId && r.workItemId===meta.workItemId)
        const failed=await run()
        let held=false
        try { await api.retrySupervisorRun(failed.id,{expectedRevision:failed.revision}) } catch(e) { held=/费用待核对/.test(e.message) }
        if(!held || (await run())?.retryCount!==0) throw Error('Unverified cost consumed retry')
        const row=list.rows[0], input={token:row.token,amount:String(posted),referenceHash:'b'.repeat(64)}
        const send=(patch={})=>api.confirmTaskCharge(id,{...input,...patch})
        const invalid=await send({amount:'3e-9'})
        const wrong=await send({token:'c'.repeat(64)})
        const cancel=await send()
        if((await api.listTaskCharges(id)).pending!==1) throw Error('Cancellation mutated the ledger')
        const confirm=await send()
        const duplicate=await send()
        const after=await api.getTaskBudget(id), receipt=await api.listTaskCharges(id)
        return {pending:list.pending, held, invalid, wrong,cancel,confirm,duplicate,
          left:receipt.pending,recorded:receipt.reviewed,verified:receipt.rows[0]?.receipt?.usd,
          before:before.recordedSpentUsd,after:after.recordedSpentUsd,state:after.remainingState,remaining:after.remainingUsd}
      },{id,posted})
      if(posted && !lang) {
        const b=result.bill
        assert.deepEqual([b.invalid,b.wrong,b.cancel,b.confirm,b.duplicate],['invalid','stale','dismissed','recorded','stale'])
        assert.equal(b.held,true)
        assert.equal(b.left,0)
        assert.equal(b.recorded,1)
        assert.equal(b.verified,posted)
        assert.equal(b.state,'available')
        assert(Math.abs(b.after+b.remaining-fixture.localBudget.amount)<1e-9)
      }
      assert.equal(state.chats.length,2)
      assert.equal(state.requests.length,sent)
      result.stage = 'supervisor authorization'
      if (lang) {
        await open('.context-overflow-notice button')
        const control=action=>drawer+' .task-recovery-supervisor-controls button[aria-label="'+action+'"]:enabled'
        await open(control(lang==='zh'?'授权重试':'Authorize retry'))
        const resume=control(lang==='zh'?'恢复运行':'Resume run')
        await element(page,resume)
        await capture('queued')
        await open(resume)
        await page.waitForFunction(async id=>(await window.agentDesk.getTranscript(id)).some(e=>e.event.event==='draft-resend-ready'),
          {polling:100,timeout:13000},id)
        await open('.task-recovery-drawer-close:enabled')
        await capture('input-ready')
        result.controls=await page.evaluate(async id=>{
          const events=(await window.agentDesk.getTranscript(id)).map(e=>e.event)
          return {manual:events.filter(e=>e.event==='draft-resend-ready').length,
            replayed:events.filter(e=>e.event==='task-snapshot-replay').length,clicked:true}
        },id)
      } else result.controls = await page.evaluate(async id=>{
        const api=window.agentDesk
        const meta=(await api.listSessions()).find(s=>s.id===id)
        const rows=async ()=>(await api.listSupervisorRuns({projectId:meta.workspaceId})).filter(r=>
          r.origin==='task_run' && r.goalId===meta.goalId && r.workItemId===meta.workItemId)
        const runs=await rows()
        if (runs.length!==3) throw Error('Recovered run count '+runs.length+': '+runs.map(r=>r.status).join(','))
        const failed=runs.find(r=>r.status==='failed')
        if (!failed) throw Error('Failed run not found')
        const blocked=async()=>{
          const p={text:'BLOCKED-BEFORE-RESUME',images:[],documents:[]}
          const {outboundPreviewDigest}=await api.previewOutboundContext(id,p)
          const receipt=await api.sendMessageWithReceipt(id,{...p,outboundPreviewDigest})
          if (receipt.accepted || !/恢复中心/.test((await api.listSessions()).find(s=>s.id===id)?.lastError)) throw Error('Premature send')
        }
        await blocked()
        const queued=await api.retrySupervisorRun(failed.id,{expectedRevision:failed.revision})
        let stale=false
        try { await api.retrySupervisorRun(failed.id,{expectedRevision:failed.revision}) } catch { stale=true }
        if(!stale || queued.id!==failed.id || queued.status!=='queued' || queued.retryCount!==failed.retryCount+1) throw Error('Unexpected retry')
        await blocked()
        const leased = await api.claimSupervisorControlLease(queued.id,queued.revision)
        const {ownerId,id:leaseId,fencingToken}=leased.lease
        const ready = await api.resumeSupervisorRun(leased.id,{ownerId,leaseId,fencingToken,expectedRevision:leased.revision})
        if (ready.id!==failed.id || ready.status!=='running' || ready.usage.turns!==failed.usage.turns) throw Error('Wrong accounting')
        const events=(await api.getTranscript(id)).map(e=>e.event)
        return {stale, blocked:2, retryCount:ready.retryCount, turnsBefore:failed.usage.turns,
          manual:events.filter(e=>e.event==='draft-resend-ready').length, replayed:events.filter(e=>e.event==='task-snapshot-replay').length}
      },id)
      assert.equal(result.controls.manual,1)
      assert.equal(result.controls.replayed,0)
      assert.equal(state.chats.length,2)
      assert.equal(state.requests.length,sent)
      result.stage = 'manual retry'
      const recovered = await turn(page,id,'USER-RETRY-ONLY 请继续核查未办事项。',4,false,state,!!lang)
      result.recovery = recovered
      assert(!recovered.error)
      await page.waitForFunction(async id=>{
        const api=window.agentDesk
        const meta=(await api.listSessions()).find(s=>s.id===id)
        const runs=(await api.listSupervisorRuns({projectId:meta.workspaceId})).filter(r=>r.origin==='task_run' &&
          r.goalId===meta.goalId && r.workItemId===meta.workItemId)
        return runs.length===3 && runs.every(r=>r.status==='completed') && runs.some(r=>r.retryCount===1 && r.usage?.turns===2)
      },{timeout:10000,polling:100},id)
      result.completion = await page.evaluate(async id=>{
        const api=window.agentDesk, meta=(await api.listSessions()).find(s=>s.id===id)
        const runs=(await api.listSupervisorRuns({projectId:meta.workspaceId})).filter(r=>
          r.origin==='task_run' && r.goalId===meta.goalId && r.workItemId===meta.workItemId)
        return runs.map(r=>({status:r.status, retries:r.retryCount, turns:r.usage.turns}))
      },id)
      assert.equal(recovered.packed,2)
      assert.equal(state.chats.length,3)
      assert.equal(result.invalidRequests,0)
      const last = state.chats.at(-1)
      assert(last.includes(fixture.amendment) && last.includes(fixture.forbidden))
      assert(last.includes('ZR-108') && last.includes('QJ-731'))
      assert.equal(last.split('USER-RETRY-ONLY').length,2)
      assert(!last.includes(marker) && !last.includes('MERGE-PART-'))
      assert(!pack(env,id).summary.includes(marker))
      assert.notEqual(hashPack(), result.before)
      result.restartRequests = state.requests.length - sent
      assert(result.restartRequests > 0)
      if (lang) await capture('complete')
    },__filename)
    result.passed=true
    result.stage='verified'
  } catch (error) {
    result.problem = String(error.message).replaceAll(root,'<test profile>').slice(0,260)
    result.line = String(error.stack).match(/context-summary-faults-required.cjs:(\d+)/)?.[1]
  } finally {
    server.closeAllConnections()
    server.close()
  }
  return result
}
async function main() {
  const output=process.argv[2] ? resolve(process.argv[2]) : ''
  if (output) {
    assert(!existsSync(output),'Use a new output folder')
    mkdirSync(output,{recursive:true})
  }
  const suite=[...Object.keys(cases),'ui-zh','ui-en']
  const modes=process.argv.length>3 ? process.argv.slice(3) : suite
  const report = { scope:'Isolated Electron, injected loopback replies, restart and explicit follow-up', passed:0, total:modes.length, cases:[] }
  for (const mode of modes) {
    assert(suite.includes(mode))
    const item = await run(mode,output)
    console.log(JSON.stringify(item))
    report.cases.push(item)
    if (item.passed) report.passed++
    if (output) writeFileSync(join(output,mode+'.json'),JSON.stringify(item,null,2)+'\n',{flag:'wx'})
  }
  if (output) writeFileSync(join(output,'summary.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify({passed:report.passed,total:report.total}))
  assert.equal(report.passed,report.total)
}
if (process.versions.electron && process.env.EG_DESKTOP_SCRIPT===__filename) {
  // Only the synthetic profile uses a simulated native decision. Exercise
  // cancellation first and require the exact amount and a safe default.
  const {dialog}=require('electron')
  const ui=!!process.env.EG_CHARGE_REVIEW_TEST
  const expected=ui?sha('EastGenesis statement line v1\nINV-001-L03'):'b'.repeat(64)
  let attempts=0
  dialog.showMessageBox=async (_owner,settings)=>{
    if (settings.defaultId!==0 || settings.cancelId!==0 || !settings.message.includes('USD 0.0034') ||
        !settings.detail.includes(expected.slice(0,12)) || settings.detail.includes(expected)) return {response:0}
    return {response: ++attempts===2?1:0}
  }
  desktop({showAssistIndicators:ui})
} else if (require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1})

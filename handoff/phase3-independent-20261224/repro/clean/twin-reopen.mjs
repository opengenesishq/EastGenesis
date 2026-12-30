#!/usr/bin/env node
/**
 * Packaged Electron end-to-end smoke for the one-sentence task loop.
 *
 * This deliberately uses a local, synthetic OpenAI-compatible HTTP server. It
 * proves the user-visible path (first-launch setup -> model discovery -> save
 * -> send -> assistant result) without reading private Provider config or
 * calling an external service.
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync, realpathSync, readdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import net from 'node:net'

const repoRoot = path.resolve(process.env.CAOGEN_REPO_ROOT || process.cwd())
const require = createRequire(path.join(repoRoot, 'package.json'))
const puppeteer = require('puppeteer-core')
const packageJson = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
const args = parseArgs(process.argv.slice(2))
const seq=process.env.TWIN_ITERATION||'1'
if(!/^[1-9]$/.test(seq)) throw Error('invalid iteration')
const outputDir = path.join(repoRoot, 'test-results', 'twin-'+seq)
const outputPath = path.join(outputDir, 'latest.json')
const checks = []
const requests = []
let restarted=false
const ready=Promise.withResolvers()
const pause=ms=>new Promise(ok=>setTimeout(ok,ms))
const files=['eg-fixture-first.txt','eg-fixture-second.txt']
const commands=files.map((file,i)=>'echo EG-WINDOW-'+(i+1)+' >> '+file)
const toolCalls=commands.map((command,index)=>({index,id:'call_'+index,type:'function',function:{name:'bash',arguments:JSON.stringify({command})}}))
const report = {
  schemaVersion: 1,
  kind: 'independent-two-windows',
  gate: 'independent-two-windows',
  status: 'failed',
  evidenceStrength: args.artifact ? 'packaged-renderer-loopback-click-observed' : 'built-source-renderer-loopback-click-observed',
  providerMode: 'local-synthetic-loopback',
  externalNetwork: false,
  artifact: args.artifact || null,
  checks: []
}

function parseArgs(argv) {
  const parsed = { artifact: null, source: false }
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    if (value === '--artifact') parsed.artifact = argv[++index]
    else if (value === '--source') parsed.source = true
    else if (value === '--help' || value === '-h') {
      console.log('Usage: node scripts/packaged-task-loopback-required.mjs --source | --artifact PATH')
      process.exit(0)
    } else throw new Error(`unknown option: ${value}`)
  }
  if (!parsed.artifact && !parsed.source) parsed.source = true
  if (Boolean(parsed.artifact) === parsed.source) throw new Error('choose exactly one of --source or --artifact')
  return parsed
}

function check(condition, message) { assert.ok(condition, message) }
function pass(name, detail = '') {
  checks.push({ name, status: 'passed', detail })
  console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`)
}
async function runCheck(name, fn) {
  try { await fn(); pass(name) } catch (error) {
    checks.push({ name, status: 'failed', detail: error instanceof Error ? error.message : String(error) })
    throw error
  }
}
function findFreePort(start = 0) {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(start, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : start
      server.close(() => resolve(port))
    })
  })
}
async function waitForDebugPort(port) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return } catch {}
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error(`Electron remote debugging port did not start: ${port}`)
}
async function waitForPage(browser) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const page = (await browser.pages()).find(candidate => !candidate.url().startsWith('devtools://'))
    if (page) return page
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('Electron renderer page did not appear')
}
function executableForArtifact(artifactPath) {
  const resolved = path.resolve(repoRoot, artifactPath)
  check(existsSync(resolved), `artifact missing: ${resolved}`)
  const name = packageJson.productName || 'EastGenesis'
  if (resolved.endsWith('.app')) return path.join(resolved, 'Contents', 'MacOS', name)
  if (resolved.endsWith('-unpacked')) {
    if (process.platform === 'darwin') return path.join(resolved, `${name}.app`, 'Contents', 'MacOS', name)
    if (process.platform === 'win32') return path.join(resolved, `${name}.exe`)
    return path.join(resolved, name)
  }
  return resolved
}
async function stop(child) {
  if (!child || child.exitCode !== null) return
  try { process.kill(process.platform==='win32'?child.pid:-child.pid, 'SIGTERM') } catch { try { child.kill('SIGTERM') } catch {} }
  await new Promise(resolve => setTimeout(resolve, 300))
  if (child.exitCode === null) {
    try { process.kill(process.platform==='win32'?child.pid:-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch {} }
  }
}
function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    request.on('data', chunk => chunks.push(Buffer.from(chunk)))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}
async function startLoopbackServer() {
  const server = createServer(async (request, response) => {
    const body = request.method === 'POST' ? await readRequestBody(request) : ''
    // Keep the request payload in memory only.  It is needed to distinguish the
    // initial model turn from the tool-result continuation; it is never written
    // to the report, so this gate cannot become a credential/config capture.
    requests.push({ method: request.method, path: request.url, hasBody: Boolean(body), body })
    if (request.method === 'GET' && request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ object: 'list', data: [{ id: 'eastgenesis-loopback-model', object: 'model', owned_by: 'eastgenesis-test' }] }))
      return
    }
    if (request.method === 'POST' && request.url === '/v1/chat/completions') {
      let parsed = {}
      try { parsed = JSON.parse(body) } catch {}
      const messages = Array.isArray(parsed.messages) ? parsed.messages : []
      const hasToolResult = messages.some((message) => message?.role === 'tool')
      response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' })
      if (!hasToolResult && !restarted) {
        if(!await ready.promise){ response.end('data: [DONE]\\n\\n');return }
        response.write(`data: ${JSON.stringify({ id: 'chatcmpl-twin', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: toolCalls }, finish_reason: null }] })}\n\n`)
        response.write(`data: ${JSON.stringify({ id: 'chatcmpl-eastgenesis-office-tool', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 20, completion_tokens: 12, total_tokens: 32 } })}\n\n`)
      } else {
        const tool = messages.at(-1)
        const output = typeof tool?.content === 'string' ? tool.content : ''
        const content = restarted?'AFTER-TWIN-800':'WINDOW-RESULT-123'
        response.write(`data: ${JSON.stringify({ id: 'chatcmpl-eastgenesis-office-final', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })}\n\n`)
        response.write(`data: ${JSON.stringify({ id: 'chatcmpl-eastgenesis-office-final', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } })}\n\n`)
      }
      response.end('data: [DONE]\n\n')
      return
    }
    response.writeHead(404, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: { message: 'loopback route not found', type: 'not_found' } }))
  })
  const port = await findFreePort()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return { server, port }
}

async function main() {
  await runCheck('built app inputs exist', () => {
    for (const entry of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html']) {
      check(existsSync(path.join(repoRoot, entry)), `missing ${entry}; run npm run build first`)
    }
  })
  await runCheck('source contract exposes the direct assistant surface', () => {
    const app = readFileSync(path.join(repoRoot, 'src/renderer/src/components/AppListView.tsx'), 'utf8')
    const welcome = readFileSync(path.join(repoRoot, 'src/renderer/src/components/WelcomeView.tsx'), 'utf8')
    check(app.includes('data-product-surface="conversation"') && app.includes('data-simple-workspace'), 'conversation surface is not mounted')
    check(welcome.includes('data-welcome-heading') && welcome.includes('data-composer-autosize'), 'one-sentence composer is not mounted')
  })

  const { server, port: providerPort } = await startLoopbackServer()
  const userData = await mkdtemp(path.join(realpathSync(tmpdir()), 'eastgenesis-task-loopback-'))
  const debugPort = await findFreePort()
  const electronBin = require('electron')
  const executable = args.artifact ? executableForArtifact(args.artifact) : electronBin
  const launchArgs = args.artifact
    ? [`--remote-debugging-port=${debugPort}`, '--user-data-dir', userData]
    : [`--remote-debugging-port=${debugPort}`, path.join(repoRoot, 'out', 'main', 'index.js')]
  const launch = () => spawn(executable, launchArgs, {
    cwd: repoRoot,
    detached: process.platform !== 'win32',
    env: {
      ...process.env,
      CAOGEN_USER_DATA_DIR: userData,
      CAOGEN_MEMORY_DIR: path.join(userData, 'memory'),
      OPENAI_API_KEY: '',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      CAOGEN_RUN_REAL_PROVIDER: ''
    },
    stdio: 'ignore'
  })
  let child=launch()
  let browser
  try {
    await waitForDebugPort(debugPort)
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null })
    const page = await waitForPage(browser)
    const rendererDiagnostics = []
    page.on('console', message => {
      if (message.type() === 'error' || message.type() === 'warning') rendererDiagnostics.push(`${message.type()}: ${message.text()}`)
    })
    page.on('pageerror', error => rendererDiagnostics.push(`pageerror: ${error instanceof Error ? error.message : String(error)}`))
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 })
    await page.waitForSelector('.app', { visible: true, timeout: 30_000 })
    await runCheck('first launch offers inline model setup', async () => {
      await page.waitForSelector('.first-launch-onboarding', { visible: true, timeout: 30_000 })
      await page.click('.first-launch-onboarding .btn-primary')
      await page.waitForSelector('[data-provider-quick-setup]', { visible: true, timeout: 10_000 })
    })
    await runCheck('model discovery and save use the local synthetic Provider', async () => {
      await page.click('[data-provider-preset="custom"]')
      await page.waitForSelector('[data-provider-quick-field="base-url"]', { visible: true, timeout: 10_000 })
      await page.type('[data-provider-quick-field="base-url"]', `http://127.0.0.1:${providerPort}`)
      await page.type('[data-provider-quick-field="api-key"]', require('node:crypto').randomUUID())
      await page.waitForFunction(()=>document.querySelector('[data-provider-quick-action="save"]')?.disabled===false,{timeout:8000})
      await new Promise(done=>setTimeout(done,800))
      await page.click('[data-provider-quick-action="save"]')
      await page.waitForSelector('[data-provider-setup-receipt]', { visible: true, timeout: 20_000 })
      check(requests.some(item => item.method === 'GET' && item.path === '/v1/models'), 'model discovery did not reach the loopback Provider')
      await page.click('[data-provider-setup-action="done"]')
      await page.waitForSelector('.first-launch-onboarding', { hidden: true, timeout: 10_000 })
    })
    await runCheck('two sequential tools in two windows', async () => {
      const input = '.welcome-composer-input'
      await page.waitForSelector(input, { visible: true, timeout: 10_000 })
      // Independent control restricted to one synthetic service.
      const activeScope = await page.$eval('[data-welcome-scope][aria-pressed="true"]', element => element ? element.getAttribute('data-welcome-scope') : null).catch(() => null)
      report.observedScope=activeScope
      check(activeScope !== null, 'connected welcome surface has no active automatic routing scope')
      check(activeScope === 'provider', `unexpected single-provider scope: ${activeScope ?? 'none'}`)
      await page.type(input, '在隔离临时目录检查两个本地审批动作')
      await page.waitForFunction(() => {
        const button = document.querySelector('.welcome-send')
        return button instanceof HTMLButtonElement && !button.disabled
      }, { timeout: 10_000 })
      mkdirSync(outputDir,{recursive:true})
      await page.click('.welcome-send')
      await page.waitForSelector('.chat',{visible:true,timeout:15000})
      await pause(800)
      const meta=await page.evaluate(async()=>{const m=(await window.agentDesk.listSessions())[0];return {id:m.id,cwd:m.cwd,permissions:m.permissionMode,engine:m.engine}})
      const relative=path.relative(realpathSync(userData),realpathSync(meta.cwd))
      check(relative && !relative.startsWith('..') && !path.isAbsolute(relative),'temporary workspace required')
      check(files.every(f=>!existsSync(path.join(meta.cwd,f))),'test output already exists')
      const d=report.dual={isolated:true,mode:meta.permissions,engine:meta.engine,probes:[]}
      const sid=meta.id
      const main=async()=>page.evaluate(async id=>{
        const api=window.agentDesk
        const list=await api.listPendingPermissions(id), raw=await api.getTranscript(id), events=raw.map(row=>row.event)
        const reqs=events.filter(e=>e.kind==='permission-request').map(e=>e.request)
        const results=events.filter(e=>e.kind==='tool-result')
        return {pending:list.map(r=>r.toolUseId),requestCount:reqs.length,
          resolved:events.filter(e=>e.kind==='permission-resolved').map(e=>({tool:reqs.find(r=>r.requestId===e.requestId)?.toolUseId,behavior:e.behavior,reason:e.reasonKind??null})),
          tools:results.map(e=>({id:e.toolUseId,exit:e.exitCode??null,error:e.isError,effectStatus:e.effectStatus??null,denied:String(e.content).includes('拒绝')})),
          finished:events.some(e=>e.kind==='assistant-message'&&JSON.stringify(e).includes('WINDOW-RESULT-123'))}
      },sid)
      const count=async tab=>tab?tab.evaluate(()=>({cards:[...document.querySelectorAll('.permission-card')].map(e=>e.textContent.includes('eg-fixture-first')?0:e.textContent.includes('eg-fixture-second')?1:-1),done:document.querySelector('.chat-scroll')?.innerText.includes('WINDOW-RESULT-123')??false})):null
      let childTab
      const probe=async stage=>{
        const record={stage,backend:await main(),main:await count(page),task:await count(childTab)}
        record.markerCounts=files.map((f,i)=>{
          const p=path.join(meta.cwd,f)
          if(!existsSync(p))return 0
          return readFileSync(p).toString('utf8').replaceAll('\x00','').split('EG-WINDOW-'+(i+1)).length-1
        })
        d.probes.push(record)
        console.log(stage,JSON.stringify(record))
        return record
      }
      const waitFor=async (f,ms=9000)=>{const end=Date.now()+ms;do{if(await f())return true;await pause(150)}while(Date.now()<end);return false}
      ready.resolve(true)
      await waitFor(async()=>{const x=await main();return !!x.pending.length||x.finished})
      await pause(500)
      const primary=await probe('main')
      check(primary.backend.pending[0]==='call_0','first request not pending')
      await page.evaluate(id=>window.agentDesk.openTaskWindow(id),sid)
      await waitFor(async()=>{
        for (const tab of await browser.pages()){
          if(tab===page)continue
          if(await tab.evaluate(id=>window.agentDesk?.taskWindowSessionId===id,sid).catch(()=>false)){childTab=tab;return true}
        }
      })
      check(childTab,'no task window')
      await childTab.waitForSelector('[data-task-window-session]',{visible:true,timeout:8000})
      await pause(1200)
      const both=await probe('both')
      const visible=(b,num)=>[b.main,b.task].every(s=>s.cards.length===1&&s.cards[0]===num)
      await page.screenshot({path:path.join(outputDir,'main-approval.png')})
      await childTab.screenshot({path:path.join(outputDir,'task-approval.png')})
      check(visible(both,0),'two windows did not show the same first request')
      const submit=(tab,n,allow)=>tab.evaluate(({n,allow})=>{
        const card=[...document.querySelectorAll('.permission-card')].find(e=>e.textContent.includes(n===0?'eg-fixture-first':'eg-fixture-second'))
        if(!card)return false
        const button=card.querySelector(allow?'.permission-actions .btn-primary':'.permission-actions button:last-child')
        if(!button||button.disabled)return false
        button.click();return true
      },{n,allow})
      d.firstClicks=await Promise.all([submit(page,0,false),submit(childTab,0,false)])
      await waitFor(async()=>{const x=await main();return x.pending.includes('call_1')||x.finished})
      await pause(650)
      const second=await probe('after-reject')
      check(visible(second,1)&&second.backend.pending[0]==='call_1','second pending mismatch')
      d.secondClicks=await Promise.all([submit(childTab,1,true),submit(page,1,true)])
      await waitFor(async()=>(await main()).finished,12000)
      await pause(1100)
      const last=await probe('after-allow')
      check(last.markerCounts[0]===0&&last.markerCounts[1]===1,'unexpected physical marker counts')
      check(last.main.done&&last.task.done&&last.backend.finished,'assistant reply missing')
      check(last.main.cards.length+last.task.cards.length+last.backend.pending.length===0,'request still pending')
      check(last.backend.requestCount===2&&last.backend.resolved.length===2&&last.backend.resolved.map(e=>e.behavior).join(',')==='deny,allow','resolution count')
      check(last.backend.tools.length===2&&last.backend.tools[0].error&&!last.backend.tools[1].error,'wrong tool effects')
    })
    const saved=await page.evaluate(async()=>{const m=(await window.agentDesk.listSessions())[0];return {id:m.id,cwd:m.cwd}})
    const startCount=requests.filter(r=>r.method==='POST').length
    const {once}=await import('node:events')
    const d=report.reopen={initialPosts:startCount}
    await browser.close().catch(()=>{})
    if(child.exitCode===null)await Promise.race([once(child,'exit'),pause(4200)])
    d.exit=child.exitCode
    await stop(child)
    await pause(800)
    restarted=true
    child=launch()
    await waitForDebugPort(debugPort)
    browser=await puppeteer.connect({browserURL:'http://127.0.0.1:'+debugPort,defaultViewport:null})
    const after=await waitForPage(browser)
    await after.setViewport({width:1440,height:980,deviceScaleFactor:1})
    const card='[data-sidebar-task] > .session-card[role="button"]'
    await after.waitForSelector(card,{visible:true,timeout:15000})
    await pause(1250)
    d.history=await after.$eval(card,e=>e.classList.contains('history-card'))
    await after.evaluate(id=>{window.__live=[];window.agentDesk.onSessionEvent((sid,e,seq)=>{if(sid===id)window.__live.push({kind:e.kind,seq})})},saved.id)
    await after.click(card)
    await after.waitForSelector('.composer-input',{visible:true,timeout:10000})
    await pause(1500)
    const read=tab=>tab.evaluate(async id=>{
      const api=window.agentDesk
      const chat=document.querySelector('.chat-scroll')?.innerText??''
      const sessions=await api.listSessions(), meta=sessions.find(m=>m.id===id)
      const entries=await api.getTranscript(id)
      return {same:!!meta,sole:sessions.length===1,status:meta?.status,
        pending:(await api.listPendingPermissions(id)).length,cards:document.querySelectorAll('.permission-card').length,
        toolResolutions:entries.filter(t=>t.event.kind==='permission-resolved').length,
        pastVisible:chat.includes('WINDOW-RESULT-123'),newVisible:chat.includes('AFTER-TWIN-800'),busy:!!document.querySelector('.working-indicator'),
        postAnswerInTranscript:entries.some(t=>t.event.kind==='assistant-message'&&JSON.stringify(t.event).includes('AFTER-TWIN-800')),
        liveCount:window.__live?.length}
    },saved.id)
    d.reopened=await read(after)
    await after.type('.composer-input','AFTER-TWIN-ASK 请简短回复')
    await pause(300)
    await after.click('.composer-send:not(:disabled)')
    await pause(7000)
    d.afterSend=await read(after)
    d.followupPosts=requests.filter(r=>r.method==='POST').length-startCount
    d.containsOriginal=requests.filter(r=>r.method==='POST').slice(startCount).some(r=>r.body.includes('WINDOW-RESULT-123'))
    d.containsQuestion=requests.filter(r=>r.method==='POST').slice(startCount).some(r=>r.body.includes('AFTER-TWIN-ASK'))
    const markers=()=>files.map((f,i)=>{
      const p=path.join(saved.cwd,f)
      return existsSync(p)?readFileSync(p).toString('utf8').replaceAll('\x00','').split('EG-WINDOW-'+(i+1)).length-1:0
    })
    d.effects=markers()
    await after.screenshot({path:path.join(outputDir,'after-restart.png')})
    try{
      await after.evaluate(id=>window.agentDesk.openTaskWindow(id),saved.id)
      await pause(2500)
      for(const other of await browser.pages()){
        if(other!==after&&await other.evaluate(id=>window.agentDesk?.taskWindowSessionId===id,saved.id).catch(()=>false)){
          d.secondary=await read(other)
          await other.screenshot({path:path.join(outputDir,'reopened-in-task-window.png')})
        }
      }
    }catch{d.secondaryNotObserved=true}
    d.noReplay=d.effects[0]===0&&d.effects[1]===1&&!d.reopened.pending&&!d.reopened.cards&&!d.afterSend.pending&&!d.afterSend.cards
    d.passed=Boolean(d.exit===0&&d.reopened.same&&d.reopened.pastVisible&&d.afterSend.newVisible&&!d.afterSend.busy&&d.noReplay&&d.followupPosts===1&&d.containsOriginal&&d.containsQuestion)
    check(d.passed,'reopen criteria not met')
    report.status='passed'
    report.requestPaths=requests.map(item=>item.method+' '+item.path)
  } finally {
    ready.resolve(false)
    try { if (browser) await Promise.race([browser.close(), new Promise(resolve => setTimeout(resolve, 1_000))]) } catch {}
    await stop(child)
    await rm(userData, { recursive: true, force: true })
    await new Promise(resolve => server.close(resolve))
  }
}

try { await main() } catch (error) {
  report.status = 'failed'
  report.error = error instanceof Error ? error.message : String(error)
  report.requestPaths = requests.map(item => `${item.method} ${item.path}`)
  console.error(`[FAIL] packaged task loopback: ${report.error}`)
}
report.checks = checks
report.finishedAt = new Date().toISOString()
mkdirSync(outputDir, { recursive: true })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`)
console.log(`packaged task loopback: ${report.status}`)
console.log(`report: ${outputPath}`)
process.exit(report.status === 'passed' ? 0 : 1)


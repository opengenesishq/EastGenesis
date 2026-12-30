#!/usr/bin/env node
// Inspection script derived from packaged-failover-loopback-required.mjs.
// Use in an isolated project copy with a preview at candidate/win-unpacked.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import net from 'node:net'

const repoRoot = path.resolve(process.env.CAOGEN_REPO_ROOT || process.cwd())
const require = createRequire(path.join(repoRoot, 'package.json'))
const puppeteer = require('puppeteer-core')
const packageJson = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
const mockCredential=()=>require('node:crypto').randomUUID()
const mode = 'ok-click8'
if (!/^(ok|limited|fixed|approval)-(click|enter|again|closed)([1-9])?$/.test(mode)) throw Error('mode required')
const limit = /^(limited|fixed)-/.test(mode)
const args = parseArgs(['--artifact','candidate/win-unpacked'])
const outputDir = path.join(repoRoot, 'test-results', 'layout-scan')
const outputPath = path.join(outputDir, 'latest.json')
const checks = []
const requests = { primary: [], fallback: [] }
const report = {
  schemaVersion: 1,
  kind: 'independent-restart',
  gate: 'independent-restart',
  status: 'failed',
  evidenceStrength: args.artifact ? 'packaged-renderer-failover-click-observed' : 'built-source-renderer-failover-click-observed',
  providerMode: 'local-synthetic-dual-loopback',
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
      console.log('Usage: node scripts/packaged-failover-loopback-required.mjs --source | --artifact PATH')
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
async function startProviderServer(kind, model, port, requestsForProvider) {
  const server = createServer(async (request, response) => {
    const body = request.method === 'POST' ? await readRequestBody(request) : ''
    let parsedBody = null
    if (body) { try { parsedBody = JSON.parse(body) } catch {} }
    requestsForProvider.push({ method: request.method, path: request.url, body: parsedBody })
    if (request.method === 'GET' && request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ object: 'list', data: [{ id: model, object: 'model', owned_by: `eastgenesis-${kind}-test` }] }))
      return
    }
    if (request.method === 'POST' && request.url === '/v1/chat/completions') {
      if (kind === 'primary' && limit && !postRestart) {
        response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' })
        response.end(JSON.stringify({ error: { message: 'synthetic primary rate limit', type: 'rate_limit_error', code: 'synthetic_primary_rate_limited' } }))
        return
      }
      const messages = Array.isArray(parsedBody?.messages) ? parsedBody.messages : []
      const last = messages.at(-1)
      const prompt = typeof last?.content === 'string' ? last.content : ''
      const content = postRestart ? '已收到追问 REPLY-431' : '首轮回复 TRACE-599' 
      response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' })
      response.write(`data: ${JSON.stringify({ id: 'chatcmpl-eastgenesis-failover', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })}\n\n`)
      response.write(`data: ${JSON.stringify({ id: 'chatcmpl-eastgenesis-failover', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 18, completion_tokens: 10, total_tokens: 28 } })}\n\n`)
      response.end('data: [DONE]\n\n')
      return
    }
    response.writeHead(404, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: { message: 'loopback route not found', type: 'not_found' } }))
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  return server
}
async function createProviderInQuickSetup(page, baseUrl, key, displayName) {
  await page.click('[data-provider-preset="custom"]')
  await page.waitForSelector('[data-provider-quick-field="base-url"]', { visible: true, timeout: 10_000 })
  await page.type('[data-provider-quick-field="base-url"]', baseUrl)
  await page.type('[data-provider-quick-field="api-key"]', key)
  await page.evaluate(() => {
    const details = document.querySelector('[data-provider-quick-connection-details]')
    if (details instanceof HTMLDetailsElement) details.open = true
  })
  await page.waitForSelector('[data-provider-quick-field="name"]', { visible: true, timeout: 10_000 })
  await page.$eval('[data-provider-quick-field="name"]', (element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }, displayName)
  await page.waitForFunction(()=>document.querySelector('[data-provider-quick-action="save"]')?.disabled===false,{timeout:8000})
  await pause(900)
  await page.$eval('[data-provider-quick-action="save"]',el=>{ if(el.disabled) throw Error('save disabled'); el.click() })
  await page.waitForSelector('[data-provider-setup-receipt]', { visible: true, timeout: 25_000 })
  const providerId = await page.$eval('[data-provider-setup-receipt]', element => element.getAttribute('data-provider-setup-receipt'))
  await page.click('[data-provider-setup-action="done"]')
  return providerId
}

const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))
const followup = '复验编号 ASK-431 请继续刚才的任务'
let postRestart = false
const posted = list => list.filter(x=>x.method === 'POST' && x.path === '/v1/chat/completions')
async function trace(tab,stage,primaryId,initialId) {
  const state = await tab.evaluate(async (primary,initial) => {
    const api = window.agentDesk
    const providers = await api.listProviders()
    const sessions = await api.listSessions()
    const text = document.body.innerText
    const who = id => !id ? 'unset' : id===primary ? 'primary' : id===providers.find(p=>p.id!==primary)?.id ? 'fallback' : 'other'
    return {
      time:Date.now(), providers:providers.map(p=>({
        role:who(p.id), ready:p.ready,hasToken:p.hasToken,credentialMigrationRequired:p.credentialMigrationRequired,
        hasActiveKey:!!p.activeKeyId, credentialRouteReason:p.credentialRouteReason,
        keys:p.apiKeys.map(k=>({active:k.active,available:k.available,disabled:k.disabled,
          lastFailureAt:k.lastFailureAt??null,routingBlockedReason:k.routingBlockedReason??null,
          failureCooldownMinutes:k.policy?.failureCooldownMinutes}))})),
      sessions:sessions.map(s=>({same:initial?s.id===initial:undefined,role:who(s.providerId),scope:s.routingScope,model:s.model,status:s.status,missingKeyInMeta:JSON.stringify(s).includes('缺少 API Key')})),
      history:(await api.listHistory()).length,
      sidebar:document.querySelectorAll('[data-sidebar-task]').length,
      input:!!document.querySelector('.composer-input'),
      welcome:!!document.querySelector('.welcome-composer-input'),
      missingKey:text.includes('缺少 API Key'),duplicate:text.includes('已在运行'),
      
      firstPromptVisible:(document.querySelector('.chat-scroll')?.innerText||'').includes('FIRST-599'),firstReplyVisible:(document.querySelector('.chat-scroll')?.innerText||'').includes('TRACE-599'),
      throttlingMessage:/冷却|暂不可用/.test(text),timeToRetry:/[0-9]{1,2}:[0-9]{2}|[0-9]+\s*(分钟|秒)后/.test(text.split('\n').filter(l=>/冷却|暂不可用/.test(l)).join('')),
      followupReply:[...document.querySelectorAll('.msg-assistant .assistant-text')].some(node=>node.textContent?.includes('REPLY-431'))
    }
  },primaryId,initialId)
  const counts = {primary:posted(requests.primary).length,fallback:posted(requests.fallback).length}
  report.stages.push({stage,...state,counts})
  writeFileSync(path.join(outputDir,'progress.json'),JSON.stringify(report.stages,null,2))
  console.log(stage,state.providers.find(p=>p.role==='primary')?.keys[0].routingBlockedReason,state.missingKey,state.input,counts)
  if (['after-first','immediate-open','immediate-followup'].includes(stage)) await tab.screenshot({path:path.join(outputDir,stage+'.png')})
  return state
}
async function restartAndAsk(tab,primaryId,initialId,tag) {
  await tab.waitForSelector('[data-sidebar-task]',{visible:true,timeout:14000})
  await pause(1200)
  await trace(tab,tag+'-before',primaryId,initialId)
  const card='[data-sidebar-task] > .session-card[role="button"]'
  await tab.waitForSelector(card,{visible:true,timeout:9000})
  report.openedVia=await tab.$eval(card,node=>node.classList.contains('history-card')?'history':'active')
  await tab.evaluate(id=>{
    window.__observed=[]
    window.agentDesk.onSessionEvent((sid,event,seq)=>{
      if(sid===id) window.__observed.push({seq,kind:event.kind,status:event.status})
    })
  },initialId)
  if(mode.includes('-enter')) {
    await tab.focus(card)
    check(await tab.$eval(card,e=>e===document.activeElement),'card focus was not established')
    await tab.keyboard.press('Enter')
  } else await tab.click(card)
  await pause(2200)
  const restored=await trace(tab,tag+'-open',primaryId,initialId)
  let clicked=false
  if(restored.input) {
    await tab.type('.composer-input',followup)
    await pause(350)
    const send=await tab.$('.composer-send:not(:disabled)')
    if(send) {await send.click(); clicked=true}
    await tab.waitForFunction(()=>[...document.querySelectorAll('.msg-assistant .assistant-text')].some(node=>node.textContent?.includes('REPLY-431')),{timeout:6000}).catch(()=>{})
    await pause(900)
  }
  const end = await trace(tab,tag+'-followup',primaryId,initialId)
  const delivered = list => posted(list).some(r=>JSON.stringify(r.body?.messages??[]).includes('ASK-431'))
  return {clicked,receivedPrimary:delivered(requests.primary),receivedFallback:delivered(requests.fallback),reply:end.followupReply,same:end.sessions.some(s=>s.same)}
}
async function main() {
  mkdirSync(outputDir,{recursive:true})
  report.stages=[]
  report.exits=[]
  await runCheck('built app inputs exist', () => {
    for (const entry of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html']) {
      check(existsSync(path.join(repoRoot, entry)), `missing ${entry}; run npm run build first`)
    }
  })
  await runCheck('source exposes fallback controls and direct assistant surface', () => {
    const settings = readFileSync(path.join(repoRoot, 'src/renderer/src/components/SettingsModal.tsx'), 'utf8')
    const app = readFileSync(path.join(repoRoot, 'src/renderer/src/components/AppListView.tsx'), 'utf8')
    check(settings.includes('data-settings-field="fallback-provider"') && settings.includes('data-settings-field="fallback-model"'), 'fallback controls are not addressable')
    check(app.includes('data-product-surface="conversation"') && app.includes('data-simple-workspace'), 'conversation surface is not mounted')
  })

  const primaryPort = await findFreePort()
  const fallbackPort = await findFreePort()
  const primaryServer = await startProviderServer('primary', 'eastgenesis-primary-model', primaryPort, requests.primary)
  const fallbackServer = await startProviderServer('fallback', 'eastgenesis-fallback-model', fallbackPort, requests.fallback)
  const userData = await mkdtemp(path.join(realpathSync(tmpdir()), 'eastgenesis-failover-loopback-'))
  const debugPort = await findFreePort()
  const electronBin = require('electron')
  const executable = args.artifact ? executableForArtifact(args.artifact) : electronBin
  const launchArgs = args.artifact
    ? [`--remote-debugging-port=${debugPort}`, '--user-data-dir', userData]
    : [`--remote-debugging-port=${debugPort}`, path.join(repoRoot, 'out', 'main', 'index.js')]
  const startDesktop = () => spawn(executable, launchArgs, {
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
  let child = startDesktop()
  let browser
  try {
    await waitForDebugPort(debugPort)
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null })
    const page = await waitForPage(browser)
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 })
    await page.waitForSelector('.app', { visible: true, timeout: 30_000 })


    const frames=[]
    async function capture(id,width=1320,height=860,shot=true) {
      await page.setViewport({width,height,deviceScaleFactor:1})
      await pause(310)
      const record=await page.evaluate(()=>{
        function measure(selector){
          const el=document.querySelector(selector)
          if(!el)return null
          const r=el.getBoundingClientRect()
          if(!r.width||!r.height)return null
          const style=getComputedStyle(el)
          let L=0,T=0,R=window.innerWidth,B=window.innerHeight
          for(let par=el.parentElement;par;par=par.parentElement){
            let rect=par.getBoundingClientRect(),s=getComputedStyle(par)
            if(s.overflowY!=='visible'){T=Math.max(T,rect.top); B=Math.min(B,rect.bottom)}
            if(s.overflowX!=='visible'){L=Math.max(L,rect.left); R=Math.min(R,rect.right)}
          }
          const visibleW=Math.max(0,Math.min(R,r.right)-Math.max(L,r.left))
          const visibleH=Math.max(0,Math.min(B,r.bottom)-Math.max(T,r.top))
          const q=n=>Math.round(n)
          return {x:q(r.x),y:q(r.y),w:q(r.width),h:q(r.height),visibleWidth:q(visibleW),visibleHeight:q(visibleH),size:style.fontSize,overflowX:Math.max(0,el.scrollWidth-el.clientWidth),overflowY:Math.max(0,el.scrollHeight-el.clientHeight)}
        }
        const selectors=['.app','.sidebar','.main','.desktop-view-header','.workbench','.workbench-main-row','.workbench-primary','.workbench-side','.workbench-panel-tabs','.workbench-panel-close','.workbench-chat','.chat','.chat-header','.chat-title','.chat-scroll','.chat-inner','.workbench-runtime-info','.first-task-workbench-progress','.composer','.composer-input','.composer-send','.welcome','.welcome-send','.welcome-composer-input','.first-launch-onboarding','.first-launch-onboarding-card','.first-launch-onboarding .btn-primary','.provider-quick-setup','.settings-page','.settings-tabs','.settings-page-actions .btn-primary','.activity-center','.activity-filters']
        const boxes=Object.fromEntries(selectors.map(s=>[s,measure(s)]).filter(e=>e[1]))
        return {width:innerWidth,height:innerHeight,boxes,documentXOverflow:document.documentElement.scrollWidth-innerWidth}
      })
      frames.push({id,...record})
      if(shot)await page.screenshot({path:path.join(outputDir,id+'.png')})
      writeFileSync(path.join(outputDir,'measurements.json'),JSON.stringify({source:'Windows x64 unpacked 0.1.9, local synthetic service, CSS viewport, scale 1, measurements before interaction with target controls',frames},null,2))
    }
    async function series(stem,variants=[[1320,860],[1024,720],[800,600],[600,520],[360,520]]){
      for(const [w,h] of variants)await capture(stem+'-'+w,w,h)
      await page.setViewport({width:1440,height:1000,deviceScaleFactor:1})
      await pause(305)
    }

    await runCheck('first launch configures the primary Provider', async () => {
      await page.waitForSelector('.first-launch-onboarding', { visible: true, timeout: 30_000 })
      await series('onboarding',[[1320,860],[600,520],[360,520]])
      await page.click('.first-launch-onboarding .btn-primary')
      await page.waitForSelector('[data-provider-quick-setup]', { visible: true, timeout: 10_000 })
      await series('connect',[[1320,860],[800,600],[360,520]])
      await createProviderInQuickSetup(page, `http://127.0.0.1:${primaryPort}`, mockCredential(), '主线路（合成）')
      await page.waitForSelector('.first-launch-onboarding', { hidden: true, timeout: 10_000 })
      check(requests.primary.some(item => item.method === 'GET' && item.path === '/v1/models'), 'primary model discovery did not reach the loopback Provider')
    })
    const primaryProviderId = await page.evaluate(async () => {
      const providers = await window.agentDesk.listProviders()
      return providers.find(provider => provider.name.includes('主线路'))?.id ?? providers[0]?.id ?? ''
    })
    check(primaryProviderId, 'primary Provider was not selected after first setup')
    await page.evaluate((id) => { window.__eastgenesisPrimaryProviderId = id }, primaryProviderId)

    await runCheck('settings adds a fallback Provider', async () => {
      await series('start')
      await page.click('[data-sidebar-action="personal-menu"]')
      await page.click('[data-sidebar-action="settings"]')
      await page.waitForSelector('.settings-page', { visible: true, timeout: 10_000 })
      await series('settings',[[1320,860],[1024,720],[600,520],[360,520]])
      await page.click('[data-settings-tab="providers"]')
      await page.waitForSelector('[data-provider-add]', { visible: true, timeout: 10_000 })
      await series('providers',[[1320,860],[1024,720],[600,520],[360,520]])
      await page.click('[data-provider-add]')
      await page.waitForSelector('[data-provider-quick-setup]', { visible: true, timeout: 10_000 })
      const fallbackProviderId = await createProviderInQuickSetup(page, `http://127.0.0.1:${fallbackPort}`, mockCredential(), '备用线路（合成）')
      await page.waitForSelector('[data-provider-add]', { visible: true, timeout: 10_000 })
      check(requests.fallback.some(item => item.method === 'GET' && item.path === '/v1/models'), 'fallback model discovery did not reach the loopback Provider')
      await page.evaluate(async ({ primaryId, fallbackId }) => {
        for (const [providerId, model] of [[primaryId, 'eastgenesis-primary-model'], [fallbackId, 'eastgenesis-fallback-model']]) {
          await window.agentDesk.updateProvider(providerId, {
            advancedConfig: {
              schemaVersion: 1,
              modelProfiles: [{
                model,
                // Give the primary a deterministic routing advantage in this
                // local fixture; the fallback remains fully tool-capable.
                capabilities: model.includes('primary')
                  ? ['text', 'tools', 'reasoning', 'coding', 'summarization', 'longcontext']
                  : ['text', 'tools'],
                pricing: model.includes('primary')
                  ? { currency: 'USD', inputPerMillion: 0.1, outputPerMillion: 0.2, source: 'user' }
                  : { currency: 'USD', inputPerMillion: 100, outputPerMillion: 100, source: 'user' },
                contextWindow: 128000
              }]
            }
          })
        }
      }, { primaryId: await page.evaluate(() => window.__eastgenesisPrimaryProviderId), fallbackId: fallbackProviderId })
      await page.evaluate((id) => { window.__eastgenesisFallbackProviderId = id }, fallbackProviderId)
    })

    await runCheck('settings bind the fallback route without exposing credentials', async () => {
      await page.click('[data-settings-tab="models"]')
      await page.waitForSelector('[data-settings-field="fallback-provider"]', { timeout: 10_000 })
      await capture('models-1320')
      await page.setViewport({width:1440,height:1000,deviceScaleFactor:1})
      await page.evaluate(() => { const details = document.querySelector('[data-models-advanced]'); if (details instanceof HTMLDetailsElement) details.open = true })
      const fallbackProviderId = await page.evaluate(() => window.__eastgenesisFallbackProviderId)
      check(typeof fallbackProviderId === 'string' && fallbackProviderId.length > 0, 'fallback Provider identity was not retained')
      await page.waitForFunction((id) => [...document.querySelectorAll('[data-settings-field="fallback-provider"] option')].some(option => option.value === id), {}, fallbackProviderId)
      await page.select('[data-settings-field="fallback-provider"]', fallbackProviderId)
      await page.waitForFunction(() => [...document.querySelectorAll('[data-settings-field="fallback-model"] option')].some(option => option.value === 'eastgenesis-fallback-model'), {},)
      await page.select('[data-settings-field="fallback-model"]', 'eastgenesis-fallback-model')
      const enabled = await page.$eval('[data-settings-field="failover-enabled"]', element => element.checked)
      if (!enabled) await page.click('[data-settings-field="failover-enabled"]')
      await page.waitForSelector('.settings-page-actions .btn-primary', { visible: true, timeout: 10_000 })
      await page.click('.settings-page-actions .btn-primary')
      await page.waitForSelector('.settings-page', { hidden: true, timeout: 15_000 })
      check(Boolean(fallbackProviderId), 'fallback Provider selection did not resolve')
      const persistedSettings = await page.evaluate(() => window.agentDesk.getSettings())
      check(persistedSettings.fallbackProviderId === fallbackProviderId, 'fallback Provider was not persisted in the settings domain')
      check(persistedSettings.fallbackModel === 'eastgenesis-fallback-model', 'fallback model was not persisted in the settings domain')
      check(persistedSettings.failoverEnabled === true, 'failover was not enabled in the settings domain')
    })

    await runCheck('primary failure switches Provider and preserves the sentence context', async () => {
      await page.waitForSelector('.welcome-composer-input', { visible: true, timeout: 10_000 })
      // Provider-scoped sessions intentionally cannot cross a Provider
      // boundary. Select the Across-providers AUTO scope on the home surface so
      // the configured fallback is part of this turn's frozen recovery catalog.
      await page.waitForSelector('[data-welcome-scope="global"]', { visible: true, timeout: 10_000 })
      await page.click('[data-welcome-scope="global"]')
      await page.waitForSelector('[data-welcome-scope="global"][aria-pressed="true"]',{timeout:5000})
      await page.waitForSelector('.welcome-composer-input', { visible: true, timeout: 30_000 })
      await trace(page,'ready',primaryProviderId)
      const prompt = '复验问题 FIRST-599 请简要回复' 
      await page.type('.welcome-composer-input', prompt)
      await page.waitForFunction(() => {
        const button = document.querySelector('.welcome-send')
        return button instanceof HTMLButtonElement && !button.disabled
      }, { timeout: 10_000 })
      await page.click('.welcome-send')
      try {
        await page.waitForSelector('.chat', { visible: true, timeout: 45_000 })
      } catch (error) {
        throw new Error('chat window did not appear')
      }
      await page.waitForFunction(() => [...document.querySelectorAll('.msg-assistant .assistant-text')].some(node => node.textContent?.includes('TRACE-599')),{timeout:20000})
      const first = posted(limit ? requests.fallback : requests.primary)[0]
      check(posted(requests.primary).length===1 && posted(requests.fallback).length===Number(limit),'unexpected first route')
      check(JSON.stringify(first?.body?.messages || []).includes('FIRST-599'),'missing first prompt')
      if (limit) await page.waitForSelector('[data-assistant-routing-status="failover"]',{visible:true,timeout:8000})
    })
    await pause(1050)

    await series('result',[[1440,1000],[1320,860],[1024,720],[800,600],[600,520],[360,520]])
    if(await page.$('.workbench-panel-close')) {
      await page.evaluate(()=>document.querySelector('.workbench-panel-close')?.click())
      await pause(500)
    }
    await series('chat')
    await page.click('[data-sidebar-action="activity"]')
    await page.waitForSelector('.activity-filters',{visible:true,timeout:5500})
    await series('activity',[[1320,860],[600,520],[360,520]])
    report.status='passed'
    report.frames=frames.length
  } finally {
    try { if (browser) await Promise.race([browser.close(), new Promise(resolve => setTimeout(resolve, 1_000))]) } catch {}
    await stop(child)
    await rm(userData, { recursive: true, force: true })
    await Promise.all([new Promise(resolve => primaryServer.close(resolve)), new Promise(resolve => fallbackServer.close(resolve))])
  }
}

try { await main() } catch (error) {
  report.status = 'failed'
  report.error = error instanceof Error ? error.message : String(error)
  report.requestPaths = {
    primary: requests.primary.map(item => `${item.method} ${item.path}`),
    fallback: requests.fallback.map(item => `${item.method} ${item.path}`)
  }
  console.error(`[FAIL] packaged failover loopback: ${report.error}`)
}
report.checks = checks
report.finishedAt = new Date().toISOString()
mkdirSync(outputDir, { recursive: true })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`)
console.log(`packaged failover loopback: ${report.status}`)
console.log(`report: ${outputPath}`)
process.exit(report.status === 'passed' ? 0 : 1)



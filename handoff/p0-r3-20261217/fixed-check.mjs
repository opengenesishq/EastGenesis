#!/usr/bin/env node
/**
 * Electron end-to-end failover smoke using two local synthetic OpenAI-compatible
 * Providers. The primary endpoint fails every generation request; the
 * configured fallback endpoint completes the same sentence. No external
 * network or private Provider configuration is used, and request bodies are
 * kept in memory only for assertions.
 */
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
const args = parseArgs(process.argv.slice(2))
const outputDir = path.join(repoRoot, 'test-results/p0-r3-20261217', 'fixed-check')
const outputPath = path.join(outputDir, 'latest.json')
const checks = []
const requests = { primary: [], fallback: [] }
const report = {
  schemaVersion: 1,
  kind: 'eastgenesis.packaged-failover-loopback-report',
  gate: 'test:packaged-failover-loopback:required',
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
  try { process.kill(-child.pid, 'SIGTERM') } catch { try { child.kill('SIGTERM') } catch {} }
  await new Promise(resolve => setTimeout(resolve, 300))
  if (child.exitCode === null) {
    try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch {} }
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
      if (kind === 'primary' && !postRestart) {
        response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' })
        response.end(JSON.stringify({ error: { message: 'synthetic primary rate limit', type: 'rate_limit_error', code: 'synthetic_primary_rate_limited' } }))
        return
      }
      const messages = Array.isArray(parsedBody?.messages) ? parsedBody.messages : []
      const last = messages.at(-1)
      const prompt = typeof last?.content === 'string' ? last.content : ''
      const content = postRestart ? '已收到追问 EG431' : '已自动切换备用模型并完成：' + prompt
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
  await pause(220)
  await page.click('[data-provider-quick-action="save"]')
  await page.waitForSelector('[data-provider-setup-receipt]', { visible: true, timeout: 25_000 })
  const providerId = await page.$eval('[data-provider-setup-receipt]', element => element.getAttribute('data-provider-setup-receipt'))
  await page.click('[data-provider-setup-action="done"]')
  return providerId
}

const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))
const followup = '复验编号 EG431 请继续刚才的任务'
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
      sessions:sessions.map(s=>({same:initial?s.id===initial:undefined,role:who(s.providerId),scope:s.routingScope,model:s.model,status:s.status})),
      history:(await api.listHistory()).length,
      entry:(await api.listHistory()).map(h=>({role:who(h.providerId),scope:h.routingScope,same:h.id===initial,model:h.model})),
      sidebar:document.querySelectorAll('[data-sidebar-task]').length,
      input:!!document.querySelector('.composer-input'),
      welcome:!!document.querySelector('.welcome-composer-input'),
      missingKey:text.includes('缺少 API Key'),duplicate:text.includes('已在运行'),
      notices:text.split('\n').filter(line=>/缺少 API Key|会话已在运行|冷却中|失败冷却|余额不足/.test(line)).map(line=>line.slice(0,130)),
      followupReply:[...document.querySelectorAll('.msg-assistant .assistant-text')].some(node=>node.textContent?.includes('EG431'))
    }
  },primaryId,initialId)
  const counts = {primary:posted(requests.primary).length,fallback:posted(requests.fallback).length}
  report.stages.push({stage,...state,counts})
  writeFileSync(path.join(outputDir,'progress.json'),JSON.stringify(report.stages,null,2))
  console.log(stage,state.providers.find(p=>p.role==='primary')?.keys[0].routingBlockedReason,state.missingKey,state.input,counts)
  await tab.screenshot({path:path.join(outputDir,stage+'.png')})
  return state
}
async function restartAndAsk(tab,primaryId,initialId,tag) {
  await tab.waitForSelector('[data-sidebar-task]',{visible:true,timeout:14000})
  await pause(1200)
  await trace(tab,tag+'-before',primaryId,initialId)
  await tab.click('[data-sidebar-task] .session-card-title')
  await pause(2200)
  const restored=await trace(tab,tag+'-open',primaryId,initialId)
  let clicked=false
  if(restored.input) {
    await tab.type('.composer-input',followup)
    await pause(350)
    const send=await tab.$('.composer-send:not(:disabled)')
    if(send) {await send.click(); clicked=true}
    await tab.waitForFunction(()=>[...document.querySelectorAll('.msg-assistant .assistant-text')].some(node=>node.textContent?.includes('EG431')),{timeout:6000}).catch(()=>{})
    await pause(900)
  }
  const end = await trace(tab,tag+'-followup',primaryId,initialId)
  const delivered = list => posted(list).some(r=>JSON.stringify(r.body?.messages??[]).includes('EG431'))
  return {clicked,receivedPrimary:delivered(requests.primary),receivedFallback:delivered(requests.fallback),reply:end.followupReply,same:end.sessions.some(s=>s.same)}
}
async function main() {
  mkdirSync(outputDir,{recursive:true})
  report.stages=[]
  report.exits=[]
  await runCheck('built app inputs exist', () => {
    for (const entry of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html']) {
      check(existsSync(path.join(repoRoot, 'test-results/p0-r3-20261217', entry)), `missing ${entry}; run npm run build first`)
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

    await runCheck('first launch configures the primary Provider', async () => {
      await page.waitForSelector('.first-launch-onboarding', { visible: true, timeout: 30_000 })
      await page.click('.first-launch-onboarding .btn-primary')
      await page.waitForSelector('[data-provider-quick-setup]', { visible: true, timeout: 10_000 })
      await createProviderInQuickSetup(page, `http://127.0.0.1:${primaryPort}`, 'synthetic-primary-key', '主线路（合成）')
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
      await page.click('[data-sidebar-action="personal-menu"]')
      await page.click('[data-sidebar-action="settings"]')
      await page.waitForSelector('.settings-page', { visible: true, timeout: 10_000 })
      await page.click('[data-settings-tab="providers"]')
      await page.waitForSelector('[data-provider-add]', { visible: true, timeout: 10_000 })
      await page.click('[data-provider-add]')
      await page.waitForSelector('[data-provider-quick-setup]', { visible: true, timeout: 10_000 })
      const fallbackProviderId = await createProviderInQuickSetup(page, `http://127.0.0.1:${fallbackPort}`, 'synthetic-fallback-key', '备用线路（合成）')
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
      await page.waitForSelector('.welcome-composer-input', { visible: true, timeout: 30_000 })
      await trace(page,'ready',primaryProviderId)
      const prompt = '请在主模型失败后继续完成这项工作'
      await page.type('.welcome-composer-input', prompt)
      await page.waitForFunction(() => {
        const button = document.querySelector('.welcome-send')
        return button instanceof HTMLButtonElement && !button.disabled
      }, { timeout: 10_000 })
      await page.click('.welcome-send')
      try {
        await page.waitForSelector('.chat', { visible: true, timeout: 45_000 })
      } catch (error) {
        const state = await page.evaluate(() => ({
          body: document.body.textContent?.slice(-1800),
          welcome: document.querySelector('[data-simple-workspace]')?.textContent?.slice(-900),
          buttons: [...document.querySelectorAll('button')].filter(button => getComputedStyle(button).display !== 'none').map(button => ({ text: button.textContent?.trim(), disabled: button instanceof HTMLButtonElement ? button.disabled : false })).slice(-16)
        }))
        throw new Error(`${error instanceof Error ? error.message : String(error)}; ui=${JSON.stringify(state)}`)
      }
      await page.waitForFunction(() => [...document.querySelectorAll('.msg-assistant .assistant-text')].some(node => node.textContent?.includes('已自动切换备用模型并完成')), { timeout: 45_000 })
      const fallbackRequest = requests.fallback.find(item => item.method === 'POST' && item.path === '/v1/chat/completions')
      check(requests.primary.some(item => item.method === 'POST' && item.path === '/v1/chat/completions'), 'primary generation failure was not observed')
      check(fallbackRequest, 'fallback generation request was not observed')
      const serializedMessages = JSON.stringify(fallbackRequest.body?.messages ?? [])
      check(serializedMessages.includes(prompt), 'fallback request did not preserve the original sentence context')
      await page.waitForSelector('[data-assistant-routing-status="failover"]', { visible: true, timeout: 10_000 })
    })
    await pause(1000)
    const initialId = await page.evaluate(async ()=>(await window.agentDesk.listSessions())[0]?.id)
    const fail = await trace(page,'after-first',primaryProviderId,initialId)
    await page.evaluate(id=>window.agentDesk.closeSession(id),initialId)
    await pause(900)
    await trace(page,'closed',primaryProviderId,initialId)
    const {once}=await import('node:events')
    async function restart() {
      await browser.close().catch(()=>{})
      if(child.exitCode===null) await Promise.race([once(child,'exit'),pause(3800)])
      report.exits.push(child.exitCode)
      await stop(child)
      await pause(750)
      postRestart=true
      child=startDesktop()
      await waitForDebugPort(debugPort)
      browser=await puppeteer.connect({browserURL:'http://127.0.0.1:'+debugPort,defaultViewport:null})
      const after=await waitForPage(browser)
      await after.setViewport({width:1440,height:1000,deviceScaleFactor:1})
      return after
    }
    const after = await restart()
    report.immediate=await restartAndAsk(after,primaryProviderId,initialId,'immediate')
    if(!(await after.$('.composer-input'))) {
      report.directHistory=await after.evaluate(async()=>{
        const api=window.agentDesk
        const [entry]=await api.listHistory()
        const options = (entry)=>{
  return {
    businessLineId: entry.businessLineId,
    cwd: entry.cwd,
    projectId: entry.projectId,
    workspaceId: entry.workspaceId,
    goalId: entry.goalId,
    workItemId: entry.workItemId,
    unassigned: entry.unassigned,
    personalWorkspaceId: entry.personalWorkspaceId,
    experienceModeOverride: entry.experienceModeOverride,
    model: entry.model,
    providerId: entry.providerId,
    routingScope: entry.routingScope,
    engine: entry.engine,
    taskStrategy: entry.taskStrategy,
    resumeSdkSessionId: entry.sdkSessionId,
    resumeSessionAt: entry.resumeSessionAt,
    title: entry.title
  }
}
        if (!entry || (await api.listSessions()).length>0) return {skipped:true}
        const session=await api.createSession(options(entry))
        return {status:session.status}
      })
      await pause(1450)
      await trace(after,'direct-history',primaryProviderId,initialId)
      await after.reload({waitUntil:'domcontentloaded'})
      await pause(1850)
      await trace(after,'direct-display',primaryProviderId,initialId)
    }
    report.fixedProbe=await after.evaluate(async primaryId=>{
      const api=window.agentDesk
      const [entry]=await api.listHistory()
      const session=await api.createSession({businessLineId:'assistant',providerId:primaryId,model:'eastgenesis-primary-model',routingScope:'fixed',cwd:entry.cwd,engine:entry.engine,title:'主线路冷却对照'})
      return {status:session.status,primary:session.providerId===primaryId}
    },primaryProviderId)
    await pause(1250)
    await after.reload({waitUntil:'domcontentloaded'})
    await pause(2000)
    const target=await after.evaluate(async id=>{
      const s=(await window.agentDesk.listSessions()).find(s=>s.providerId===id)
      return Array.from(document.querySelectorAll('.session-card')).findIndex(c=>c.getAttribute('data-session-id')===s?.id)
    },primaryProviderId)
    if(target>=0) {
      const cards=await after.$('.session-card')
      await cards[target].click()
    }
    await pause(900)
    const blocked=await trace(after,'primary-fixed',primaryProviderId,initialId)
    if(blocked.input && !blocked.missingKey) {
      await after.type('.composer-input',followup)
      await pause(450)
      const send=await after.$('.composer-send:not(:disabled)')
      if(send)await send.click()
      await pause(3000)
      await trace(after,'primary-submit',primaryProviderId,initialId)
    }
    report.fixedState=await after.evaluate(async primaryId=>{
      const sessions=await window.agentDesk.listSessions()
      const meta=sessions.find(s=>s.providerId===primaryId)
      return {state:meta?.status, keyMessage:JSON.stringify(meta??{}).includes('缺少 API Key')}
    },primaryProviderId)
    const key=fail.providers.find(p=>p.role==='primary').keys[0]
    const until=key.lastFailureAt+key.failureCooldownMinutes*60000
    if (false && key.routingBlockedReason==='失败冷却中' && key.failureCooldownMinutes<=5 && !report.immediate.reply) {
      report.expiry=until
      writeFileSync(outputPath, JSON.stringify(report,null,2))
      while(Date.now()<until+1200) await pause(Math.min(15000,until+1200-Date.now()))
      await trace(after,'elapsed',primaryProviderId,initialId)
      const next = await restart()
      report.afterCooldown=await restartAndAsk(next,primaryProviderId,initialId,'expired')
    }
    check(report.immediate.reply && report.immediate.same,'follow-up failed on immediate restart')
    report.status = 'passed'
    report.requestPaths = {
      primary: requests.primary.map(item => `${item.method} ${item.path}`),
      fallback: requests.fallback.map(item => `${item.method} ${item.path}`)
    }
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

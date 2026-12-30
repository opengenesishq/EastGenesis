const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const http = require('node:http')
const { app, BrowserWindow, ipcMain } = require('electron')

const repoRoot = process.cwd()
const tmpRoot = fs.realpathSync(os.tmpdir())
const tmpUserData = fs.mkdtempSync(path.join(tmpRoot, 'caogen-failover-'))
const workDir = fs.mkdtempSync(path.join(tmpRoot, 'caogen-failover-work-'))
const outputDir = path.join(repoRoot, 'test-results', 'provider-failover-loopback')
const outputPath = path.join(outputDir, 'latest.json')
const checks = []
const report = {
  schemaVersion: 1,
  kind: 'eastgenesis.provider-failover-loopback-report',
  gate: 'test:provider-failover-loopback:required',
  status: 'failed',
  evidenceStrength: 'built-source-failover-observed',
  providerMode: 'local-synthetic-loopback',
  externalNetwork: false,
  checks: []
}
process.env.CAOGEN_USER_DATA_DIR = tmpUserData

function check(name, ok, detail = '') {
  checks.push({ name, status: ok ? 'passed' : 'failed', detail: String(detail).slice(0, 240) })
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${name}${detail ? ` — ${detail}` : ''}`)
}

function waitFor(fn, timeoutMs, label) {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try { const v = await fn(); if (v) return resolve(v) } catch {}
      if (Date.now() - start > timeoutMs) return reject(new Error(label))
      setTimeout(tick, 150)
    }
    void tick()
  })
}

async function invoke(channel, ...rest) {
  const map = ipcMain._invokeHandlers
  if (!map || !map.has(channel)) throw new Error(`通道未注册: ${channel}`)
  const win = await waitFor(() => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()), 10_000, 'main window not ready')
  const sender = win.webContents
  await waitFor(() => {
    const frameUrl = sender.mainFrame?.url || ''
    return !sender.isDestroyed() && frameUrl.startsWith('file:')
  }, 10_000, 'renderer frame not ready')
  return map.get(channel)({ sender, senderFrame: sender.mainFrame }, ...rest)
}

function startFailoverMockServer() {
  const requestLog = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      let model = null
      try { model = JSON.parse(body || '{}').model || null } catch {}
      requestLog.push({ method: req.method, url: req.url, model })
      const json = (status, payload) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)) }
      if (req.url === '/v1/models') return json(200, { data: [{ id: 'alpha-model' }, { id: 'beta-model' }] })
      if (req.url.endsWith('/chat/completions')) {
        if (model === 'alpha-model') return json(500, { error: { message: 'upstream server down', type: 'server_error' } })
        if (model === 'beta-model') return json(200, { id: 'chatcmpl-beta', object: 'chat.completion', model: 'beta-model', choices: [{ index: 0, message: { role: 'assistant', content: 'recovered-by-beta' }, finish_reason: 'stop' }] })
        return json(404, { error: { message: `unknown model ${model}` } })
      }
      return json(404, { error: { message: 'not found' } })
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}`, requestLog })))
}

async function run() {
  require(path.join(repoRoot, 'out', 'main', 'index.js'))
  await waitFor(() => ipcMain._invokeHandlers && ipcMain._invokeHandlers.has('settings-domain:update'), 10_000, 'ipc not ready')
  await new Promise((r) => setTimeout(r, 900))

  await invoke('settings-domain:update', { failoverEnabled: true })
  const failover = await startFailoverMockServer()
  let sessionId = null
  try {
    const primary = await invoke('providers:create', {
      name: 'Failover Primary', baseUrl: `${failover.base}/v1`, token: 'recovery-key',
      models: ['alpha-model', 'beta-model'], openaiProtocol: 'chat'
    })
    check('primary provider created with two models', Boolean(primary?.id), JSON.stringify(primary))
    const primaryId = primary.id

    // 让 provider discover 模型后标记为健康（对齐 provider-restart-recheck 行为）
    const discovered = await invoke('providers:fetchModels', {
      providerId: primaryId, baseUrl: `${failover.base}/v1`, token: 'recovery-key', openaiProtocol: 'chat'
    })
    check('provider discovered models', Boolean(discovered?.models) || Boolean(discovered?.ok), JSON.stringify(discovered))

    sessionId = (await invoke('sessions:create', { cwd: workDir, engine: 'openai', providerId: primaryId, model: 'alpha-model', isolated: false })).id
    check('session created on alpha-model (will fail)', Boolean(sessionId), JSON.stringify(sessionId))

    await invoke('sessions:send', sessionId, { text: 'trigger primary failure and failover' })

    let transcript = null
    for (let i = 0; i < 50; i++) {
      transcript = await invoke('sessions:transcript', sessionId).catch(() => null)
      if (transcript && (Array.isArray(transcript.events) || Array.isArray(transcript.turns))) break
      await new Promise((r) => setTimeout(r, 300))
    }
    const events = transcript && Array.isArray(transcript.events) ? transcript.events
      : (transcript && Array.isArray(transcript.turns)) ? transcript.turns : []
    const turnResult = events.find((e) => e?.event?.kind === 'turn-result') || events.find((e) => e?.kind === 'turn-result')
    const metaModels = events.filter((e) => e?.kind === 'meta').map((e) => e?.meta?.model)

    check('a turn-result was emitted', Boolean(turnResult), JSON.stringify(turnResult?.event || turnResult))

    // 诊断:打印完整 transcript 看 session 实际状态
    console.log('\n--- FULL transcript ---')
    console.log(JSON.stringify(transcript, null, 2).slice(0, 2500))
    if (transcript) {
      const evtList = Array.isArray(transcript) ? transcript
        : Array.isArray(transcript.events) ? transcript.events : []
      console.log('\n--- transcript is array?', Array.isArray(transcript), 'len=', evtList.length)
      console.log('--- first element shape ---', JSON.stringify(evtList[0] ? Object.keys(evtList[0]) : null))
      console.log('--- event kinds in order ---', JSON.stringify(evtList.map((e) => e?.event?.kind || e?.kind)))
      const errEvt = evtList.find((e) => (e?.event?.kind && /error|fail|exception/i.test(e.event.kind)) || (e?.kind && /error|fail|exception/i.test(e.kind)))
      console.log('--- failure-ish event ---', JSON.stringify(errEvt ? (errEvt.event || errEvt) : null))
      const turnEvt = evtList.find((e) => (e?.event?.kind === 'turn-result') || e?.kind === 'turn-result')
      console.log('--- turn-result event ---', JSON.stringify(turnEvt ? (turnEvt.event || turnEvt) : null))
      console.log('--- all meta events ---')
      evtList.filter((e) => (e?.event?.kind === 'meta') || e?.kind === 'meta').forEach((e) => console.log(JSON.stringify(e.event || e)))
    }
    check('primary endpoint received alpha-model request (failure injected)',
      failover.requestLog.some((r) => r.model === 'alpha-model' && r.url?.includes('chat/completions')))
    check('failover switched to beta-model on the primary endpoint',
      failover.requestLog.some((r) => r.model === 'beta-model' && r.url?.includes('chat/completions')),
      JSON.stringify(failover.requestLog.map((r) => ({ u: r.url, m: r.model }))))
    check('beta-model is the model that produced the recovered answer',
      (() => {
        const chatCalls = failover.requestLog.filter((r) => r.url?.includes('chat/completions'))
        const alphaIdx = chatCalls.findIndex((r) => r.model === 'alpha-model')
        const betaCalls = chatCalls.filter((r) => r.model === 'beta-model')
        return betaCalls.length > 0 && (alphaIdx === -1 || chatCalls[chatCalls.length - 1].model === 'beta-model')
      })())

    console.log('\n--- observed chat/completions requests ---')
    console.log(JSON.stringify(failover.requestLog.filter((r) => r.url?.includes('chat/completions')).map((r) => ({ url: r.url, model: r.model })), null, 2))
    console.log('\n--- transcript meta models ---')
    console.log(JSON.stringify(metaModels))
  } finally {
    await new Promise((r) => failover.server.close(r))
  }

  report.status = checks.every((c) => c.status === 'passed') ? 'passed' : 'failed'
  const pass = checks.filter((c) => c.status === 'passed').length
  fs.mkdirSync(outputDir, { recursive: true })
  fs.writeFileSync(outputPath, JSON.stringify({ ok: report.status === 'passed', pass, total: checks.length, generatedAt: new Date().toISOString(), checks }, null, 2))
  console.log(`\nprovider-failover-loopback: ${pass}/${checks.length} 通过`)
  console.log(`failover report: ${outputPath}`)
  app.exit(report.status === 'passed' ? 0 : 1)
}

app.whenReady().then(() => run().catch((err) => { console.error(err); check('provider-failover-loopback crashed', false, err instanceof Error ? err.message : String(err)); app.exit(1) }))

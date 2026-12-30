#!/usr/bin/env node
'use strict'

// Build first. node scripts/provider-first-save-restart-loopback-required.cjs [new output dir]
// Four independent empty profiles. A random credential is accepted only by the
// loopback fixture. Never use an installed app, an existing profile or a real key.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { profileEnvironment, listen, withDesktop } = require('./session-restart-loopback-required.cjs')
const { model, markers, before, provider, seed, attachTask, snapshot, sha256 } =
  require('./chat-revision-failure-loopback-required.cjs')
const { cutOffDesktop, readAttempts, runCase } = require('./chat-revision-interrupted-loopback-required.cjs')

const protocol = 'anthropic'
const cases = ['save-kill', 'save-quit', 'delta-kill', 'saved-delta-kill']
const root = path.resolve(__dirname, '..')

// The save-only cases capture the actual createProvider receipt. There is no
// updateSettings, listProviders, delay or extra IPC between that receipt and exit.
// For every other checkpoint the probe only reads the public provider view.
async function inspectConnection(page, providerId, run, phase, create) {
  const { createdId, observation } = await page.evaluate(async ({ providerId, create }) => {
    const api = window.agentDesk
    let rows = await api.listProviders()
    if (create) {
      if (rows.length || (await api.listSessions()).length) throw Error('Expected an empty test profile')
      rows = [await api.createProvider({ name: 'Edit fixture', engine: 'anthropic', models: [create.model],
        baseUrl: 'http://127.0.0.1:' + create.port + '/v1', token: create.sample })]
    }
    const item = rows[0]
    const key = item?.apiKeys?.[0]
    const storage = value => ['encrypted', 'unavailable', 'none', 'session', 'mixed', 'legacy-b64'].includes(value)
      ? value : 'other'
    const blocked = value => value == null ? null : ['missing', 'migration', 'unreadable', 'disabled', 'cooldown',
      'budget', 'balance', 'attempted', 'manual', 'binding_changed', 'authorization'].includes(value) ? value : 'other'
    return {
      createdId: create ? item?.id : undefined,
      observation: {
        recordCount: rows.length, sameConnection: Boolean(item?.id && (create || item.id === providerId)),
        ready: item?.ready === true, credentialSelectable: item?.credentialSelectable === true,
        credentialStorage: storage(item?.credentialStorage), credentialBlockedCode: blocked(item?.credentialBlockedCode),
        keyCount: item?.apiKeys?.length ?? 0, keyAvailable: key?.available === true,
        keyStorage: storage(key?.credentialStorage), keyBlockedCode: blocked(key?.routingBlockedCode)
      }
    }
  }, { providerId, create })
  run.connection ??= {}
  run.connection[phase] = observation
  if (observation.recordCount !== 1 || !observation.sameConnection || observation.keyCount !== 1 ||
    !observation.ready || !observation.credentialSelectable || observation.credentialStorage !== 'encrypted' ||
    observation.credentialBlockedCode || !observation.keyAvailable || observation.keyStorage !== 'encrypted' ||
    observation.keyBlockedCode) run.gaps.push('credential-' + phase)
  return createdId
}

async function saveOnly(dir, hardExit) {
  const sample = randomUUID()
  const run = { protocol, mode: hardExit ? 'save-kill' : 'save-quit', passed: false, stage: 'setup',
    requests: [], unexpected: 0, exits: [], gaps: [] }
  const server = provider(run, sample)
  let providerId
  try {
    const port = await listen(server)
    const env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-first-save-')), port)
    const desktop = hardExit ? cutOffDesktop : withDesktop
    run.stage = 'first-save'
    await desktop(env, run, async (_browser, page) => {
      providerId = await inspectConnection(page, undefined, run, 'saved', { port, model, sample })
    })
    assert(providerId)
    run.beforeRestart = run.requests.length
    assert.equal(run.beforeRestart, 0)
    run.stage = 'restart'
    await withDesktop(env, run, async (browser, page) => {
      run.stage = 'read-connection'
      await inspectConnection(page, providerId, run, 'restarted')
      run.pending = await page.evaluate(async () => (await window.agentDesk.listModelAttemptReconciliations()).length)
      run.onRestart = run.requests.length
      assert.equal(run.pending, 0)
      assert.equal(run.onRestart, 0)
      assert.equal(run.unexpected, 0)
      assert.deepEqual(run.gaps, [])
      // Never re-enter the credential. The two explicit turns must use the
      // original provider and authenticate with the server's in-memory value.
      run.stage = 'explicit-turns'
      const identity = await seed(page, { port, protocol, providerId, model, cwd: path.join(env.USERPROFILE, 'Documents') }, run)
      const task = await attachTask(browser, page, identity.id)
      await task.waitForFunction(text => document.querySelector('.chat-scroll')?.innerText.includes(text),
        { timeout: 12000, polling: 80 }, markers[3])
      run.dialogue = await snapshot(task, identity)
      assert(run.dialogue.same && run.dialogue.status === 'idle')
      assert.equal(run.dialogue.readback, before)
      assert.equal(run.dialogue.visible, before)
      assert.deepEqual(run.dialogue.turns, ['ok', 'ok'])
    })
    run.stage = 'settlement'
    run.afterRestart = await readAttempts(env.CAOGEN_USER_DATA_DIR)
    assert.deepEqual(run.afterRestart.map(row => row.status), ['succeeded', 'succeeded'])
    assert.deepEqual(run.exits, hardExit ? [0] : [0, 0])
    assert.equal(run.unexpected, 0)
    assert.deepEqual(run.requests.map(row => row.target), ['keep', 'replace'])
    assert.deepEqual(run.requests.map(row => row.seen), ['100000000', '111000000'])
    assert(run.requests.every(row => row.authMatches && row.expected && row.stream &&
      !row.privateInputSent && row.status === 200 && row.previous === 'none'))
    run.stage = 'complete'
    run.passed = true
  } catch (error) {
    run.error = error.code === 'ERR_ASSERTION' ? 'AssertionError' : error.name
  } finally {
    delete run.windows
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    const report = JSON.stringify(run, null, 2) + '\n'
    assert(!report.includes(sample) && (!providerId || !report.includes(providerId)))
    fs.writeFileSync(path.join(dir, 'save.json'), report, { flag: 'wx' })
    console.log(run.passed ? 'PASS' : 'FAIL', run.mode, run.stage, run.gaps.join(','), run.error || '')
  }
  return run
}

async function main() {
  assert(process.argv.length <= 3, 'Expected only a new output directory')
  const dir = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'eg-first-save-results-'))
  fs.mkdirSync(dir, { recursive: true })
  assert.equal(fs.readdirSync(dir).length, 0, 'Refusing to reuse a previous report directory')
  const assets = fs.readdirSync(path.join(root, 'out/renderer/assets')).filter(name => /^index-/.test(name))
  const files = ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html',
    'out/main/desktop.js', 'src/main/launcher.ts', 'electron.vite.config.ts',
    'src/main/security/windows-storage-startup.ts', 'src/main/security/storage-sample.ts',
    ...fs.readdirSync(path.join(root, 'out/main/chunks')).map(name => 'out/main/chunks/' + name),
    ...assets.map(name => 'out/renderer/assets/' + name),
    'src/main/index.ts', 'src/main/app-runtime-paths.ts', 'src/main/providers.ts',
    'src/main/providerCredentialBroker.ts', 'src/main/providerCredentialRuntime.ts',
    'src/main/security/protected-storage-runtime.ts', 'src/main/provider/providerStoreRepository.ts',
    'src/main/providerKeyRouting.ts', 'src/main/durable-file.ts', 'src/main/session-create-lifecycle.ts',
    'src/main/sessionManager.ts', 'src/main/task/model-attempt-recovery-gate.ts',
    'src/main/task/conversation-ledger-store.ts', 'src/main/task/conversation-ledger-archive.ts',
    'src/main/ipc/interactive-mutation-handlers.ts', 'src/main/anthropicEngine.ts',
    'src/renderer/src/store.ts', 'src/renderer/src/components/MessageItem.tsx',
    'scripts/session-restart-loopback-required.cjs', 'scripts/chat-revision-failure-loopback-required.cjs',
    'scripts/chat-revision-interrupted-loopback-required.cjs', 'scripts/provider-first-save-restart-loopback-required.cjs']
  const manifest = { platform: process.platform, node: process.version, electron: require('electron/package.json').version,
    protocol, cases, markers, sha256: Object.fromEntries(files.map(name => [name, sha256(name)])) }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  const results = []
  for (const name of cases) {
    const output = path.join(dir, name)
    fs.mkdirSync(output)
    const started = Date.now()
    const run = name.startsWith('save-') ? await saveOnly(output, name === 'save-kill')
      : await runCase(protocol, output, name === 'delta-kill', inspectConnection)
    results.push({ name, passed: run.passed, stage: run.stage, gaps: run.gaps, posts: run.requests.length,
      unexpected: run.unexpected, cleanExits: run.exits.filter(code => code === 0).length,
      hardExits: Number(Boolean(run.interruption)), elapsedMs: Date.now() - started })
  }
  const passed = results.filter(result => result.passed).length
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ passed, total: cases.length, results }, null, 2) +
    '\n', { flag: 'wx' })
  console.log('First-save restart:', passed + '/' + cases.length)
  if (!process.argv[2]) console.log('Output under temporary directory:', path.basename(dir))
  if (passed !== cases.length) process.exitCode = 1
}

main().catch(error => { console.error(error.name, error.code); process.exitCode = 1 })

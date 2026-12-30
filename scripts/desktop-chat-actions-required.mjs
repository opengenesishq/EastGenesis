// Run after electron-vite build. An alternate isolated out/ directory may be
// supplied via EG_DESKTOP_TEST_OUT. Only the synthetic profile reaches Electron.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { profileEnvironment } = require('./session-restart-loopback-required.cjs')
const scripts = fileURLToPath(new URL('./', import.meta.url))
const out = resolve(process.env.EG_DESKTOP_TEST_OUT || join(scripts, '..', 'out'))
for (const entry of ['main/index.js', 'preload/index.js', 'renderer/index.html']) {
  assert(existsSync(join(out, entry)), 'Build the desktop app before running the chat checks. Missing ' + entry)
}
const evidence = process.argv[2] ? resolve(process.argv[2]) : mkdtempSync(join(tmpdir(), 'eg-chat-checks-'))
mkdirSync(evidence, { recursive: true })
assert.equal(readdirSync(evidence).length, 0, 'Use a new evidence directory')
const scenarios = {
  'composer-attachments': ['CAOGEN_COMPOSER_ATTACHMENTS', 'SCREENSHOTS'],
  'chat-ergonomics': ['CAOGEN_CHAT_ERGONOMICS', 'SCREENSHOT_DIR']
}
assert(!process.argv[3] || Object.hasOwn(scenarios, process.argv[3]))
for (const [name, [prefix, shots]] of Object.entries(scenarios)) {
  if (process.argv[3] && process.argv[3] !== name) continue
  const root = mkdtempSync(join(tmpdir(), 'eg-chat-actions-'))
  const report = join(evidence, name + '.json')
  const screenshots = join(evidence, name)
  const profile = join(root, 'userData')
  mkdirSync(screenshots)
  mkdirSync(profile)
  const env = {
    ...profileEnvironment(root, 0), CAOGEN_USER_DATA_DIR: profile, EG_DESKTOP_TEST_OUT: out,
    [prefix + '_ROOT']: root, [prefix + '_STATE']: report, [prefix + '_' + shots]: screenshots
  }
  const result = spawnSync(require('electron'), [
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-gpu',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion',
    '--force-device-scale-factor=1', '--user-data-dir=' + profile, join(scripts, name + '-runner.cjs')
  ], { env, cwd: env.USERPROFILE, windowsHide: true, encoding: 'utf8', timeout: 120_000, maxBuffer: 4_000_000 })
  const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')
    .replaceAll(root, '<profile>').replaceAll(out, '<out>').replaceAll(scripts, '<scripts>/')
  writeFileSync(join(evidence, name + '.log'), output, { flag: 'wx' })
  if (result.status !== 0 || !existsSync(report)) throw Error(name + ' failed\n' + output.slice(-1400))
  const state = JSON.parse(readFileSync(report, 'utf8'))
  assert(state.ok && state.total > 0 && state.pass === state.total && state.checks.every(item => item.status === 'pass'))
  console.log('PASS', name, state.pass, 'checks')
}

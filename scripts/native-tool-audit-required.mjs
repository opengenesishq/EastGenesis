import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'

// Load the actual native engines inside Electron with a fresh private profile.
const require = createRequire(import.meta.url)
const root = mkdtempSync(join(tmpdir(), 'eg-audit-'))
const data = join(root, 'profile')
const artifact = join(root, 'checks.json')
const output = resolve('test-results/native-tool-audit/latest.json')
const report = {
  schemaVersion: 1, status: 'failed', releaseClaim: false, startedAt: new Date().toISOString(),
  scope: 'Electron main process, synthetic model replies, physical temporary files, actual audit and task stores. No external network, provider, credentials, installation or GUI action.',
  platform: process.platform, node: process.version, sourceHash: {}, checks: []
}
try {
  const bundle = join(root, 'checks.cjs')
  const runner = join(root, 'runner.cjs')
  mkdirSync(data)
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  writeFileSync(artifact, '{"checks":[],"complete":false}')
  const generated = buildSync({ entryPoints: [resolve('scripts/native-tool-audit-required.ts')], outfile: bundle,
    define: { 'import.meta.url': JSON.stringify(pathToFileURL(bundle).href) },
    bundle: true, platform: 'node', format: 'cjs', target: 'node22', packages: 'external', metafile: true })
  report.bundleDigest = createHash('sha256').update(readFileSync(bundle)).digest('hex')
  for (const file of Object.keys(generated.metafile.inputs).filter(name =>
    /native-tool-(audit|denial|runtime)|permission\/audit-log|task\/(?:task-(?:execution|recovery|run)|effect-runtime)|(?:openai|anthropic)Engine\.ts|main\/transcript\.ts/.test(name))) {
    report.sourceHash[file] = createHash('sha256').update(readFileSync(file)).digest('hex')
  }
  writeFileSync(runner, [
    "const { app } = require('electron')",
    "app.setPath('userData', process.argv[3])",
    "app.setPath('sessionData', process.argv[3])",
    "app.whenReady().then(() => require(process.argv[2]).run(process.argv[3], process.argv[4]))",
    "  .then(() => app.exit(0), err => { console.error(err.stack || err); app.exit(1) })"
  ].join('\n'))
  const env = { ...process.env, CAOGEN_USER_DATA_DIR: data,
    APPDATA: data, LOCALAPPDATA: data, HOME: data, USERPROFILE: data, TEMP: root, TMP: root }
  for (const name of Object.keys(env)) {
    if (/^ELECTRON_(?:RUN_AS_NODE|RENDERER_URL)|^(?:OPENAI|ANTHROPIC|AWS|GEMINI|GOOGLE|AZURE|MOONSHOT|KIMI)_|_API_KEY$/i.test(name)) delete env[name]
  }
  const child = spawnSync(require('electron'), [runner, bundle, data, artifact], {
    env, cwd: root, windowsHide: true, stdio: 'inherit', timeout: 120000
  })
  if (child.error) throw child.error
  const result = JSON.parse(readFileSync(artifact, 'utf8'))
  report.checks = result.checks
  report.expected = result.expected
  if (child.status !== 0 || !result.complete || !report.checks.length || result.expected !== report.checks.length) {
    throw new Error('Native audit checks did not complete')
  }
  report.status = 'passed'
  console.log('Native tool audit: ' + report.checks.length + ' checks passed')
} finally {
  report.finishedAt = new Date().toISOString()
  mkdirSync(resolve('test-results/native-tool-audit'), { recursive: true })
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
  rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}

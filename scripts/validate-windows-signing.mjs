#!/usr/bin/env node
/**
 * Verify the exact Windows release pair registered by write-build-log --bind-app.
 * EASTGENESIS_WINDOWS_PUBLISHER is the expected public certificate name, set by
 * the release environment independently of the files under test. A trusted
 * builder publisherName can supply it instead. --installed-exe additionally
 * checks an already installed copy. This script never starts either binary.
 */
import { basename, dirname, join, relative, resolve } from 'node:path'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const pkg = require('../package.json')
const checks = [], binaries = []
const report = { schemaVersion: 2, kind: 'eastgenesis.windows-signing-report', checks, binaries,
  version: pkg.version, arch: 'x64', platform: 'win', channel: 'release', checkedAt: new Date().toISOString() }

function check(name, pass, detail = '') {
  checks.push({ name, status: pass ? 'passed' : 'failed', detail, blocker: true })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

function targetOptions() {
  const options = Object.fromEntries(['artifact', 'app-exe', 'installed-exe', 'dist', 'version', 'arch', 'channel']
    .map(name => [name, { type: 'string' }]))
  const { values, tokens } = parseArgs({ options, tokens: true })
  const seen = new Set()
  for (const token of tokens) if (token.kind === 'option') {
    if (seen.has(token.name) || !token.value?.trim()) throw new Error(`missing or duplicate --${token.name}`)
    seen.add(token.name)
  }
  for (const key of ['version', 'channel', 'arch']) {
    if (values[key] !== undefined && values[key] !== report[key]) throw new Error(`unsupported release ${key}`)
  }
  return values
}

function verifyConfiguration() {
  const releaseWin = require('../electron-builder.release.cjs')?.win
  const preview = require('../electron-builder.windows-preview.cjs')
  check('formal release enables forceCodeSigning', releaseWin?.forceCodeSigning === true)
  check('preview channel keeps packages unsigned',
    preview.win?.forceCodeSigning === false && process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false')
  check('NSIS deleteAppDataOnUninstall is false (user data retained)', pkg.build?.nsis?.deleteAppDataOnUninstall === false)
  const include = readFileSync(join(root, 'resources', 'installer.nsh'), 'utf8')
  check('installer.nsh preserves user data on uninstall',
    /user data is preserved/i.test(include) && /RMDir|atomicRMDir|rollback/i.test(include))
  const expected = releaseWin?.signtoolOptions?.publisherName ?? releaseWin?.publisherName ?? process.env.EASTGENESIS_WINDOWS_PUBLISHER
  const publishers = (Array.isArray(expected) ? expected : [expected]).filter(value => typeof value === 'string' && value.trim())
  check('a trusted publisher is configured', publishers.length > 0,
    publishers.length ? '' : 'Set EASTGENESIS_WINDOWS_PUBLISHER to the expected public certificate name.')
  return publishers
}

async function manifest(dist, installer, app) {
  const logPath = join(dist, 'build-log.json')
  if (!existsSync(logPath)) throw new Error('missing build-log.json')
  const { readBuildLog, compareBuilds, buildDigest, parseLatestYaml } = await import('./lib/update-manifest-common.mjs')
  const log = readBuildLog(logPath)
  if (log.corrupt) throw new Error(log.reason)
  if (compareBuilds(log.records, []).conflicts.length) throw new Error('conflicting historical builds')
  const matching = log.records.filter(row => row.channel === report.channel && row.platform === report.platform &&
    row.version === report.version && row.arch === report.arch && row.artifactType === 'installer')
  if (matching.length !== 1 || matching[0].artifact !== installer || matching[0].app?.artifact !== app) {
    throw new Error('expected a single release installer and app registered together with --bind-app')
  }
  const record = matching[0]
  if (record.sha512 === record.app.sha512) throw new Error('the same binary cannot represent both installer and app')
  const latest = join(dist, 'latest.yml')
  if (!lstatSync(latest).isFile()) throw new Error('missing or linked latest.yml')
  const yaml = parseLatestYaml(readFileSync(latest, 'utf8'))
  const entry = yaml.files?.[0]
  if (yaml.version !== report.version || yaml.path !== installer || yaml.sha512 !== record.sha512 ||
      !Array.isArray(yaml.files) || yaml.files.length !== 1 || entry?.url !== installer ||
      entry.sha512 !== record.sha512 || entry.size !== record.size) {
    throw new Error('latest.yml does not identify the registered installer')
  }
  return { record, buildDigest }
}

// Resolve the installed Windows SDK without a shell or a search of arbitrary
// executable directories. An unavailable SDK results in a blocking tool error.
function signingTool() {
  const base = join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin')
  const versions = existsSync(base) ? readdirSync(base, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^\d+(?:\.\d+){3}$/.test(entry.name))
    .map(entry => entry.name).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })) : []
  for (const version of [...versions, '']) {
    for (const arch of ['x64', 'x86']) {
      const file = join(base, version, arch, 'signtool.exe')
      if (existsSync(file) && lstatSync(file).isFile()) return file
    }
  }
  return join(base, 'x64', 'signtool.exe')
}

// Supply only a literal path via the child environment. Read the PE machine
// field as data. No script interpolation or binary execution is required.
const inspect = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$path = $env:EG_BINARY_TO_VERIFY
$signature = Get-AuthenticodeSignature -LiteralPath $path
$publisher = $null
if ($signature.SignerCertificate) {
  $publisher = $signature.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
}
$reader = [IO.BinaryReader]::new([IO.File]::OpenRead($path))
try {
  if ($reader.ReadUInt16() -ne 0x5a4d) { throw 'Not a PE image' }
  $reader.BaseStream.Position = 0x3c
  $reader.BaseStream.Position = $reader.ReadUInt32()
  if ($reader.ReadUInt32() -ne 0x4550) { throw 'Invalid PE header' }
  $machine = $reader.ReadUInt16()
} finally { $reader.Dispose() }
[pscustomobject]@{
  status = $signature.Status.ToString()
  publisher = $publisher
  timestamped = $null -ne $signature.TimeStamperCertificate
  version = [Diagnostics.FileVersionInfo]::GetVersionInfo($path).ProductVersion
  machine = $machine
} | ConvertTo-Json -Compress
`

function metadata(file) {
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const res = spawnSync(powershell, ['-NoLogo', '-NonInteractive', '-NoProfile', '-Command', inspect], {
    windowsHide: true, encoding: 'utf8', timeout: 60_000, env: { ...process.env, EG_BINARY_TO_VERIFY: file }
  })
  if (res.error || res.status !== 0) throw new Error('Windows signature metadata inspection unavailable')
  try { return JSON.parse(res.stdout) } catch { throw new Error('invalid Windows signature metadata') }
}

function verifyBinary(label, file, binding, tool, publishers, seen) {
  const setup = label === 'installer'
  const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false })
  if (!stat?.isFile() || !lstatSync(dirname(file)).isDirectory()) throw new Error('missing or linked executable')
  const physicalId = `${stat.dev}:${stat.ino}`
  if (seen.has(physicalId)) throw new Error('the same physical file was selected twice')
  seen.add(physicalId)
  const entry = { label, artifact: label === 'installed' ? basename(file) : relative(root, file).replaceAll('\\', '/') }
  binaries.push(entry)
  const expected = setup ? binding?.record : binding?.record.app
  if (binding) {
    Object.assign(entry, binding.buildDigest(file, true))
    if (expected.sha512 !== entry.sha512 || expected.size !== entry.size) throw new Error('content differs from the registered build')
  }

  // /pa selects Authenticode trust policy. /all verifies all signatures.
  // /tw warns on missing timestamps. A warning exit is also a failure.
  const result = spawnSync(tool, ['verify', '/pa', '/all', '/tw', '/v', file], {
    windowsHide: true, encoding: 'utf8', timeout: 60_000
  })
  entry.verifierExit = result.status
  entry.verifierOutput = [result.stdout, result.stderr].filter(Boolean).join('\n').replaceAll(file, basename(file)).trim()
  if (result.error || result.status !== 0) throw new Error('SignTool unavailable, signature invalid, trust failure or timestamp warning')
  if (!binding) throw new Error('no verified manifest for this executable')
  const info = metadata(file)
  if (!info || typeof info !== 'object') throw new Error('missing Windows signature metadata')
  entry.signature = info
  if (info.status !== 'Valid' || info.timestamped !== true) throw new Error('missing valid Authenticode signature or timestamp')
  if (!publishers.includes(info.publisher)) throw new Error('unexpected publisher')
  if (info.version !== report.version && info.version !== report.version + '.0') throw new Error('unexpected executable version')
  // NSIS can use an x86 bootstrap executable for its x64 application payload.
  if (info.machine !== 0x8664 && !(setup && info.machine === 0x014c)) throw new Error('unexpected PE architecture')
  const after = binding.buildDigest(file)
  if (after.sha512 !== expected.sha512 || after.size !== expected.size) throw new Error('file changed during signature verification')
  check(`${label} signature, timestamp, publisher, version, architecture and digest`, true)
}

async function run() {
  const publishers = verifyConfiguration()
  const options = targetOptions()
  const dist = resolve(root, options.dist ?? 'dist')
  if (!lstatSync(dist).isDirectory()) throw new Error('missing or linked distribution directory')
  const installer = `EastGenesis Setup ${pkg.version}.exe`, app = 'win-unpacked/EastGenesis.exe'
  const expectedSetup = join(dist, installer), expectedApp = join(dist, app)
  const chosenSetup = options.artifact ? resolve(root, options.artifact) : expectedSetup
  const chosenApp = options['app-exe'] ? resolve(root, options['app-exe']) : expectedApp
  const targets = []
  const installers = readdirSync(dist).filter(name => /^EastGenesis Setup .+\.exe$/i.test(name))
  const unique = options.artifact !== undefined || installers.length === 1
  if (unique && chosenSetup === expectedSetup) targets.push(['installer', chosenSetup])
  else check('installer target', false, 'missing, ambiguous, or not the current release installer')
  if (chosenApp === expectedApp) targets.push(['app', chosenApp])
  else check('app target', false, 'expected the registered unpacked EastGenesis.exe')
  if (options['installed-exe']) {
    const installed = resolve(root, options['installed-exe'])
    if (basename(installed) !== 'EastGenesis.exe') throw new Error('expected installed EastGenesis.exe')
    targets.push(['installed', installed])
  }
  let binding
  try {
    binding = await manifest(dist, installer, app)
    report.buildId = binding.record.buildId
    check('release build and update manifest agree', true)
  } catch (error) { check('release build and update manifest agree', false, error.message) }
  const tool = signingTool(), seen = new Set()
  for (const [label, file] of targets) {
    try { verifyBinary(label, file, binding, tool, publishers, seen) }
    catch (error) { check(`${label} verification`, false, error.message) }
  }
  const required = options['installed-exe'] ? 3 : 2
  const signed = binaries.filter(entry => entry.signature?.status === 'Valid')
  check('all required files are distinct and have the same publisher',
    signed.length === required && new Set(signed.map(entry => entry.signature.publisher)).size === 1)
  if (binding && checks.every(row => row.status === 'passed')) {
    const final = await manifest(dist, installer, app)
    if (JSON.stringify(final.record) !== JSON.stringify(binding.record)) throw new Error('registered build changed during verification')
    for (const [label, file] of targets) {
      const digest = final.buildDigest(file)
      const expected = label === 'installer' ? final.record : final.record.app
      if (digest.sha512 !== expected.sha512 || digest.size !== expected.size) throw new Error(`${label} changed while checking the remaining files`)
    }
    check('release pair still matches the original registration', true)
  }
  report.installedCopyChecked = Boolean(options['installed-exe'])
}

try { await run() } catch (error) { check('release input or configuration', false, error.message) }
report.status = checks.some(row => row.status === 'failed') ? 'blocked' : 'passed'
try {
  const out = join(root, 'test-results', 'windows-signing')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'latest.json'), JSON.stringify(report, null, 2) + '\n')
} catch {
  report.status = 'blocked'
  console.error('Could not save the signing evidence.')
}
if (report.status === 'blocked') {
  console.error('P0-06 FAILED: Windows release signing or installer configuration blocked.')
  process.exitCode = 1
} else {
  console.log('P0-06 OK: registered Windows release binaries and installer configuration verified.')
}

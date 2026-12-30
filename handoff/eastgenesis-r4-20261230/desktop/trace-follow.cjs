'use strict'
// Diagnostic preload for a self-owned, standalone WinForms follow check.
// The Electron application receives neither this preload nor any extra calls.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { createRequire, syncBuiltinESMExports } = require('node:module')
const entry = path.join(process.cwd(), 'scripts', 'desktop-assist-loopback-required.cjs')
assert.equal(path.resolve(process.argv[1]), entry)
assert.equal(process.argv[2], 'follow')
assert(!process.versions.electron)
const out = path.resolve(process.argv[3])
const file = path.join(out, 'diagnostics.json')
assert(!fs.existsSync(file))
const local = createRequire(entry)
const source = local('tsx/cjs/api').require('../src/main/desktop-assist/windows-worker-source.ts', entry).WINDOWS_WORKER_SOURCE
const sha = text => createHash('sha256').update(text).digest('hex')
const encoded = text => Buffer.from(text, 'utf8').toString('base64') + '\n'

// Only the four existing target exceptions receive a branch label on stderr.
// Preserve every test, code and native return value, including failures.
const branches = [
  '"missing-target"',
  'live==null ? "not-identifiable" : live.stamp!=req.target.stamp ? "stamp-mismatch" : "process-mismatch"',
  '"window-bounds"',
  '"uia-root-process"'
]
let n = 0
const tagged = source.replace(/throw new Exception\("target"\);/g,
  () => 'throw TraceTarget(' + branches[n++] + ');')
  .replace('public static class EastGenesisAssist {', 'public static class EastGenesisAssist {\n' +
    '  static Exception TraceTarget(string branch) {\n' +
    '    try { Console.Error.WriteLine("EG_FOLLOW_TARGET "+branch); } catch {}\n' +
    '    return new Exception("target");\n  }')
assert.equal(n, 4)
assert(tagged.includes('static Exception TraceTarget'))
const expected = encoded(source)
const observed = encoded(tagged)
const report = { format:1, scope:'fixture bridge only', original:sha(source), instrumented:sha(tagged),
  bridges:0, taggedWorkers:0, requests:[], targetBranches:[], issues:[] }
const proc = require('node:child_process')
const spawn = proc.spawn
proc.spawn = function(command, args, ...rest) {
  const child = spawn.call(this, command, args, ...rest)
  if (!/powershell.exe$/i.test(command) || !args?.includes('-Command') ||
      !args.some(a => typeof a === 'string' && a.includes('[EastGenesisAssist]::Run()'))) return child
  const bridge = ++report.bridges
  const write = child.stdin.write
  let response = '', errors = '', original, start, row
  child.stdin.write = function(chunk, ...opts) {
    if (chunk === expected) {
      report.taggedWorkers++
      return write.call(this, observed, ...opts)
    }
    try {
      const input = JSON.parse(chunk)
      const operation = ['list','read','toggle','set'].includes(input.op) ? input.op : 'other'
      start = performance.now()
      row = { bridge, operation }
      if (operation !== 'list') {
        const target = input.target
        original ??= target
        row.fixture = target?.app === 'powershell' && /^East test [a-f0-9-]+$/i.test(target.title)
        row.sameIdentity = Boolean(target && original && ['hwnd','pid','stamp'].every(k => target[k] === original[k]))
      }
      report.requests.push(row)
    } catch { report.issues.push('unreadable command') }
    return write.call(this, chunk, ...opts)
  }
  child.stderr.on('data', chunk => {
    errors += chunk.toString('utf8')
    const lines = errors.split(/\r?\n/)
    errors = lines.pop()
    for (const line of lines) {
      const marker = /^EG_FOLLOW_TARGET (missing-target|not-identifiable|stamp-mismatch|process-mismatch|window-bounds|uia-root-process)$/.exec(line)
      if (marker) report.targetBranches.push({ bridge, branch:marker[1] })
    }
  })
  child.stdout.on('data', chunk => {
    response += chunk.toString('utf8')
    if (!response.includes('\n')) return
    try {
      const output = JSON.parse(response)
      row.ms = Math.round(performance.now() - start)
      row.ok = output.ok === true
      if (!row.ok) {
        row.error = ['target','changed','unsupported','unavailable','unconfirmed','browser-pending'].includes(output.error)
          ? output.error : 'other'
      } else if (row.operation === 'read' && row.fixture) {
        row.fixtureControls = output.result.controls.length
        row.toggleWasOff = output.result.controls.some(c => c.label === 'Offline copy' && c.state === 'Off')
      } else if (['toggle','set'].includes(row.operation) && row.fixture) {
        row.verified = ['toggle','value'].includes(output.result.verified) ? output.result.verified : 'other'
      }
    } catch { report.issues.push('unreadable response') }
    response = ''
  })
  return child
}
syncBuiltinESMExports()
process.on('exit', () => {
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n', { flag:'wx' })
})

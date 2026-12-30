'use strict'
// This driver lives outside the freeze. All test imports resolve relative to
// the selected source tree. Desktop fixtures run serially in one Windows session.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const words = text => text.split(' ')
const relay = words('assist guide reject other type blockguide batch repeat before during review cancel')
const all = {
  desktop: words('consent approve reject stop midstop revoke scope guide uncertain deny-tool deny-read deny-live provider-live provider-before escape invalid stale guide-write media follow moved layout guide-practice guide-cancel guide-closed guide-revoke guide-timeout responses anthropic'),
  step: words('chat responses anthropic').flatMap(protocol => relay
    .filter(key => protocol === 'chat' || !['before','cancel','review'].includes(key)).map(key => protocol + '-' + key)),
  lesson: words('voice voice-stop voice-speak voice-denied voice-late voice-revoke voice-rename voice-hud voice-hidden voice-native-hide voice-lost voice-error voice-rate voice-expiry voice-language voice-complete practice hud cancel close revoke rename stale denied compact expiry planner planner-en')
}
const core = {
  desktop: words('stop midstop guide-revoke revoke approve uncertain guide-practice media'),
  step: words('chat-assist chat-guide chat-during chat-reject responses-assist anthropic-assist'),
  lesson: words('practice hud planner planner-en voice voice-denied voice-stop')
}
const suites = { desktop:'desktop-assist-suite', step:'desktop-practice-relay-loopback', lesson:'desktop-checklist-loopback' }
const units = {
  pure: words('desktop-takeover desktop-practice-handoff desktop-checklist desktop-practice-plan desktop-practice-frames desktop-assist-evidence'),
  audio: words('desktop-assist-speech desktop-practice-audio'),
  native: words('desktop-assist-native desktop-assist-preview'),
  office: words('csv-summary office-layout office-csv-pair office-revision-lifecycle.ts office-delivery-requirements.ts office-requirements-audit.ts preparation-office.ts office-local-revision.ts file-turn-receipt file-continuation'),
  ledger: ['office-delivery.mjs']
}
const groups = {}
for (const [key, cases] of Object.entries(core)) {
  assert(cases.every(c => all[key].includes(c)))
  groups[key] = cases
  groups[key + '-extra'] = all[key].filter(item => !cases.includes(item))
}
if (process.argv[2] === '--list') {
  console.log(JSON.stringify({ units, groups }, null, 2))
  process.exit(0)
}
const [rootArg, outArg, ...selected] = process.argv.slice(2)
assert(rootArg && outArg && selected.length, 'node run.cjs <frozen-root> <new-directory> <group> [more groups]')
const root = fs.realpathSync(rootArg)
const out = path.resolve(outArg)
assert(!fs.existsSync(out), 'Use a new output directory')
const tasks = []
for (const id of selected) {
  if (Object.hasOwn(units, id)) {
    for (const code of units[id]) {
      const name = code.split('.')[0], ext = path.extname(code) || '.cjs'
      const base = 'scripts/' + name + '-required' + ext
      const args = name === 'office-local-revision' ? ['node_modules/tsx/dist/cli.mjs','--tsconfig','tsconfig.web.json',base]
        : ext === '.mjs' ? [base] : ['--import','tsx',base]
      if (name === 'office-csv-pair') args.push(path.join(out, name))
      tasks.push({ name, base, args })
    }
  } else {
    const [key, only] = id.split('=')
    const kind = key.replace(/-extra$/, '')
    assert(Object.hasOwn(groups, key) && id.split('=').length <= 2)
    const cases = only === undefined ? groups[key] : only.split(',')
    assert(cases.length && new Set(cases).size === cases.length && cases.every(c => all[kind].includes(c)))
    const base = 'scripts/' + suites[kind] + '-required.cjs'
    tasks.push({ name:key, kind, cases, base, args:[base, path.join(out,key), ...cases] })
  }
}
assert.equal(new Set(tasks.map(t => t.name)).size, tasks.length, 'Duplicate group')
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const inputs = new Set(['package.json', ...tasks.map(t => t.base)])
if (tasks.some(t => t.kind)) {
  for (const file of ['out/main/index.js','out/preload/index.js','out/renderer/index.html',
    'scripts/session-restart-loopback-required.cjs','scripts/desktop-assist-loopback-required.cjs','scripts/desktop-practice-media.cjs']) inputs.add(file)
}
const identity = () => Object.fromEntries([...inputs].map(file => [file, hash(path.join(root,file))]))
const report = { status:'running', started:new Date().toISOString(), selected, node:process.version,
  build:JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version,
  entryDigests:identity(), driverDigest:hash(__filename), results:[] }
fs.mkdirSync(path.dirname(out),{recursive:true})
fs.mkdirSync(out)
const read = (...files) => JSON.parse(fs.readFileSync(path.join(out,...files),'utf8'))
const save = () => fs.writeFileSync(path.join(out,'report.json'), JSON.stringify(report,null,2) + '\n')
save()
for (const task of tasks) {
  const start = Date.now()
  const { name, kind, cases, args } = task
  const row = { name, args, started:new Date().toISOString(), passed:false }
  const run = spawnSync(process.execPath, args, { cwd:root, windowsHide:true, encoding:'utf8', maxBuffer:16*1024*1024 })
  row.exitCode = run.status
  row.ms = Date.now() - start
  fs.writeFileSync(path.join(out,name + '.out.txt'),run.stdout || '')
  fs.writeFileSync(path.join(out,name + '.err.txt'),run.stderr || '')
  try {
    if (run.error) throw run.error
    if (kind) {
      const summary = read(name,'summary.json')
      row.expected = cases.length
      row.completed = summary.length
      row.passedCases = summary.filter(item => item.stage === 'passed' && item.passed !== false).length
      assert.deepEqual(summary.map(item => item.key ?? item.mode), cases)
      for (const key of cases) {
        const data = read(name,key,'result.json')
        assert.equal(data.stage,'passed',key + ' failed at ' + data.stage)
        if (kind === 'lesson') assert.equal(data.requests,0)
        else assert.equal(data.unexpected,0)
        if (kind === 'desktop' && ['stop','midstop'].includes(key)) {
          assert(data.indicator?.returnedToApproval && data.indicator.unchangedRequest)
        }
        if (kind === 'desktop' && ['approve','uncertain','midstop'].includes(key)) assert(data.historyVerified)
      }
      assert.equal(row.passedCases, row.expected)
    } else if (name === 'office-csv-pair') {
      const saved = read(name,'summary.json')
      assert(saved.restored.restored && saved.restored.effects === 3 && saved.humanDecision === 'pending')
      assert.equal(saved.files.length,4)
      for (const item of saved.files) assert.equal(hash(path.join(out,name,item.file)),item.sha256)
      row.passedCases = saved.checks.length
    } else if (name === 'office-delivery') {
      const saved = JSON.parse(run.stdout)
      const file = path.join(saved.reportDir,'report.json')
      const source = JSON.parse(fs.readFileSync(file,'utf8'))
      assert.equal(source.runId,saved.runId)
      fs.copyFileSync(file, path.join(out,'office-ledger.json'))
      assert.equal(source.status,'passed')
      row.passedCases = source.checks.length
    } else if (name === 'desktop-assist-speech') {
      const info = JSON.parse(run.stdout)
      assert(info.commands.length && !info.failures.length && info.cancelled && info.rejectedSilence)
      row.commands = info.commands.length
    } else if (name === 'desktop-practice-audio') {
      const info = JSON.parse(run.stdout)
      assert(info.synthetic && info.noDevices && info.passed && info.commands.length === 5)
      row.commands = info.commands.length
    } else if (name === 'desktop-takeover') {
      const info = JSON.parse(run.stdout)
      assert(info.passed === info.total && info.total > 0 && info.rows.every(x => x.passed))
      row.passedCases = info.passed
    }
    assert.equal(run.status,0)
    row.passed = true
  } catch (error) { row.error = String(error.message).slice(0,300) }
  report.results.push(row)
  console.log(JSON.stringify({ name, exitCode:row.exitCode, passed:row.passed, ms:row.ms, cases:row.passedCases, error:row.error }))
  save()
}
report.finished = new Date().toISOString()
report.entriesUnchanged = JSON.stringify(identity()) === JSON.stringify(report.entryDigests)
report.status = report.results.every(r => r.passed) && report.entriesUnchanged ? 'passed' : 'failed'
save()
if (report.status !== 'passed') process.exitCode = 1

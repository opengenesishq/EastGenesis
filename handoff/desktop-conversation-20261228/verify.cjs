'use strict'
// Read only. Run in the project root, or use --archive-only for the evidence bundle.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const get = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/^\uFEFF/, ''))
const hash = b => crypto.createHash('sha256').update(b).digest('hex')
const aggregate = m => hash(Object.keys(m).sort().map(k => k + '\t' + m[k] + '\n').join(''))

function scan(root, names) {
  const data = Object.create(null)
  function walk(f) {
    const name = path.join(root, f)
    const st = fs.lstatSync(name)
    assert(!st.isSymbolicLink(), f)
    if (st.isDirectory()) {
      for (const x of fs.readdirSync(name)) walk(f + '/' + x)
    } else {
      assert(st.isFile(), f)
      data[f] = hash(fs.readFileSync(name))
    }
  }
  for (const f of names) walk(f)
  return data
}

const manifest = get('manifest-sha256.json')
const bundle = scan(__dirname, fs.readdirSync(__dirname).filter(f => f !== 'manifest-sha256.json'))
assert.deepEqual(Object.keys(bundle).sort(), Object.keys(manifest).sort(), 'Archive contents changed')
for (const [file, digest] of Object.entries(manifest)) assert.equal(bundle[file], digest, file)
console.log('Verified SHA-256 for', Object.keys(bundle).length, 'files')

const info = get('checksums.json')
const changes = get('changes.json')
const production = get('controls/production-files.json')
assert.equal(changes.length, 27)
assert.equal(new Set(changes.map(c => c.path)).size, 27)
assert.equal(changes.filter(c => c.before === null).length, 3)
assert.equal(info.after, info.workspace)
assert.equal(info.after, info.prod)
assert.equal(info.workspaceOutBefore, info.workspaceOutAfter)
assert.equal(Object.keys(production).length, info.buildCount)
assert.equal(aggregate(production), info.build)

if (!process.argv.includes('--archive-only')) {
  const files = scan(process.cwd(), info.names)
  assert.equal(Object.keys(files).length, info.afterFiles)
  assert.equal(aggregate(files), info.after, 'Project inputs differ from the reviewed snapshot')
  for (const c of changes) {
    assert.equal(files[c.path], c.after, c.path)
    if (c.before === null) delete files[c.path]
    else files[c.path] = c.before
  }
  assert.equal(Object.keys(files).length, info.beforeFiles)
  assert.equal(aggregate(files), info.before)
  console.log('Verified workspace inputs and reconstructed baseline digest', info.afterFiles, info.beforeFiles)
}

const runs = get('integration/verification.json')
assert.equal(runs.after.checks, 784)
for (const key of ['failed','errors','drift','unexpected','network','writes']) assert.equal(runs.after[key], 0, key)
assert.equal(runs.after.styles.length, 4)
for (const css of runs.after.styles) assert.equal(production['out/renderer/assets/' + css.exactOutput], css.sha256)
for (const flag of ['before', 'after']) {
  const dir = 'integration/' + flag
  const { screens } = get(dir + '/measurements.json')
  assert.equal(screens.length, runs[flag].screens)
  for (const s of screens) assert.equal(bundle[dir + '/screens/' + s.name + '.png'], s.sha256, s.name)
}
const electron = get('electron/comparison.json').after
assert.equal(electron.assertions, 648)
assert.equal(electron.results.length, 7)
assert.equal(electron.results.reduce((n, r) => n + r.checks, 0), 648)
assert.equal(get('electron/after/electron-flow.json').checkCount, 648)
const start = get('smoke/latest.json')
assert.equal(start.status, 'passed')
assert.equal(start.providerCalls, false)
assert.equal(start.checks.length, 10)
assert(start.checks.every(c => c.status === 'passed'))
const stress = get('stress/comparison.json').counts.after
for (const [key, n] of Object.entries({ standard: 226, short: 92, overall: 318 })) {
  assert.equal(stress[key].checks, n)
  assert.equal(stress[key].passed, n)
}
assert.deepEqual(stress.overall.blockedReasonVisible, [12, 12])
assert.deepEqual(stress.overall.pendingDecisionsVisible, [12, 12])
assert.deepEqual(stress.overall.followUpFittedWithFiles, [3, 9])
assert.deepEqual(stress.overall.followUpFittedOnFocus, [15, 15])
const long = get('long/comparison.json').versions
for (const [key, n] of Object.entries({ current: 234, extended: 120 })) {
  assert.equal(long[key].summary.checks, n)
  assert.equal(long[key].summary.failed, 0)
}
const input = get('input/manifest.json').summary
for (const key of ['current', 'css', 'menus']) {
  assert.equal(input[key].failed, 0)
  assert.equal(input[key].measurements, key === 'menus' ? 612 : 3519)
}
assert.equal(input.menus.escClosed, 18)
assert.equal(input.menus.returnedToModel, 18)
assert.equal(input.menus.modelMaxShift, 0)

const { scenes } = get('controls/icons-after.json')
assert.equal(scenes.length, 20)
const controls = scenes.flatMap(s => s.controls)
assert.equal(controls.length, 104)
for (const c of controls) {
  assert.equal(c.offsetY, 0, c.name)
  assert([28, 32].includes(c.height), c.name)
  assert.equal(c.border, '0px', c.name)
}
const tools = controls.filter(c => c.svg?.includes('header-icon-glyph'))
assert.equal(tools.length, 64)
for (const c of tools) assert.deepEqual([c.iconWidth, c.iconHeight, c.stroke], [16, 16, '1.8px'], c.name)
const buttons = get('controls/buttons.json')
assert.equal(buttons.cases.length, 8)
assert.deepEqual(buttons.errors, [])
const gallery = get('controls/gallery.json').cases
assert.equal(gallery.length, 28)
for (const width of [360, 1440]) {
  const cases = gallery.filter(c => c.width === width && c.images > 0)
  assert.equal(new Set(cases.map(c => c.scene)).size, 14)
}
console.log('OK: build records, screenshots, desktop checks, 104 controls and 14 comparisons')

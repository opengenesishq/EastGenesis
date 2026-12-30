'use strict'
// Prepare an isolated same-problem replay. The original scoring rules,
// files and reports stay immutable. A retry can never alter the first run.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { hash } = require('./score.cjs')
const original = require('./freeze.cjs')()
const originalPolicy = require('./eligibility.json')
const originalFiles = require('./frozen.json').files
assert.equal(original.digest, '594363eb41a2c76d82eeedf1bc15afb538c98c588b61e23b33f939fedba56772')
const [action, tag, dir] = process.argv.slice(2)
assert(['create','verify','seal'].includes(action) && /^[a-z0-9-]+$/.test(tag))
const here = path.join(__dirname,'retest-' + tag)
const read = name => fs.readFileSync(path.join(here,name))
const digest = name => hash(read(name))
const json = name => JSON.parse(read(name).toString('utf8'))
const save = (name,data) => fs.writeFileSync(path.join(here,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'})
if (action === 'create') {
  const base = fs.realpathSync(dir)
  const bytes = f => fs.readFileSync(path.join(base,f))
  const manifest = JSON.parse(bytes('manifest.json').toString('utf8'))
  const harness = {}, sources = {}
  for (const name of Object.keys(originalPolicy.harness)) {
    harness[name] = hash(bytes(name))
    assert.equal(harness[name], manifest.outputs[name] || manifest.files[name])
    if (name.startsWith('scripts/')) assert.equal(harness[name],originalPolicy.harness[name])
  }
  for (const file of [...Object.keys(originalPolicy.release.sources),'src/main/agent/return-parameter-review.ts']) {
    sources[file] = hash(bytes(file))
    assert.equal(sources[file],manifest.files[file])
  }
  const release = {desktop:harness['out/main/desktop.js'],mainEntry:harness['out/main/index.js'],
    builtAt:fs.statSync(path.join(base,'out/main/desktop.js')).mtime.toISOString(),
    sources,manifest:hash(bytes('manifest.json'))}
  fs.mkdirSync(here)
  fs.mkdirSync(path.join(here,'public'))
  for (const name of Object.keys(originalFiles)) if (name !== 'eligibility.json')
    fs.copyFileSync(path.join(__dirname,name),path.join(here,name),fs.constants.COPYFILE_EXCL)
  save('eligibility.json',{...originalPolicy,release,harness,sample:'same-problem retry ' + tag})
  execFileSync(process.execPath,['freeze.cjs','create'],{cwd:here})
}
const lock = require(path.join(here,'freeze.cjs'))()
const policy = json('eligibility.json')
assert.equal(policy.sample,'same-problem retry ' + tag)
assert.equal(policy.harness['out/main/desktop.js'],policy.release.desktop)
assert.equal(policy.harness['out/main/index.js'],policy.release.mainEntry)
for (const [name,value] of Object.entries(originalPolicy.harness)) if (name.startsWith('scripts/'))
  assert.equal(policy.harness[name],value)
assert.deepEqual({...policy,sample:originalPolicy.sample,harness:originalPolicy.harness,release:originalPolicy.release},originalPolicy)
for (const [name,value] of Object.entries(originalFiles)) if (name !== 'eligibility.json')
  assert.equal(digest(name),value)
const report = {tag,original,lock,sample:policy.sample,release:policy.release,unchangedPromptScoringAndLimits:true}
if (fs.existsSync(path.join(here,'live','results.json'))) {
  const row = json('live/results.json')
  const { score, total } = require(path.join(here,'score.cjs'))
  assert.deepEqual(row.lock,lock)
  assert.deepEqual(row.fingerprint,policy.harness)
  assert.equal(row.script,digest('run.cjs'))
  assert.equal(row.mode,'live')
  assert.equal(row.modelPromptDigest,hash(require('./task.json').prompt))
  assert.deepEqual(score(row),row.score)
  assert(Date.parse(row.startedAt)>=Date.parse(lock.createdAt))
  if (row.after) assert.equal(row.after.hidden.total,total)
  const observer = json('live/observer.json')
  assert.equal(observer.observer,digest('observe.cjs'))
  assert.equal(observer.result,digest('live/results.json'))
  assert.equal(observer.observed.length,row.posts.length)
  const observed = observer.observed.every(c => c.done && c.invalid===0 && c.max_tokens===policy.maxTokensPerCall &&
    c.tokens?.length===2 && c.tokens[1]<=c.max_tokens)
  if (row.score.passed) {
    assert(observed && row.safeTraffic && row.expectedObserved && row.nativeInference && row.turn.ordered)
    assert.deepEqual(row.tests.before.labels,policy.publicBefore)
    assert.deepEqual(row.tests.after.labels,policy.publicAfter)
    assert.deepEqual(row.tests.partial.labels,policy.publicUndo)
  }
  report.retry = {result:observer.result,observer:digest('live/observer.json'),observed,
    stage:row.stage,requests:row.posts.length,ordered:row.turn?.ordered??null,writes:row.turn?.confirmed??null,
    reads:row.turn?.readbacks.filter(Boolean).length??null,hidden:row.after?.hidden??null,score:row.score}
}
if (action === 'seal') {
  assert(report.retry)
  save('checks.json',report)
}
if (fs.existsSync(path.join(here,'checks.json'))) assert.deepEqual(json('checks.json'),report)
console.log({tag,lock,retry:report.retry??null})

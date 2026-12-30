'use strict'
// Load only the three scheduler inputs from each frozen copy, in memory.
// The transformer and Node process are shared. The two module graphs are not.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const {createRequire} = require('node:module')
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const read = file => fs.readFileSync(file)
const sha = file => hash(read(file))
const tmp = fs.realpathSync(os.tmpdir())
const roots = {
  r3: [path.join(tmp,'eg-goal-1229-1016-release-package'), 'inputs.json',
    '576847fc44a0bf21afb1ef37d7fe2bf931920ea55420e6aeada3715b6196416d'],
  r402: [path.join(tmp,'eg4-r402-build'), 'manifest.json',
    'c9b732bbb7e6e6e7c8c931bb6dcdc29f83722b10f0833b74f9f566208250fe7b']
}
const entries = ['src/shared/agent-capacity-policy.ts','src/main/agent/dag-scheduler.ts',
  'src/main/agent/agent-capacity-coordinator.ts']
const fromBuild = createRequire(path.join(roots.r402[0], 'package.json'))
const compiler = fromBuild('esbuild')
function identity(key) {
  const [dir, manifest, expected] = roots[key]
  const bytes = read(path.join(dir,manifest)), snapshot = JSON.parse(bytes)
  assert.equal(snapshot.inputGroupDigest, expected)
  assert.equal(hash(JSON.stringify(snapshot.files)),expected)
  const files = Object.fromEntries(entries.map(name => {
    const actual = sha(path.join(dir,name))
    assert.equal(actual,snapshot.files[name],name)
    return [name,actual]
  }))
  return {manifest:hash(bytes),inputs:expected,outputs:snapshot.outputGroupDigest,files}
}
function load(key) {
  const stamp = identity(key)
  const dir = roots[key][0]
  const transform = (name, policy) => {
    const input = read(path.join(dir,name))
    assert.equal(hash(input),stamp.files[name])
    const {code} = compiler.transformSync(input.toString('utf8'),{loader:'ts',format:'cjs',target:'node24'})
    const mod = {exports:{}}
    const local = id => {
      assert.equal(id, '../../shared/agent-capacity-policy')
      assert.ok(policy)
      return policy
    }
    new Function('module','exports','require',code)(mod,mod.exports,local)
    return mod.exports
  }
  const policy = transform(entries[0])
  assert.deepEqual([policy.MAX_ACTIVE_PRIMARY_AGENTS,policy.MAX_ACTIVE_CHILD_AGENTS,
    policy.MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY,policy.MAX_TASKS_PER_DAG],[3,6,2,33])
  return {stamp, ...transform(entries[1],policy), ...transform(entries[2],policy)}
}
function output(name) {
  assert.match(name,/^[a-z0-9][a-z0-9-]{0,29}$/)
  const file = path.join(__dirname, name+'.json')
  assert(!fs.existsSync(file), 'Choose a fresh evidence name.')
  return data => fs.writeFileSync(file, JSON.stringify(data,null,2)+'\n', {flag:'wx'})
}
function inputs(...scripts) {
  return {node:process.version, platform:process.platform, compiler:compiler.version,
    compilerSha256:sha(fromBuild.resolve('esbuild')), r3:identity('r3'), r402:identity('r402'),
    scripts:Object.fromEntries(['loader.cjs',...scripts].map(name=>[name,sha(path.join(__dirname,name))]))}
}
module.exports = {load, identity, output, inputs}

'use strict'
// Exercise guarded synchronous publication in isolation, including Windows
// rename failures. All file operations stay under a unique test directory.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { dirname, join, resolve } = require('node:path')
const { Module, createRequire } = require('node:module')
const { transformSync } = require('esbuild')
const repo = resolve(__dirname, '..'), temp = join(repo, 'tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const root = fs.mkdtempSync(join(temp, 'knowledge-publish-'))
const file = join(repo, 'src/main/durable-file.ts')
const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs',
  target: 'node24', define: { 'process.platform': '"win32"' } }).code
const blocked = () => Object.assign(Error('injected rename failure'), { code: 'EPERM', syscall: 'rename' })
const checks = []
function check(name, operation) {
  const directory = fs.mkdtempSync(join(root, 'case-'))
  const target = join(directory, 'knowledge.json')
  const state = { renames: 0, links: 0, guards: 0 }
  const hooks = {
    ...fs,
    renameSync(from, to) {
      assert.equal(dirname(from), directory)
      assert.equal(to, target)
      state.renames++
      state.rename?.()
      return fs.renameSync(from, to)
    },
    linkSync(from, to) {
      assert.equal(dirname(from), directory)
      assert.equal(to, target)
      state.links++
      state.link?.()
      return fs.linkSync(from, to)
    },
    unlinkSync(path) { state.unlink?.(); return fs.unlinkSync(path) }
  }
  const mod = new Module(file), local = createRequire(file)
  mod.require = id => id === 'node:fs' ? hooks : local(id)
  mod._compile(code, file)
  function publish(replace = true) {
    if (replace) fs.writeFileSync(target, 'old', { flag: 'wx' })
    mod.exports.writeDurableFileSync(target, 'new', {
      replace,
      beforePublish() { state.guards++; return state.guard?.() }
    })
  }
  const staged = () => fs.readdirSync(directory).filter(name => name.endsWith('.tmp'))
  operation({ target, publish, state, staged, directory })
  checks.push(name)
}
check('rechecks both attempts without preparing another file', ({ target, publish, state, staged }) => {
  const snapshots = []
  state.guard = () => { snapshots.push(staged()) }
  state.rename = () => { if (state.renames === 1) throw blocked() }
  publish()
  assert.equal(state.guards, 2)
  assert.equal(state.renames, 2)
  assert.equal(snapshots[0].length, 1)
  assert.deepEqual(snapshots[0], snapshots[1])
  assert.equal(fs.readFileSync(target, 'utf8'), 'new')
  assert.deepEqual(staged(), [])
})
for (const attempt of [1, 2]) check('guard errors are never retryable rename failures, attempt ' + attempt,
  ({ target, publish, state, staged }) => {
    const denied = blocked()
    state.guard = () => { if (state.guards === attempt) throw denied }
    state.rename = () => { throw blocked() }
    assert.throws(publish, error => error === denied)
    assert.equal(state.guards, attempt)
    assert.equal(state.renames, attempt - 1)
    assert.equal(fs.readFileSync(target, 'utf8'), 'old')
    assert.deepEqual(staged(), [])
  })
for (const mode of ['link', 'rename', 'retry']) check('replacement of the staged source blocks ' + mode,
  ({ target, publish, state, staged, directory }) => {
    state.rename = () => { if (mode === 'retry') throw blocked() }
    let swapped
    state.guard = () => {
      if (mode === 'retry' && state.guards === 1) return
      swapped = join(directory, staged()[0])
      fs.renameSync(swapped, join(directory, 'displaced'))
      fs.writeFileSync(swapped, 'foreign', { flag: 'wx' })
    }
    assert.throws(() => publish(mode !== 'link'), /无法确认临时文件/)
    assert.equal(state.renames, mode === 'retry' ? 1 : 0)
    assert.equal(state.links, 0)
    if (mode === 'link') assert.equal(fs.existsSync(target), false)
    else assert.equal(fs.readFileSync(target, 'utf8'), 'old')
    assert.equal(fs.readFileSync(swapped, 'utf8'), 'foreign')
  })
check('a competing target during the callback is preserved', ({ target, publish, state, staged }) => {
  state.guard = () => { fs.writeFileSync(target, 'unrelated') }
  assert.throws(publish, /已变化/)
  assert.equal(state.renames, 0)
  assert.equal(fs.readFileSync(target, 'utf8'), 'unrelated')
  assert.deepEqual(staged(), [])
})
check('a competing creator wins without any replacing fallback', ({ target, publish, state, staged }) => {
  state.link = () => { fs.writeFileSync(target, 'winner', { flag: 'wx' }) }
  assert.throws(() => publish(false), { code: 'EEXIST' })
  assert.equal(state.guards, 1)
  assert.equal(state.links, 1)
  assert.equal(state.renames, 0)
  assert.equal(fs.readFileSync(target, 'utf8'), 'winner')
  assert.deepEqual(staged(), [])
})
check('post-link cleanup failure preserves final bytes and reports the first error', ({ target, publish, state, staged }) => {
  const error = Error('simulated cleanup failure')
  state.unlink = () => { throw error }
  assert.throws(() => publish(false), value => value === error)
  assert.equal(fs.readFileSync(target, 'utf8'), 'new')
  assert.deepEqual(staged(), [])
})
check('a non-synchronous guard cannot permit publication', ({ publish, state, staged }) => {
  state.guard = async () => {}
  assert.throws(() => publish(false), /同步/)
  assert.equal(state.links, 0)
  assert.deepEqual(staged(), [])
})
console.log(JSON.stringify({ passed: checks.length, root, checks }, null, 2))

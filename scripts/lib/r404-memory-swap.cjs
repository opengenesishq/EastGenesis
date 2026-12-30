'use strict'

// This simulates an outside writer replacing a test-owned marker. It never
// retries the operation being evaluated, nor touches real project files.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { basename, dirname, join, resolve } = require('node:path')

function identity(file, text) {
  const info = fs.lstatSync(file, { bigint: true })
  assert.ok(info.isFile() && info.nlink === 1n && info.ino !== 0n)
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  return [info.dev, info.ino, info.birthtimeNs, info.mtimeNs, info.ctimeNs, info.size].join('/')
}

module.exports = async function replaceFixtureMarker(root, file, text, rename = fs.promises.rename) {
  assert.equal(dirname(root), fs.realpathSync(resolve(__dirname, '../../tmp/r404')))
  assert.match(basename(root), /^context-memory-(?:authority|rollback)-[A-Za-z0-9_-]+$/)
  assert.equal(dirname(file), join(root, 'private', 'memory-preference-pending'))
  assert.match(basename(file), /^[0-9a-f]{64}\.json$/)
  const copy = file + '.replacement'
  const previous = identity(file, text)
  fs.writeFileSync(copy, text, { flag: 'wx' })
  const source = identity(copy, text)
  for (const delay of [0, 10, 40, 150, 500, 1200]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    assert.equal(identity(file, text), previous)
    assert.equal(identity(copy, text), source)
    try {
      await rename(copy, file)
      const published = identity(file, text)
      assert.notEqual(published, previous)
      assert.deepEqual(published.split('/').slice(0, 2), source.split('/').slice(0, 2))
      return
    } catch (error) {
      if (process.platform !== 'win32' || error.syscall !== 'rename' || !['EPERM', 'EBUSY'].includes(error.code)) throw error
      fs.appendFileSync(join(root, 'fixture-rename-errors.jsonl'), JSON.stringify({ delay, code: error.code, file: basename(file) }) + '\n')
      if (delay === 1200) throw error
    }
  }
}

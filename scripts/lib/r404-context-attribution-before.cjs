'use strict'
// Only requested in a historical checkout comparison. The ordinary offline
// gates work in an exported tree with no .git directory.
const { execFileSync } = require('node:child_process')
const { Module } = require('node:module')
const { resolve, relative, sep } = require('node:path')
const assert = require('node:assert/strict')
module.exports = function compare({ engine = false, reviewOnly = false } = {}) {
  if (!process.argv.includes(reviewOnly ? '--before-review' : '--before')) return () => {}
  const repo = resolve(__dirname, '../..')
  const paths = reviewOnly ? ['src/main/agent/context-source-review.ts'] :
    ['src/main/agent/context-source-quotes.ts', 'src/main/agent/context-revisions.ts',
    'src/main/agent/context-field-format.ts']
  if (engine) paths.push('src/main/openaiEngine.ts')
  const { transformSync } = require('esbuild')
  const loaded = new Set()
  const load = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const path = relative(repo, file).split(sep).join('/')
    if (!paths.includes(path)) return load(mod, file)
    const source = execFileSync('git', ['show', '4ab4637:' + path], { cwd: repo, encoding: 'utf8', windowsHide: true })
    loaded.add(path)
    mod._compile(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
  return () => assert.deepEqual([...loaded].sort(), paths.sort())
}

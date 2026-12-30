'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { Module } = require('node:module')
const repo = path.resolve(__dirname, '..')
const temp = path.join(repo, 'tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const dir = fs.mkdtempSync(path.join(temp, 'knowledge-clauses-'))
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR']) process.env[key] = dir
process.env.GOMAXPROCS = '1'
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
require('./verify-r404-knowledge-offline.cjs')
require('tsx/cjs')
const before = process.argv.includes('--before')
const base = '7763e34ecf8e067290b9ee87299de1b8d307c1a9'
const sha = text => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex')
const fixture = path.join(__dirname, 'fixtures/r404-knowledge-clauses/cases.json')
const pin = 'e6808de842971180f6420a1aa56d126d200f7ce1b6947be5643ab5cf7c97b592'
assert.equal(sha(fs.readFileSync(fixture, 'utf8')), pin)
const cases = require(fixture)
assert.equal(cases.length, 63)
assert.equal(cases.filter(row => row.expected.length).length, 36)
const extra = path.join(path.dirname(fixture), 'continuations.json')
const extraPin = '153969aa8508a9036c2e0ed18b530c797ee1083d830a6b7aaca8ef35ea01148c'
assert.equal(sha(fs.readFileSync(extra, 'utf8')), extraPin)
const continuations = require(extra)
assert.equal(continuations.length, 18)
const third = path.join(path.dirname(fixture), 'conflicts.json')
const thirdPin = '0232f7fd7d717f91fce4dfb7de5fd218379cce2640cc94f481d7484e0479a1d7'
assert.equal(sha(fs.readFileSync(third, 'utf8')), thirdPin)
const conflicts = require(third)
assert.equal(conflicts.length, 12)
const fourth = path.join(path.dirname(fixture), 'conditions.json')
const fourthPin = '6f982386450be3fe402e6240233d915dccbc44d6c73361eda63d696d377e2180'
assert.equal(sha(fs.readFileSync(fourth, 'utf8')), fourthPin)
const conditions = require(fourth)
assert.equal(conditions.length, 16)
const original = Module._extensions['.ts']
const seen = {}
Module._extensions['.ts'] = (mod, file) => {
  const key = path.relative(repo, file).split(path.sep).join('/')
  if (!/^src\/shared\/knowledge-(?:corpus|passages|selectors|focus|query|facts|relations|clauses)\.ts$/.test(key)) {
    return original(mod, file)
  }
  const source = before
    ? execFileSync('git', ['show', base + ':' + key], { cwd: repo, windowsHide: true, encoding: 'utf8' })
    : fs.readFileSync(file, 'utf8')
  seen[key] = sha(source)
  if (!before) return original(mod, file)
  mod._compile(require('esbuild').transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
}
const { buildCorpusStats, chunkDocument, retrieve, rerankQuery } = require('../src/shared/knowledge-corpus')
const { knowledgeQuery } = require('../src/shared/knowledge-query')
const evaluated = []
for (const { id, query, document: content, expected, exclude } of [...cases, ...continuations, ...conflicts, ...conditions]) {
  const chunks = chunkDocument({ id, content })
  const retrieved = retrieve(query, chunks, buildCorpusStats(chunks), { limit: 3 })
  const session = rerankQuery(query, chunks, retrieved)
  const projectPassages = knowledgeQuery(query).passages(content, 320, 3, '...')
  if (/^[RK]/.test(id)) {
    // Verify even a one-result request keeps the complete contrast, and a
    // smaller quotation budget cannot silently expand to fit both statements.
    const limited = retrieve(query, chunks, buildCorpusStats(chunks), { limit: 1 })
    assert.deepEqual(limited.map(h => h.snippet), session.map(h => h.snippet), id + ' one session quote')
    assert.deepEqual(knowledgeQuery(query).passages(content, 320, 1, '...'), projectPassages, id + ' one project quote')
    for (const hit of knowledgeQuery(query).passages(content, 40, 1, '...')) {
      assert.ok(hit.snippet.replace(/^[.]{3}|[.]{3}$/g, '').length <= 40, id + ' quotation cap')
    }
  }
  for (const [route, rows] of Object.entries({ session, projectPassages })) {
    const quotes = rows.map(row => row.snippet)
    for (const quote of quotes) {
      const value = quote.replace(/^(?:…|\.\.\.)|(?:…|\.\.\.)$/g, '')
      assert.ok(quote.isWellFormed() && value && content.replace(/\s+/g, ' ').includes(value), id + ' projection')
    }
    const unique = expected.every(text => quotes.filter(q => q.includes(text)).length === 1) &&
      quotes.every(q => expected.filter(text => q.includes(text)).length === 1)
    const bleed = Boolean(exclude && quotes.some(q => q.includes(exclude)))
    const pass = expected.length === quotes.length && unique && !bleed
    evaluated.push({ id, route, quotes, pass, bleed, falseEmpty: expected.length > 0 && !quotes.length })
  }
}
const failures = evaluated.filter(row => !row.pass)
const output = { before, checks: evaluated.length, passed: evaluated.length - failures.length,
  work: path.relative(repo, dir), failed: [...new Set(failures.map(row => row.id))],
  falseEmpty: [...new Set(evaluated.filter(row => row.falseEmpty).map(row => row.id))] }
fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ pin, extraPin, thirdPin, fourthPin, seen, ...output, evaluated }, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify(output))
if (failures.length) process.exitCode = 1

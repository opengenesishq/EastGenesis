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
const dir = fs.mkdtempSync(path.join(temp, 'knowledge-modals-'))
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR']) process.env[key] = dir
process.env.GOMAXPROCS = '1'
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
require('./verify-r404-knowledge-offline.cjs')
require('tsx/cjs')
const before = process.argv.includes('--before')
const base = '6281fab350ee9d925d73e75e8013c525fc33864c'
const sha = text => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex')
const fixture = path.join(__dirname, 'fixtures/r404-knowledge-modals/cases.json')
const pin = '3a91fb5afebedfb016b4a490561b5c64bd2209794cbd8aa2a27f279b6b026ad2'
assert.equal(sha(fs.readFileSync(fixture, 'utf8')), pin)
const cases = require(fixture)
assert.equal(cases.length, 82)
assert.equal(new Set(cases.map(row => row.id)).size, cases.length)
assert.equal(cases.filter(row => !row.expected).length, 4)
const guardFixture = path.join(path.dirname(fixture), 'guards.json')
const guardPin = '65036d710ec0ac5d457abd828ed4ea778ee233a529b307f8f3b016d9e2ef82b5'
assert.equal(sha(fs.readFileSync(guardFixture, 'utf8')), guardPin)
const guards = require(guardFixture)
assert.equal(guards.length, 32)
assert.equal(guards.filter(row => !row.expected).length, 6)
const joinsFixture = path.join(path.dirname(fixture), 'joins.json')
const joinsPin = '602ff547097c13e5974f363103610628bd34880aa808d03afe8c9823aa75b006'
assert.equal(sha(fs.readFileSync(joinsFixture, 'utf8')), joinsPin)
const joins = require(joinsFixture)
assert.equal(joins.length, 12)
assert.equal(joins.filter(row => !row.expected).length, 2)
const original = Module._extensions['.ts']
const seen = {}
Module._extensions['.ts'] = (mod, file) => {
  const key = path.relative(repo, file).split(path.sep).join('/')
  if (!/^src\/shared\/knowledge-[a-z-]+\.ts$/.test(key)) return original(mod, file)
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
for (const { id, kind, query, document: content, expected } of [...cases, ...guards, ...joins]) {
  assert.ok(content.includes(expected), id + ' expected quote is continuous')
  const chunks = chunkDocument({ id, content })
  const stats = buildCorpusStats(chunks)
  const session = limit => rerankQuery(query, chunks, retrieve(query, chunks, stats, { limit }))
  const projectPassages = limit => knowledgeQuery(query).passages(content, 320, limit, '...')
  const untrim = text => text.replace(/^(?:…|\.\.\.)|(?:…|\.\.\.)$/g, '')
  for (const [route, search] of Object.entries({ session, projectPassages })) {
    const quotes = search(3).map(row => row.snippet)
    const first = search(1).map(row => row.snippet)
    for (const quote of [...quotes, ...first]) {
      const value = untrim(quote)
      assert.ok(quote.isWellFormed() && value && content.replace(/\s+/g, ' ').includes(value), id + ' projection')
    }
    const matches = rows => expected ? rows.length === 1 && untrim(rows[0]) === expected.replace(/\s+/g, ' ') : rows.length === 0
    evaluated.push({ id, kind, route, quotes, first, pass: matches(quotes) && matches(first),
      falseEmpty: Boolean(expected && (!quotes.length || !first.length)) })
  }
}
const failures = evaluated.filter(row => !row.pass)
const output = { before, checks: evaluated.length, passed: evaluated.length - failures.length,
  work: path.relative(repo, dir), failed: [...new Set(failures.map(row => row.id))],
  falseEmpty: [...new Set(evaluated.filter(row => row.falseEmpty).map(row => row.id))] }
fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ ...output, pin, guardPin, joinsPin, base, seen, evaluated }, null, 2))
console.log(JSON.stringify(output))
if (failures.length) process.exitCode = 1

'use strict'
// Domain-independent counterexamples for exact selectors and deliberate non-selectors.
require('./verify-r404-knowledge-offline.cjs')
require('tsx/cjs')
const assert = require('node:assert/strict')
const { buildCorpusStats, chunkDocument, retrieve } = require('../src/shared/knowledge-corpus')
const failures = []
let checks = 0
function check(label, actual, expected) {
  checks++
  try { assert.deepEqual(actual, expected) }
  catch { failures.push({ label, actual, expected }) }
}
function ask(query, docs, options = {}) {
  const chunks = docs.flatMap((content, n) => chunkDocument({ id: String(n), content }, options))
  return retrieve(query, chunks, buildCorpusStats(chunks), { limit: 3, ...options })
}
function expect(query, docs, ids) {
  check(query, ask(query, docs).map(row => Number(row.docId)).sort(), ids)
}

const samples = [
  ['lot qr-009-e loading dock', 'Lot QR-009-E loading dock is Indigo.',
    ['Lot QR-009-D loading dock', 'Lot QR-009-EE loading dock', 'Lot PQR-009-E loading dock']],
  ['river relay z48 operator', 'River relay Z48 operator is Ella.',
    ['River relay Z488 operator', 'River relay Z4 operator', 'River relay Z48-A operator']],
  ['钢琴 v6.40 调音规程', '钢琴 v6.40 调音规程适用内侧调音孔。',
    ['钢琴 v6.4 调音规程', '钢琴 v6.40.1 调音规程', '钢琴 v6.40-beta 调音规程']],
  ['permit 2029-08-01 expiry', 'Permit 2029-08-01 expiry Friday.',
    ['Permit 2029-01-08 expiry', 'Permit 2029-08-11 expiry', 'Permit 2029-08-09 expiry']],
  ['陶艺课票价 31.09 元适用班级', '陶艺课票价31.09元适用班级为金盏班。',
    ['陶艺课票价 09.31 元适用班级', '陶艺课票价 131.09 元适用班级', '陶艺课票价 31.09 美元适用班级']],
  ['会刊第 21 页第 4 段年会地点', '会刊 第21页\r\n第4段 年会地点为沙丘。',
    ['会刊 第4页 第21段 年会地点', '会刊 第21页 第14段 年会地点', '会刊 第4页 第4段 年会地点']],
  ['East gallery page 13 guide', 'East gallery page 13 guide is Zephyr.',
    ['East gallery page 3 guide', 'East gallery page 130 guide', 'East gallery paragraph 13 guide']],
  ['West gallery paragraph 19 guide', 'West gallery paragraph 19 guide is Loom.',
    ['West gallery paragraph 9 guide', 'West gallery paragraph 191 guide', 'West gallery page 19 guide']]
]
for (const [query, right, wrong] of samples) {
  expect(query, [...wrong, right], [3])
  expect(query, wrong, [])
  const gap = '📦 filler '.repeat(42)
  const content = [wrong[0], gap, right, gap, wrong[1]].join('\n')
  const tiny = ask(query, [content], { chunkSize: 1200, snippetLength: 75, limit: 1 })
  check(query + ' inside long string', tiny.length === 1 &&
    tiny[0].snippet.includes(right.replace(/\s+/g, ' ')) && tiny[0].snippet.isWellFormed(), true)
}

expect('blue satellite R7 and R8 owner', ['Blue satellite R7 owner is Hazel.', 'Blue satellite R8 owner is Iris.'], [0, 1])
expect('比较钢琴 v6.40 与 v6.4 调音规程', ['钢琴 v6.40 调音规程', '钢琴 v6.4 调音规程'], [0, 1])
expect('两组文件的 3 种装订方式', ['文件的装订方式有骑马钉、胶装和线装。'], [0])
expect('售票处园艺课票价是 15.2 元吗？', ['售票处园艺课票价为 16.3 元。'], [0])
expect('Is the launch date 2030-02-16 for the glacier observatory?', ['The glacier observatory launch date is 2030-02-17.'], [0])
expect('North relay deadline 50 minutes', ['North relay deadline is 45 minutes.'], [0])
expect('amber watchtower pages 9 and 10 overview', ['Amber watchtower page 9 overview', 'Amber watchtower page 10 overview'], [0, 1])
expect('中央剧院第 7 至 9 页入场须知', ['中央剧院 第7页 入场须知', '中央剧院 第9页 入场须知'], [0, 1])

// A split chunk must not turn a suffix, prefix or truncated extension into a valid ID.
const prefix = 'water meter ' + '测'.repeat(49)
const suffix = ' water meter calibration'
for (const [name, content] of [
  ['suffix', '测'.repeat(47) + 'AZ48' + suffix],
  ['prefix', prefix + 'Z480' + suffix],
  ['extension', prefix + 'Z48-R' + suffix]
]) {
  check('artificial ' + name, ask('water meter Z48', [content], { chunkSize: 64, overlap: 16 }).length, 0)
}
const narrow = 'Lime Q-700-Z-A laboratory reference.'
check('quote limit cannot truncate a selector', ask('Q-700-Z-A laboratory', [narrow], { snippetLength: 20 })
  .every(hit => hit.snippet.includes('Q-700-Z-A')), true)
const boundary = ask('Z48 water meter', ['测'.repeat(48) + 'Z48' + suffix], { chunkSize: 64, overlap: 16 })
check('true boundary hit', boundary.length > 0 && boundary.every(h => h.snippet.includes('Z48')), true)
console.log(JSON.stringify({ checks, passed: checks - failures.length, failures }))
if (failures.length) process.exitCode = 1

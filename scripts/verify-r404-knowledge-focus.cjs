'use strict'
// Check positive and negative evidence independently of either scored library.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { Module } = require('node:module')
const repo = path.resolve(__dirname, '..')
const temp = path.join(repo, 'tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const dir = fs.mkdtempSync(path.join(temp, 'knowledge-grammar-'))
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR']) process.env[key] = dir
process.env.GOMAXPROCS = '1'
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
require('./verify-r404-knowledge-offline.cjs')
require('tsx/cjs')
const before = process.argv.includes('--before')
if (before) {
  const base = 'e106ef00a9ec304fd009387dcfaebe4a9b12161f'
  const original = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const key = path.relative(repo, file).split(path.sep).join('/')
    if (!/^src\/shared\/knowledge-(?:corpus|passages|selectors)\.ts$/.test(key)) return original(mod, file)
    const source = execFileSync('git', ['show', base + ':' + key], { cwd: repo, windowsHide: true, encoding: 'utf8' })
    mod._compile(require('esbuild').transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}
const { buildCorpusStats, chunkDocument, retrieve, rerankQuery } = require('../src/shared/knowledge-corpus')
const tests = []
const entries = [
  '栖木茶馆的实习生禁止预约阁楼。',
  '春原茶馆的实习生允许预约阁楼。',
  '栖木茶馆的管理员允许预约阁楼。',
  '春原茶馆的管理员禁止预约阁楼。'
]
function check(query, docs, expected, options = {}) {
  const chunks = docs.flatMap((content, i) => chunkDocument({ id: String(i), content }, options))
  const results = rerankQuery(query, chunks, retrieve(query, chunks, buildCorpusStats(chunks), options))
  const actual = results.map(h => Number(h.docId)).sort()
  tests.push({ query, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) })
}
for (const [location, role, index] of [
  ['栖木茶馆', '实习生', 0], ['春原茶馆', '实习生', 1],
  ['栖木茶馆', '管理员', 2], ['春原茶馆', '管理员', 3]
]) {
  const who = location + '的' + role
  for (const question of ['能否预约阁楼？', '是否禁止预约阁楼？', '可以预约阁楼吗？', '允许预约阁楼吗？']) {
    check(who + question, entries, [index], { limit: 1 })
    check(who + question, entries.slice().reverse(), [3 - index])
  }
}
check('栖木茶馆禁止谁预约阁楼？', entries, [0])
check('春原茶馆允许谁预约阁楼？', entries, [1])
check('栖木茶馆的实习生是否禁止预约阁楼？', [entries[0], entries[0].replace('禁止', '允许')], [0, 1])
check('实习生是否允许预约阁楼？', entries, [0, 1])
check('栖木茶馆的实习生能否预约阁楼？', [entries[0].replace('预约阁楼', '预订阁楼')], [0])
check('甲楼的场地费用是 18.50 元吗？', ['甲楼场地费用是 36.70 元。', '乙楼场地费用是 18.50 元。'], [0])
check('丁楼场地费用是多少？', ['甲楼场地费用 12 元。', '丁楼场地费用 21 元。'], [1])
check('甲楼乙楼的场地费用各是多少？', ['甲楼场地费用 12 元。', '乙楼场地费用 21 元。'], [0, 1])
check('甲楼和乙楼场地费用是 18.50 元吗？', ['甲楼场地费用 12 元。', '乙楼场地费用 21 元。'], [0, 1])
check('当前缝纫组组长是谁？', ['退役缝纫组组长是紫云。', '当前缝纫组组长为石竹。'], [1])
check('舞台剧《是否允许》演出场次', ['舞台剧《是否允许》演出场次为 5。', '舞台剧《允许》演出场次为 1。'], [0])
check('舞台剧《谁》演出场次', ['舞台剧《谁》演出场次为 5。', '舞台剧《能》演出场次为 1。'], [0])
check('禁止预约阁楼', entries, [0, 3])
check('栖木茶馆的实习生能否预约阁楼？', [], [])
check('星堡通道能否关闭？', ['星堡通道可以关闭。', '星堡通道不可关闭。'], [0, 1])
check('栖木茶馆和春原茶馆的管理员能否预约阁楼？', entries, [2, 3])
check('栖木茶馆和春原茶馆的实习生是否禁止预约阁楼？', entries, [0, 1])
check('栖木茶馆与春原茶馆的实习生能否预约阁楼？', [...entries, entries[1].replace('允许', '禁止')], [0, 1, 4])
check('栖木茶馆、春原茶馆的管理员能否预约阁楼？', entries, [2, 3])
check('红星校区暑期和春季学费各是多少？', ['红星校区春季学费三百', '红星校区暑期学费两百',
  '白月校区春季学费一百', '白月校区暑期学费五百'], [0, 1])
check('北塔与北塔东区的租金各是多少？', ['北塔租金九百', '北塔东区租金三百'], [0, 1])
check('西门、南门、南门附楼的租金各是多少？', ['西门租金九百', '南门租金一百', '南门附楼租金三百'], [0, 1, 2])
// The only other quotation concerns managers. It cannot support either trainee group.
check('栖木茶馆和春原茶馆的实习生能否预约阁楼？', [entries[0], entries[2]], [0])
check('西塔和东塔的停车费是多少？', ['西塔停车费八元', '东塔停车费二元', '东塔停车费三元'], [0, 1, 2])
const failures = tests.filter(t => !t.pass)
console.log(JSON.stringify({ before, checks: tests.length, passed: tests.length - failures.length, failures }))
if (failures.length) process.exitCode = 1

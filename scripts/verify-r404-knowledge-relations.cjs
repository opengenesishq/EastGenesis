'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { Module } = require('node:module')
const repo = path.resolve(__dirname, '..')
const temp = path.join(repo, 'tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const dir = fs.mkdtempSync(path.join(temp, 'knowledge-actors-'))
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR']) process.env[key] = dir
process.env.GOMAXPROCS = '1'
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
require('./verify-r404-knowledge-offline.cjs')
require('tsx/cjs')
const before = process.argv.includes('--before')
if (before) {
  const base = '5d4c1188218ea1b74a042ffd16b9c2f38354c2a7'
  const original = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const key = path.relative(repo, file).split(path.sep).join('/')
    if (!/^src\/shared\/knowledge-(?:corpus|passages|selectors|focus|query|facts)\.ts$/.test(key)) return original(mod, file)
    const source = execFileSync('git', ['show', base + ':' + key], { cwd: repo, windowsHide: true, encoding: 'utf8' })
    mod._compile(require('esbuild').transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}
const { buildCorpusStats, chunkDocument, retrieve, rerankQuery } = require('../src/shared/knowledge-corpus')
const { knowledgeQuery } = require('../src/shared/knowledge-query')
const tests = []
function ask(query, docs, expected, marker) {
  const chunks = docs.flatMap((content, i) => chunkDocument({ id: String(i), content }))
  const raw = retrieve(query, chunks, buildCorpusStats(chunks), { limit: 3 })
  const session = rerankQuery(query, chunks, raw)
  const plan = knowledgeQuery(query)
  const project = docs.flatMap((doc, i) => plan.passages(doc, 320, 3, '...').map(hit => ({ ...hit, docId: String(i) })))
  // Project ranking and authorization are separately covered by the IPC benchmark.
  for (const [route, hits] of [['session', session], ['projectPassages', project]]) {
    const actual = hits.map(h => Number(h.docId)).sort()
    const trace = hits.every(h => docs[h.docId].replace(/\s+/g, ' ').includes(h.snippet.replace(/^(?:…|\.\.\.)|(?:…|\.\.\.)$/g, '')))
    const found = !marker || hits.some(h => h.snippet.includes(marker))
    tests.push({ route, query, expected, actual, trace, found,
      pass: JSON.stringify(expected) === JSON.stringify(actual) && trace && found })
  }
}
const policy = ['红豆宿舍的勤工生禁止独自取走门卡。', '红豆宿舍的保洁员可以单独取走门卡。', '青玉宿舍的勤工生允许单独取走门卡。']
ask('红豆宿舍的勤工生能否单独取走门卡？', policy, [0], '禁止')
ask('红豆宿舍的保洁员能否独自取走门卡？', policy, [1])
ask('青玉宿舍的勤工生可以独自取走门卡吗？', policy, [2])
ask('红豆宿舍的访客能否单独取走门卡？', policy, [])
ask('松鼠宿舍的保洁员能否独自取走门卡？', policy, [])
ask('红豆宿舍的勤工生能否单独取走毛巾？', policy, [])
ask('青玉宿舍的勤工生能否单独销毁门卡？', policy, [])
ask('红豆宿舍的勤工生能否独自取走门卡？', [policy[0], policy[0].replace('禁止', '允许')], [0, 1])
ask('红豆宿舍的勤工生能否单独取走毛巾？', ['红豆宿舍的勤工生可以借书。保洁员可以单独取走毛巾。'], [])
ask('松岚庭院的小朋友可不可以单独吃饭？', ['松岚庭院禁止儿童独自进餐。', '松鹤庭院的小朋友可以单独吃饭。'], [0])
ask('松岚庭院的小朋友可不可以单独吃饭？', ['松岚庭院禁止成年人独自进餐。'], [])
ask('松岚庭院的小朋友可不可以单独吃饭？', ['松岚庭院的儿童只能跟父母一起进餐。'], [0])
ask('松岚庭院的孩子可以独自就餐吗？', ['松岚庭院。小朋友允许单独吃饭。'], [0])
ask('松岚庭院的孩子可以独自就餐吗？', ['松岚庭院。隔壁广场的小朋友允许单独吃饭。'], [])
ask('雁塔邮社的员工是否允许暂存雨伞？', ['雁塔邮社员工禁止寄存雨伞。'], [0])
ask('雁塔邮社的实习生是否允许暂存雨伞？', ['雁塔邮社员工禁止寄存雨伞。'], [])
ask('雁塔邮社的员工是否允许暂存折叠伞？', ['雁塔邮社员工禁止寄存雨伞。'], [])
ask('白蜡营区值班员能否推迟启程？', ['白蜡营区的值班员获准延后出发。'], [0])
ask('白蜡营区值班员能否提前启程？', ['白蜡营区的值班员获准延后出发。'], [])
const english = ['Malt center runners may carry closed trunks inside the depot.',
  'Malt center guards may not carry closed trunks inside the depot.',
  'Dawn center runners may bring closed trunks into the depot.']
ask('Can Malt center runners bring closed trunks into the depot?', english, [0])
ask('Are Malt center guards allowed to carry closed trunks inside the depot?', english, [1])
ask('Are Dawn center runners forbidden from carrying closed trunks inside the depot?', english, [2])
ask('Can Malt center guests carry closed trunks inside the depot?', english, [])
ask('Can Mist center guards carry closed trunks inside the depot?', english, [])
ask('Can Malt center runners carry open trunks inside the depot?', english, [])
ask('Can Malt center runners carry closed parcels inside the depot?', english, [])
ask('Can Malt center runners carry closed trunks outside the depot?', english, [])
ask('Can Malt center guards carry closed trunks inside the depot?', [
  'Malt center guards can park. Helpers may carry closed trunks inside the depot.'], [])
ask('Can Malt center runners carry closed trunks inside the depot?', [english[0], english[0].replace('may', 'must not')], [0, 1])
ask('Can Malt center runners carry closed trunks inside the depot?', ['Malt center runners have no allocation. Dawn center runners may carry closed trunks inside the depot.'], [])
ask('Is the Cedar parcel queue target 99 seconds?', ['Cedar parcel queue target is 30 seconds.'], [0])
ask('什么时候通知星云乐队退回学费？', ['星云乐队退回学费通知将在本周三送达。'], [0])
ask('星云乐队多久退回报名费用？', ['星云乐队退回报名费用需要两天。'], [0])
ask('How long until the Orion studio returns the admission fee?', ['Orion studio returns the admission fee within a week.'], [0])
ask('How long until the Amber course reimburses the registration cost?', ['The Amber course reimburses registration cost after seven days.'], [0])
ask('双林市区的拍摄方能否取消拍摄申请？', ['双林市区委托方可取消拍摄申请。', '双林市区拍摄方不能撤回拍摄申请。'], [1])
ask('双林市区的制作方能否取消制作申请？', ['双林市区合作方可撤销制作申请。'], [])
ask('松岚庭院的儿童是否允许独自进餐？', ['松岚庭院的孩子须在父母陪同下用餐。'], [0])
ask('松岚庭院的儿童是否允许独自进餐？', ['松岚庭院的孩子有时会跟朋友一起用餐。'], [])
ask('不夜园的员工能否独自进入室内泳池？', ['不夜园的员工可以进入室内泳池。陪护员不能独自入场。'], [])
ask('柏香营地的志愿者是否获准独自启程？', ['柏香营地的志愿者不能单独出发。'], [0])
ask('枫丹广场的小孩可以单独用餐吗？', ['枫丹广场提供午餐。儿童可以在监护人陪同下就餐。'], [])
ask('枫丹广场的小孩可以单独用餐吗？', ['枫丹广场。儿童不可独自用餐。'], [0])
ask('广场儿童医院的医生能否借阅教材？', ['广场小朋友医院的医生可以借阅教材。', '广场儿童医院的医生允许借阅教材。'], [1])
const failures = tests.filter(t => !t.pass)
function timing() {
  const profiles = [
    ['ordinary', 'moonstone launch date overview', 'Harbor records contain an overview of the arrival site. ', 'Moonstone launch date overview is in the west hall.'],
    ['zh', '槐花单位的导游能否单独借用耳机？', '另一个单位的导游不能独自借用耳机。', '槐花单位的导游允许独自借用耳机。'],
    ['en', 'Can Flint museum staff carry large cases inside the building?', 'Other museum staff may carry large cases inside the building. ', 'Flint museum staff may not carry large cases inside the building.'],
    ['field', '长松培训中心的电话', '长松培训中心的介绍资料待修订。', '长松培训中心电话 000-00004521。'],
    ['longToken', '长松培训中心的价格', '8', '长松培训中心价格 90 元。']
  ]
  const report = []
  for (const [label, query, unit, end] of profiles) {
    const content = unit.repeat(Math.floor((12000 - end.length) / unit.length)) + end
    const chunks = chunkDocument({ id: label, content })
    const stats = buildCorpusStats(chunks)
    for (const route of ['session', 'passage']) {
      const invoke = route === 'session'
        ? () => rerankQuery(query, chunks, retrieve(query, chunks, stats, { limit: 3 }))
        : () => knowledgeQuery(query).passages(content, 320, 3, '...')
      const initial = invoke()
      const samples = []
      for (let i = 0; i < 7; i++) {
        const start = performance.now()
        const hits = invoke()
        samples.push(Number((performance.now() - start).toFixed(3)))
        if (JSON.stringify(initial) !== JSON.stringify(hits)) throw Error('unstable timing output')
      }
      report.push({ label, route, chars: content.length, chunks: chunks.length, results: initial.length,
        containsEnd: initial.some(hit => hit.snippet.includes(end.trim())), samples,
        median: [...samples].sort((a, b) => a - b)[3] })
    }
  }
  return report
}
const timings = process.argv.includes('--timing') ? timing() : undefined
console.log(JSON.stringify({ before, checks: tests.length, passed: tests.length - failures.length, failures, timings }))
if (failures.length) process.exitCode = 1

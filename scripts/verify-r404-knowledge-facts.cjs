'use strict'
// Independent facts: distinguish missing attributes from alternate spellings
// and ensure that the bounded quotation, not the entire source, has the value.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { Module } = require('node:module')
const repo = path.resolve(__dirname, '..')
const temp = path.join(repo, 'tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const dir = fs.mkdtempSync(path.join(temp, 'knowledge-values-'))
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR']) process.env[key] = dir
process.env.GOMAXPROCS = '1'
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
require('./verify-r404-knowledge-offline.cjs')
require('tsx/cjs')
const before = process.argv.includes('--before')
if (before) {
  const base = '3ca905483ccb1f7031ff23181842d01e13a8d4e8'
  const original = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const key = path.relative(repo, file).split(path.sep).join('/')
    if (!/^src\/shared\/knowledge-(?:corpus|passages|selectors|focus)\.ts$/.test(key)) return original(mod, file)
    const source = execFileSync('git', ['show', base + ':' + key], { cwd: repo, windowsHide: true, encoding: 'utf8' })
    mod._compile(require('esbuild').transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}
const { buildCorpusStats, chunkDocument, retrieve } = require('../src/shared/knowledge-corpus')
const cases = []
function ask(query, contents, expected, required, options = {}) {
  const chunks = contents.flatMap((content, i) => chunkDocument({ id: String(i), content }, options))
  const hits = retrieve(query, chunks, buildCorpusStats(chunks), { limit: 3, ...options })
  const actual = hits.map(h => Number(h.docId)).sort()
  const trace = hits.every(h => contents[h.docId].replace(/\s+/g, ' ').includes(h.snippet.replace(/^…|…$/g, '')))
  const found = !required || hits.some(h => h.snippet.includes(required))
  const separate = !options.forbidden || hits.every(h => !h.snippet.includes(options.forbidden))
  cases.push({ query, expected, actual, trace, found, separate,
    pass: JSON.stringify(expected) === JSON.stringify(actual) && trace && found && separate })
}

const kinds = [
  ['电话', '咨询热线 000-00006275。', '000-00006275', '成立于 2033-06-14。'],
  ['联系电话是多少？', '服务窗口请拨 000-00004518。', '000-00004518', '编号 20330416，申请表在楼下。'],
  ['手机号', '联系电话暂未公布。', '暂未公布', '接待时间为下午四时。'],
  ['门票价格', '门票每张 125.50 元。', '125.50 元', '门票分上午场和下午场。'],
  ['门票多少钱？', '门票免费。', '免费', '门票申请请联系 000-00008324。'],
  ['研学补助金额', '研学补助每户三十九。', '每户三十九', '研学补助每周一领取。'],
  ['研学补助金额', '研学补助 0 元。', '0 元', '研学补助窗口 10 月 3 日开办。'],
  ['开馆日期', '开馆定在 2034 年 1 月 12 日。', '1 月 12 日', '开馆咨询请拨 000-00002036。'],
  ['开馆日期', '开馆日 2034-04-06。', '2034-04-06', '开馆时间还需审批。'],
  ['开馆日期', '开馆日期尚未确定。', '尚未确定', '开馆凭身份证。']
]
for (const [field, value, marker, unrelated] of kinds) {
  const q = '梧桐公馆南门' + field
  const okay = '梧桐公馆南门' + value
  const bad = '梧桐公馆南门' + unrelated
  const other = '梧桐公馆北门' + value
  ask(q, [bad, other], [])
  ask(q, [bad, other, okay], [2], marker)
  ask(q, [bad + '\n' + other], [])
  ask(q, [bad + ' ' + other], [])
  ask(q, [bad + '\n' + '无关联的活动结束后统一整理。'.repeat(30) + '\n' + okay], [0], marker, { chunkSize: 1400 })
}
ask('Orchid relay phone', ['Orchid relay extension 284.', 'Olive relay extension 294.'], [0], '284')
ask('Orchid relay phone', ['Orchid relay customs pass 382-1441.'], [])
ask('Orchid launcher cost', ['Orchid launcher weighs 28 kg.'], [])
ask('Orchid launcher cost', ['Orchid launcher is USD 29.50.'], [0], 'USD 29.50')
ask('Orchid launcher cost', ['Orchid launcher is free.'], [0], 'free')
ask('梧桐公馆南门电话', ['## 梧桐公馆南门\n电话 000-00008524。'], [0], '000-00008524')
ask('梧桐公馆南门电话', ['梧桐公馆南门咨询处。请拨 000-00009721。'], [0], '000-00009721')
ask('梧桐公馆南门电话', ['梧桐公馆南门不办理预约；梧桐公馆北门电话 000-00003557。'], [])
ask('梧桐公馆南门电话', ['梧桐公馆南门不办理预约，梧桐公馆北门电话 000-00003557。'], [])
ask('梧桐公馆南门电话', ['梧桐公馆南门登记册 000-00008372 号。'], [])
ask('梧桐公馆南门电话', ['梧桐公馆南门服务热线 000-00003711。'], [], undefined, { snippetLength: 20 })
ask('桥头夜市正门门票价格', ['桥头夜市正门门票请到兑换点领取。档案号 0982。'], [])
ask('桥头夜市正门门票是 13 元吗？', ['桥头夜市正门门票为 12 元。'], [0], '12 元')
ask('对比桥头夜市东门和西门的门票价格', ['桥头夜市东门门票价格 12 元。', '桥头夜市西门门票价格 18 元。'], [0, 1])
ask('桥头夜市南门的门票价格', ['桥头夜市南门门票为成人票 50 元。', '桥头夜市南门门票为儿童票 25 元。'], [0, 1])
ask('水云公社 A17 开放日期', ['水云公社 A17 的开放日期为 2034-08-09。', '水云公社 A17-B 的开放日期为 2033-01-01。'], [0], '2034-08-09')
ask('水云公社 A17 电话', ['水云公社 A17-B 电话 000-00002200。'], [])
ask('水云公社 A17 电话', ['水云公社 A17 号码暂不公开。'], [0], '暂不公开')
ask('西岚小组的办公电话', ['西岚小组办公电话请拨 000-00006626。'], [0], '000-00006626')
ask('槐森西院电话', ['槐森西院暂不受理。\n\n联系电话 000-00006521。'], [])
ask('槐森西院电话', ['槐森西院电话\n000-00006521'], [0], '000-00006521')
ask('槐森西院电话', ['槐森西院联系电话：\r\n000-00006260。'], [0], '000-00006260')
ask('槐森西院电话', ['槐森西院电话：登记日期 2035-05-24。'], [])
ask('槐森西院电话', ['槐森西院电话 2035-05-24。'], [])
ask('槐森西院电话', ['槐森西院电话 10。'], [])
ask('槐森西院电话', ['槐森西院电话 000-00006260，槐森东院电话 000-00006521。'], [0], '000-00006260')
ask('槐森东院电话', ['槐森西院电话 000-00006260，槐森东院电话 000-00006521。'], [0], '000-00006521')
ask('槐森北院电话', ['槐森西院电话 000-00006260，槐森东院电话 000-00006521。'], [])
ask('槐森北院开馆日期', ['槐森南院开馆日期为 2031-07-02，北院尚未确定开馆日期。'], [0], '尚未确定')
ask('浦河东区门票价格', ['浦河西区门票 18 元，浦河东区门票限时发放。'], [])
ask('浦河东区门票价格', ['浦河东区门票 18 元，浦河西区门票 45 元。'], [0], '18 元')
ask('浦河东区门票价格', ['浦河西区门票 18 元，浦河东区门票 45 元。'], [0], '45 元')
ask('浦河东区门票价格', ['浦河东区门票需现金支付。门口停车费 45 元。'], [])
ask('浦河东区门票价格', ['浦河东区门票需现金支付。\n\n价格 45 元。'], [])
ask('浦河东区门票价格', ['浦河东区门票 1,250.75 元。'], [0], '1,250.75 元')
ask('浦河东区门票价格', ['浦河东区门票限期免费。'], [0], '免费')
ask('Orchid relay phone', ['Orchid relay phone not published.'], [0], 'not published')
ask('Orchid relay phone', ['Other relay phone unavailable. Orchid relay appointment only.'], [])
ask('Orchid relay phone', ['Orchid relay phone unavailable. Other relay phone 000-00006090.'], [0], 'unavailable')
ask('翡翠旅社南楼电话', ['翡翠旅社南楼电话 000-00002718，翡翠旅社北楼电话 000-00002385。'],
  [0], '000-00002718', { forbidden: '000-00002385' })
ask('翡翠旅社北楼电话', ['翡翠旅社南楼电话 000-00002718，翡翠旅社北楼电话 000-00002385。'],
  [0], '000-00002385', { forbidden: '000-00002718' })
ask('翡翠旅社南楼押金价格', ['翡翠旅社北楼押金 120 元，翡翠旅社南楼押金 130 元。'],
  [0], '130 元', { forbidden: '120 元' })
ask('翡翠旅社南楼押金价格', ['翡翠旅社南楼押金 120 元，翡翠旅社北楼押金 130 元。'],
  [0], '120 元', { forbidden: '130 元' })
ask('Apricot team helpline phone', ['Apricot team helpline: call 000-00005451.\nPear team helpline: call 000-00009430.'],
  [0], '000-00005451', { forbidden: '000-00009430' })
const failures = cases.filter(test => !test.pass)
console.log(JSON.stringify({ before, checks: cases.length, passed: cases.length - failures.length, failures }))
if (failures.length) process.exitCode = 1

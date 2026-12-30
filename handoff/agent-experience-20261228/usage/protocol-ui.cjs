'use strict'
// From a source snapshot, run node --import tsx <this file> with EG_TMP set to a fresh folder.
const fs = require('node:fs')
const path = require('node:path')
const { openFixture, withBrowser, outdir } = require('../../agent-core-repair-20261228/ui/language/settings-harness.cjs')
const { summarizeProviderUsage } = require(path.resolve('src/main/provider/providerUsageSummary.ts'))
if (!process.env.EG_TMP || fs.existsSync(path.join(outdir, 'report.json'))) throw Error('Set EG_TMP to a fresh folder')
const report = { scope: 'Real summarizer, Settings and local CSV generation. Synthetic usage, mocked IPC and offline Chrome.', checks: [] }
const save = () => fs.writeFileSync(path.join(outdir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
function check(name, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected)
  report.checks.push({name, pass, actual, expected})
  if (!pass) console.log('FAIL', name, actual, expected)
}
const since = 1700000000000
const row = (id, protocol, usage, costUsd) => ({
  id: 'attempt-' + id, protocol, usage, costUsd, providerId: 'demo', model: 'demo', startedAt: since + id, status: 'succeeded'
})
const data = (...attempts) => summarizeProviderUsage(attempts, [{id:'demo', name:'Demo provider'}], {
  from: since, to: since + 100, limit: 25, bucketCount: 4
}, since + 100)
const usage = { inputTokens: 100, outputTokens: 4, cacheReadTokens: 30 }
const chat = row(1, 'openai.chat-completions', usage, 0.15)
const messages = row(2, 'anthropic.messages', { ...usage, cacheWriteTokens: 5 }, 0.05)
const gemini = (id, usage) => row(id, 'google.generative-language', usage)
const partial = gemini(3, {inputTokens: 0})
const zero = gemini(4, {inputTokens: 0, outputTokens: 0})
const unknown = gemini(5)
const contradictory = row(6, 'openai.responses', {inputTokens: 10, outputTokens: 2, cacheReadTokens: 11})
const withoutWrites = row(7, 'anthropic.messages', usage)
const mixed = data(chat, messages)
const csvSelector = '.provider-usage-toolbar-actions button[title*="CSV"]'
const cols = '.provider-usage-request-table tbody tr:first-child td'
const details = '.provider-usage-request-detail strong'
withBrowser(async browser => {
  const { page, frame, observations, capture } = await openFixture(browser, 'test', '../forms/fixture.tsx')
  report.observations = observations
  await page.evaluate(() => {
    const save = URL.createObjectURL.bind(URL)
    URL.createObjectURL = blob => { window.fixtureCsv = blob; return save(blob) }
    HTMLAnchorElement.prototype.click = function () { window.fixtureFile = this.download }
  })
  const values = selector => page.$$eval(selector, es => es.map(e => e.textContent))
  const click = async selector => { await page.click(selector); await frame() }
  for (const [lang, width] of [['zh', 360], ['en', 1280], ['en', 320]]) {
    const tag = lang + '-' + width + ' '
    const na = lang === 'zh' ? '未知' : 'Unknown'
    const subtotal = value => lang === 'zh' ? value + '（部分）' : value + ' (partial)'
    const badge = lang === 'zh' ? '账本金额' : 'Recorded cost'
    await page.setViewport({width, height: 820})
    const mount = async (label, summary, expected) => {
      await page.evaluate(args => window.render(args), {
        surface: 'usage', lang, density: width < 600 ? 'compact' : 'comfortable',
        theme: lang === 'zh' ? 'light' : 'dark', usage: summary
      })
      await frame()
      const total = await values('.provider-usage-total strong')
      const parts = await values('.provider-usage-token-strip strong')
      check(tag + label, [...total, ...parts], expected)
    }
    await mount('Chat counts cached input only once', data(chat), ['104', '100', '4', na, '30', '30%'])
    await mount('Messages adds separate cached input and writes', data(messages), ['139', '100', '4', '5', '30', '22%'])
    await mount('Missing write count leaves the Messages rate unknown', data(withoutWrites), [subtotal(134), '100', '4', na, '30', na])
    await mount('Mixed protocols', mixed, ['243', '200', '8', subtotal(5), '60', '26%'])
    check(tag + 'Recorded cost label', await values('.provider-usage-cost-source.is-reported span'), [badge])
    check(tag + 'Row provenance', (await values(cols))[10], badge)
    check(tag + 'All five metrics use label then value', await page.$$eval('.provider-usage-token-strip > div',
      cells => cells.map(cell => Array.from(cell.children).map(el => el.tagName).join('/'))), Array(5).fill('SPAN/STRONG'))
    const contrast = await page.$eval('.provider-usage-cost-source.is-reported p', element => {
      const linear = c => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
      const luminance = color => color.match(/\d+/g).slice(0,3)
        .reduce((sum, byte, i) => sum + linear(Number(byte) / 255) * [0.2126, 0.7152, 0.0722][i],0)
      const fg = getComputedStyle(element).color, bg = getComputedStyle(element.parentElement).backgroundColor
      const a = luminance(fg), b = luminance(bg)
      return {fg, bg, ratio: (Math.max(a,b) + 0.05)/(Math.min(a,b) + 0.05), size: getComputedStyle(element).fontSize}
    })
    ;(report.contrast ??= []).push({lang, width, ...contrast})
    check(tag + 'Cost description at least 4.5 against its card and 11px',
      [contrast.ratio >= 4.5, parseFloat(contrast.size) >= 11], [true,true])
    if (lang === 'en') check(tag + 'No singular count grammar errors',
      await values('.provider-usage-cost-provenance-head > span'), ['Sources (1)'])
    check(tag + 'No page or metric overflow', await page.$$eval(
      '.settings-pane,.provider-usage-token-strip>div,.provider-usage-total strong',
      nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)
    ), [])
    await capture(lang + '-' + width + '-mixed')
    await mount('Cache greater than inclusive input', data(contradictory), [subtotal(12), '10', '2', na, '11', na])
    check(tag + 'Inconsistent request unpriced', (await values(cols))[6], na)
    await mount('No readings', data(unknown), [na, na, na, na, na, na])
    await mount('Both counters explicitly zero', data(zero), ['0', '0', '0', na, na, na])
    await mount('Only input explicitly zero', data(partial), [subtotal(0), '0', na, na, na, na])
    check(tag + 'Sparse reading visible in request row', (await values(cols)).slice(3,7), ['0', na, na, na])
    await click('.provider-usage-row-toggle')
    check(tag + 'Same sparse reading in detail', (await values(details)).slice(0,4), ['0', na, na, na])
    await mount('Known and unknown requests', data(chat, messages, partial, zero, unknown),
      [subtotal(243), subtotal(200), subtotal(8), subtotal(5), subtotal(60), na])
    await page.evaluate(() => { window.fixtureFile = undefined; window.fixtureCsv = undefined })
    await click(csvSelector)
    const [filename, csv] = await page.evaluate(async () => [window.fixtureFile, await window.fixtureCsv.text()])
    check(tag + 'CSV produced in memory', filename, 'eastgenesis-usage-today.csv')
    const rows = csv.trim().split('\r\n').map(line => line.split(','))
    check(tag + 'CSV preserves protocol values and empty cells', rows.map(cells => cells.slice(8,12)), [
      ['input_tokens','output_tokens','cache_read_tokens','cache_write_tokens'],
      ['','','',''], ['0','0','',''], ['0','','',''], ['100','4','30','5'], ['100','4','30','']
    ])
    check(tag + 'CSV retains raw price source', rows.map(cells => cells.slice(13,15)), [
      ['cost_usd','price_source'], ['','unpriced'], ['','unpriced'], ['','unpriced'], ['0.05','reported'], ['0.15','reported']
    ])
    save()
    console.log('done', tag)
  }
  check('No real writes, unexpected IPC or billing actions', await page.evaluate(() => [...window.ops.unexpected,...window.ops.writes,...window.ops.billingActions]), [])
  check('No external requests', observations.requests, [])
  check('No browser warnings or errors', observations.errors, [])
  report.summary = {checks: report.checks.length, failed: report.checks.filter(c => !c.pass).length}
  save()
  console.log(report.summary)
  if (report.summary.failed) process.exitCode = 1
}).catch(error => { report.error = String(error.stack || error).slice(0,1700); save(); console.error(report.error); process.exitCode = 2 })

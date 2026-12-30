// EG_CHROME=<chrome-headless-shell> node scripts/verify-r404-resource-panel.mjs [--before]
import { execFileSync } from 'node:child_process'
import { relative, sep } from 'node:path'
import { offlineRenderer } from './fixtures/r404-offline-renderer.mjs'

const before = process.argv.includes('--before')
const baseline = '4ab46377b6a21b1189d08753b9d450dde9c20374'
const replaced = new Set()
const plugins = before ? [{
  name: 'previous-preview',
  setup(builder) {
    builder.onLoad({ filter: /[\\/](OutboundContextPreview\.tsx|outboundContextTranslations\.ts)$/ }, args => {
      const path = relative(process.cwd(), args.path).split(sep).join('/')
      if (!path.startsWith('src/renderer/src/')) throw new Error('Unexpected file')
      replaced.add(path)
      return { contents: execFileSync('git', ['show', baseline + ':' + path], { windowsHide: true, encoding: 'utf8' }),
        loader: path.endsWith('tsx') ? 'tsx' : 'ts' }
    })
  }
}] : []

const prompt = { kind: 'user_prompt', decision: 'included', label: 'HIDE-USER' }
const resource = (coverage, bytes, kind = 'project_resource') => ({
  kind, decision: 'included', label: 'HIDE-FILENAME', reason: 'HIDE-REASON', resourceId: 'HIDE-ID',
  bytes: 75023, promptCoverage: coverage, promptContentBytes: bytes
})
const metadata = resource('metadata', 0, 'project_resource_metadata')
const skipped = resource('omitted', 0)
const legacy = resource()
const denied = { ...legacy, decision: 'excluded', egressPolicy: 'deny' }
const results = []
const lifecycle = await offlineRenderer({ entry: 'scripts/verify-r404-resource-panel.jsx', plugins }, async ([page]) => {
  await page.waitForFunction(() => typeof window.inspectCoverage === 'function')
  const read = (lang, items, blocked) =>
    page.evaluate((...args) => window.inspectCoverage(...args), lang, [prompt, ...items], blocked)
  for (const lang of ['zh', 'en']) {
    const zh = lang === 'zh'
    const check = (name, value) => results.push({ name: lang + ' ' + name, ok: Boolean(value) })
    const local = (cn, en) => zh ? cn : en
    const identified = local('已识别 ', 'Identified · ')
    const resources = local('项目资料 × ', 'Project resources × ')
    const clipping = local('正文截短 1 项', 'Truncated · 1')
    const metadataOnly = local('仅元数据 1 项', 'Metadata only · 1')
    const bytes = local('资料正文 ', 'Resource text · ')
    const omitted = local('因长度限制未纳入 ', 'Omitted for length · ')
    const mix = await read(lang, [resource('full', 23), resource('partial', 412), metadata, skipped,
      { ...skipped, kind: 'project_resource_metadata' }, denied], true)
    check('identified omits unavailable sections', mix.text.includes(identified + 4))
    check('one metadata and two content sections', mix.text.includes(resources + 2) &&
      mix.text.includes(local('资料元数据 × 1', 'Resource metadata × 1')))
    check('denied stays separate', mix.text.includes(local('已排除 1 项', 'Excluded · 1')))
    check('exact body bytes', mix.coverage.includes(bytes + '435 B') && !mix.text.includes('75023'))
    check('clipped once', mix.coverage.includes(clipping))
    check('metadata once', mix.coverage.includes(metadataOnly))
    check('both omissions', mix.coverage.includes(omitted + 2))
    check('conservative policy', mix.policy.includes(local('全部候选资料', 'all candidate resources')))
    check('block remains visible', mix.blocked === 'true' && mix.text.includes(local('已阻止外发', 'Sending blocked')))
    check('independent scope warning', mix.text.includes(local('仅预览部分范围', 'Partial scope')))
    check('independent routing warning', mix.text.includes(local('跨厂商切换受限', 'Cross-provider failover restricted')))
    check('narrow text wraps', mix.width > 0 && mix.overflow <= 1)

    const empty = await read(lang, [skipped], false)
    check('omitted only', empty.coverage.includes(omitted + 1) && !empty.coverage.includes(bytes))
    check('no phantom group', !empty.text.includes(resources) && empty.text.includes(identified + 1))
    check('policy can permit', empty.blocked === 'false' && empty.policy.length > 0)
    const short = await read(lang, [resource('full', 3)], false)
    check('full body only', short.coverage === bytes + '3 B' && !short.policy)
    const link = await read(lang, [metadata], false)
    check('link carries no body', link.coverage.includes(metadataOnly) && link.coverage.includes(bytes + '0 B'))
    const old = await read(lang, [legacy, denied], false)
    check('no invented legacy total', !old.coverage && !old.policy && old.text.includes(resources + 1))
    const incomplete = await read(lang, [legacy, resource('partial', 1)], false)
    check('partial byte information', incomplete.coverage === clipping)
    const bad = await read(lang, [resource('partial', -2)], false)
    check('invalid bytes suppressed', bad.coverage === clipping)
    check('no private fields', [mix, empty, short, old, incomplete, bad, link].every(row => !row.html.includes('HIDE-')))
  }
})
if (before && replaced.size !== 2) throw new Error('Incomplete reference renderer')
const failures = results.filter(row => !row.ok).map(row => row.name)
console.log(JSON.stringify({ passed: results.length - failures.length, total: results.length, ...lifecycle, failures }))
if (failures.length) process.exitCode = 1

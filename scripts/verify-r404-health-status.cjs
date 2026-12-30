'use strict'
// Render the actual two React surfaces with a temporary Health profile and
// no window or network. Isolate unrelated sync, credentials and actions.
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { Module } = require('node:module')
const assert = require('node:assert/strict')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { transformSync } = require('esbuild')
const health = require('../src/main/providerHealth.ts')
const renderer = resolve(__dirname, '../src/renderer/src')
const folder = fs.mkdtempSync(join(tmpdir(), 'eg-provider-display-'))
const settings = { language: 'zh', driveMode: 'core', defaultProviderId: 'a', defaultModel: 'm',
  schedulerStrategy: 'balanced', budgetUsdPerSession: 0, budgetUsdPerMonth: 0, modelRoutingRules: [] }
const providers = ['a', 'b'].map(id => ({ id, name: 'Sample ' + id, models: ['m'], ready: true, hasToken: true,
  baseUrl: 'https://sample.invalid', keyCount: 1, budgetUsd: 0, probeSuccesses: 0 }))
const props = { providers, settings, activeSessions: [], history: [], engines: [], mcpProbeResults: [] }
const store = { useStore: select => select({ settings }), DRIVE_MODE_OPTIONS: [], STRATEGY_OPTIONS: [],
  modelOptionsForProvider: () => [] }

function component(file) {
  const full = join(renderer, file)
  const mod = new Module(full)
  mod.filename = full
  const real = Module.createRequire(full)
  mod.require = id => {
    if (id.endsWith('/store')) return store
    if (id.endsWith('/i18n')) return i18n
    if (id.endsWith('/ProviderHealthStorageNotice')) return notice
    if (id.endsWith('/design-system')) return { EGButton: () => null, EGCheck: () => null,
      EGInput: () => null, EGSelect: () => null, EGActionIcon: () => null }
    if (id.endsWith('/DisclosureSummary')) return { DisclosureSummary: 'summary' }
    if (id.startsWith('./ProviderProfile') || id.endsWith('/ProviderModelCapabilitySummary')) {
      return ({ children }) => children ?? null
    }
    return real(id)
  }
  mod._compile(transformSync(fs.readFileSync(full, 'utf8'), { format: 'cjs', loader: 'tsx',
    target: 'node22', jsx: 'automatic' }).code, full)
  return mod.exports
}
const i18n = component('i18n.ts')
const notice = component('components/ProviderHealthStorageNotice.tsx')
const pages = [component('components/settings/ProviderList.tsx').default, component('components/ControlCenter.tsx').default]
const cases = []
const check = (label, expression) => cases.push({ label, ok: !!expression })
const file = join(folder, 'provider-health.json')
const list = () => health.listHealth(() => ['a', 'a', 'b'])
const expect = {
  read: ['无法读取连接健康记录', 'Connection history could not be read'],
  changed: ['连接健康记录已在别处更改', 'Connection history changed elsewhere'],
  write: ['连接健康记录未确认保存', 'Saving connection history could not be confirmed']
}
function verify(issue) {
  const rows = list()
  for (const [i, page] of pages.entries()) {
    for (const [j, language] of ['zh','en'].entries()) {
      settings.language = language
      const prefix = [issue || 'clean', i, language].join('/')
      const markup = renderToStaticMarkup(React.createElement(page, { ...props, health: rows }))
      check(prefix + '/one per list', (markup.match(/data-health-history=/g) ?? []).length === (issue ? 1 : 0))
      check(prefix + '/no untrusted text', !markup.includes('PRIVATE-FIXTURE') && !markup.includes(folder))
      if (issue) {
        check(prefix + '/status', markup.includes('role="status" data-health-history="' + issue + '"'))
        check(prefix + '/correct locale', markup.includes(expect[issue][j]) && !markup.includes(expect[issue][1 - j]))
        check(prefix + '/specific', Object.keys(expect).every(key => key === issue || !markup.includes(expect[key][j])))
      }
      if (issue === 'read') check(prefix + '/no fabricated success', markup.includes(j ? 'not probed' : '未探测'))
    }
  }
}
health.configureProviderHealthDir(folder)
verify()
fs.writeFileSync(file, '{PRIVATE-FIXTURE')
health.configureProviderHealthDir(folder)
assert.deepEqual(list().map(row => row.providerId), ['a', 'b'])
assert.deepEqual(health.listHealth(), [])
verify('read')
fs.writeFileSync(file, '{"version":1,"providers":{}}')
health.configureProviderHealthDir(folder)
health.recordProbeSuccess('a', 2)
health.recordProbeFailure('b', '503')
fs.writeFileSync(file, '{"version":1,"providers":{"other":{}}}')
health.recordSuccess('a', 4)
verify('changed')
health.configureProviderHealthDir(folder)
const rename = fs.renameSync
try {
  fs.renameSync = (from, to) => {
    if (to === file) throw Object.assign(new Error('PRIVATE-FIXTURE'), {code:'ENOSPC',syscall:'rename'})
    return rename(from, to)
  }
  require('node:module').syncBuiltinESMExports()
  health.recordSuccess('a', 1)
  health.recordSuccess('b', 2)
} finally {
  fs.renameSync = rename
  require('node:module').syncBuiltinESMExports()
}
verify('write')
health.recordProbeSuccess('a', 10)
verify()
const failures = cases.filter(row => !row.ok).map(row => row.label)
console.log(JSON.stringify({ passed: cases.length - failures.length, total: cases.length, failures, surfaces: pages.length }))
if (failures.length) process.exitCode = 1

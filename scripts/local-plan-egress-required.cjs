// node scripts/local-plan-egress-required.cjs
// Render the real review, formatter and translation table. Only the store-backed
// language hook and disclosure icon are replaced. No app, network or profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { transformSync } = require('esbuild')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

function load(name, modules = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/src', name), 'utf8')
  const { code } = transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' })
  const mod = { exports: {} }
  new Function('module', 'require', code)(mod, key => {
    if (key === 'react/jsx-runtime') return require(key)
    assert(Object.hasOwn(modules, key), 'Unexpected review dependency ' + key)
    return modules[key]
  })
  return mod.exports
}

const { TASK_PLAN_TRANSLATIONS: labels } = load('i18n/taskPlanTranslations.ts')
let language = 'zh'
const Review = load('components/experience/TaskPlanReview.tsx', {
  '../../i18n': { useT: () => key => labels[key][language] },
  '../DisclosureSummary': { DisclosureSummary: 'summary' },
  './task-plan-egress': load('components/experience/task-plan-egress.ts')
}).default
const local = { providerId: '', routingScope: 'global', model: 'auto', taskStrategy: 'plan' }
const templates = [
  ['目标、必要资料与上游步骤结果', 'relevant materials'],
  ['目标、必要项目上下文与上游步骤结果', 'relevant project context'],
  ['当前目标要求、必要原成果与修改记录', 'revision history']
]
const custom = '仅限目标明确要求且已有授权的外部接收方与成果内容'
function review(line, patch = {}, source = 'genesis') {
  const plan = { source, objective: '用户原文 ' + line, digest: 'fixture-v1', riskLevel: 'low', estimatedCostUsd: null,
    dataEgress: [line, custom], expectedArtifacts: [], acceptanceCriteria: ['核验成果'],
    steps: [{ id: 'draft', title: '第一步', dataEgress: [line], expectedArtifacts: [], dependsOn: [], riskLevel: 'low' }] }
  const before = JSON.stringify(plan)
  const markup = renderToStaticMarkup(React.createElement(Review, { plan, meta: { ...local, ...patch } }))
  assert.equal(JSON.stringify(plan), before)
  assert(markup.includes(plan.objective) && markup.includes(custom))
  return ['data-task-plan-egress', 'data-task-plan-step-egress'].map(attr => {
    const text = markup.match(new RegExp('<p ' + attr + '[^>]*>(.*?)</p>'))?.[1]
    assert(text, attr)
    return text
  })
}

let passed = 0
for (const [scope, english] of templates) {
  const line = '已选 Provider：' + scope
  for (language of ['zh', 'en']) {
    for (const text of review(line)) {
      assert(!text.includes('已选 Provider'))
      const words = language === 'zh' ? ['接收方尚未确定', '本地规划未外发数据', scope]
        : ['No model provider has been selected', 'Local planning sent no data', english]
      assert(words.every(word => text.includes(word)))
    }
    passed++
  }
  language = 'zh'
  for (const patch of [{ providerId: 'bound' }, { providerId: undefined }, { routingScope: 'fixed' },
    { taskStrategy: 'execute' }, { model: 'fixed-model' }]) {
    assert(review(line, patch).every(text => text.includes(line) && !text.includes('未外发')))
    passed++
  }
  assert(review(line, {}, 'manual').every(text => text.includes(line)))
  const note = line + '，这是用户追加的限制'
  assert(review(note).every(text => text.includes(note)))
  passed += 2
}
console.log('PASS', passed, 'plan egress scenarios, overview and step details')

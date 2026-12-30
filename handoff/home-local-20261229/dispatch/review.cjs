// Run from the source root with node test-results/home-local-20261229/dispatch/review.cjs
const fs = require('node:fs')
const assert = require('node:assert/strict')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { transformSync } = require('esbuild')
function load(path, dependencies) {
  const src = fs.readFileSync('src/renderer/src/' + path, 'utf8')
  const { code } = transformSync(src, { format: 'cjs', loader: 'tsx', jsx: 'automatic' })
  const mod = { exports: {} }
  new Function('module', 'require', code)(mod, id => {
    if (id === 'react' || id === 'react/jsx-runtime') return require(id)
    assert(Object.hasOwn(dependencies, id), id)
    return dependencies[id]
  })
  return mod.exports
}
const labels = load('i18n/taskPlanTranslations.ts', {}).TASK_PLAN_TRANSLATIONS
let state
const ignore = () => null
const Workbench = load('components/experience/TaskPlanWorkbench.tsx', {
  '../../design-system': { EGActionIcon: ignore, EGButton: ({ variant, size, icon, ...props }) => React.createElement('button', props) },
  '../../store': { useStore: fn => fn(state) },
  '../../i18n': { useT: () => key => labels[key][state.settings.language] },
  '../../store/task-plan-sync': {},
  '../DisclosureChevron': { DisclosureChevron: ignore },
  '../workbench/TaskGoalBar': { default: ignore, __esModule: true },
  './TaskPlanReview': { default: ignore, __esModule: true },
  './TaskRequirementSummary': { default: ignore, __esModule: true },
  './TaskPlanEditor': { default: ignore, __esModule: true },
  './useTaskRequirements': { useTaskRequirements: () => ({ bound: true }) },
  './task-plan-form': { emptyPlanForm: () => ({}) },
  './requirement-revision-events': {}, './task-plan-navigation': {}, './task-plan-workbench.css': {}
}).default
const binding = { sessionId: 'fixture', workspaceId: 'personal', goalId: 'goal', workItemId: 'item' }
const currentVersion = { version: 1, digest: 'plan', binding, steps: [{}] }
const checks = []
for (const language of ['zh','en']) for (const origin of ['unbound','prepared','first-lock','connected']) {
  for (const approved of [false,true]) {
    if (approved && origin === 'prepared') continue
    const locked = origin === 'first-lock'
    const local = origin === 'unbound'
    const prepared = origin === 'prepared'
    const meta = { ...binding, id: binding.sessionId, taskStrategy: 'plan', status: 'idle',
      providerId: local || prepared ? '' : 'provider', model: local || prepared ? 'auto' : 'fixture-agent',
      modelChange: locked || prepared ? { from: { providerId: '' }, state: prepared ? 'prepared' : 'committed' } : undefined }
    const taskPlan = { sessionId: meta.id, currentVersion, approvalStatus: approved ? 'approved' : 'pending',
      ...(approved ? { approvedVersion: 1, approvedDigest: 'plan' } : {}) }
    state = { activeId: meta.id, settings: { language }, sessions: { fixture: { meta } },
      providers: [{ id: 'provider', name: 'Fixture' }], taskPlans: { fixture: taskPlan }, taskPlanBusy: {}, taskPlanErrors: {} }
    const html = renderToStaticMarkup(React.createElement(Workbench, {
      compact: true, sessionId: meta.id, strategy: 'plan', running: false
    }))
    assert.equal(html.includes('data-task-plan-approve-execute='), origin === 'connected' || locked && approved)
    assert.equal(html.includes('data-task-plan-connect='), local)
    assert.equal(html.includes('data-task-plan-approve='), !approved)
    assert.equal(html.includes('data-task-plan-revoke='), approved)
    assert.equal(html.includes('data-task-plan-recipient='), origin !== 'connected')
    if (local) assert(html.includes(language === 'zh' ? '锁定模型' : approved ? 'lock a model' : 'lock it'))
    if (locked) assert(html.includes('Fixture / fixture-agent'))
    if (prepared) assert.match(html, /data-task-plan-approve="true"[^>]*disabled/)
    checks.push([language, origin, taskPlan.approvalStatus])
  }
}
console.log(JSON.stringify({ status: 'passed', checks, generatedAt: new Date(),
  limitations: ['React server render of TaskPlanWorkbench with fixture state, stub children and plain button wrappers',
    'Visibility and disabled states only, no real pointer or keyboard events'] }, null, 2))

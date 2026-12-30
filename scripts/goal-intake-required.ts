import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { goalFormValues } from '../src/renderer/src/components/studio/goal-form'
import { readComposerDraft, writeComposerDraft } from '../src/renderer/src/store/composer-draft-persistence'

const root = process.cwd()
const source = (name: string) => readFileSync(resolve(root, 'src/renderer/src/components', name + '.tsx'), 'utf8')
const home = source('WelcomeView')
const projects = source('studio/ProjectGoals')
const forms = source('studio/ProjectGoalForm')
const starter = source('studio/GoalTaskStarter')

const checks: { id: string; status: 'passed' | 'failed'; detail?: string }[] = []
function check(id: string, predicate: boolean, detail: string): void {
  checks.push(predicate ? { id, status: 'passed' } : { id, status: 'failed', detail })
}

// The conversation opens one project dialog. Direct prompts do not require a project.
check('shared-natural-language-starter', home.includes('data-open-goals') && home.includes('<ProjectGoals') &&
  home.includes('initialObjective={text}') && projects.includes('<GoalTaskStarter') &&
  projects.includes('initialObjective={initialObjective}') && starter.includes('data-goal-task-objective'),
  'Home must pass its text to the selected project starter')
check('optional-project-context', home.includes('<WelcomeComposer') &&
  home.includes('input.startSessionWithPrompt(options, prompt, isCurrent)') &&
  home.includes('startWelcomeLocalPlan(prompt, isCurrent)') && home.includes('const isCurrent = input.captureOrigin()') &&
  projects.includes('data-goal-project') && projects.includes('projectId={projectId}') && !home.includes('createProjectWorkspace('),
  'Keep the independent Home submission path and the project selector')
check('optional-template', starter.includes('<details') && starter.includes('data-goal-task-options') &&
  starter.includes('data-goal-task-template') && starter.includes('value="auto"') && starter.includes('value="product-launch"'),
  'A template is optional and configurable')
check('durable-draft', starter.includes('readComposerDraft') && starter.includes('writeComposerDraft') &&
  starter.includes('project-goal:') && projects.includes('key={projectId}') && !starter.includes('clearWelcomeDraft('),
  'Use distinct project drafts and preserve Home text')
check('project-create-goal-action', projects.includes('data-goal-action="create"') && projects.includes("setPage('new')") &&
  projects.includes('listProjectWorkspaces(') && projects.includes('listProjectGoals('),
  'The selected project must expose an action to create a goal')
check('empty-project-fallback', projects.includes('data-studio-action="create-project"') &&
  projects.includes("setPage('project')") && projects.includes('api.createProjectWorkspaceWithTemplate(') && projects.includes('!projectId'),
  'An empty project list must offer project creation')
check('goal-navigation-focus', projects.includes('<ProjectGoalForm') && projects.includes("page === 'new'") &&
  projects.includes('generation.current') && forms.includes('autoFocus') && forms.includes('data-studio-form'),
  'Maintain the requested form and prevent delayed loads from redirecting edits')
check('existing-create-action', projects.includes('api.createProjectGoal({ projectId, ...input })') &&
  projects.includes('api.updateProjectGoal(') && projects.includes('expectedRevision: page.revision') &&
  forms.includes('goalFormValues(new FormData('), 'Use the project goal API and check the revision when editing')
check('plan-before-execution', starter.includes('prepareProjectGoalTask(') && starter.includes("mode: 'plan'") &&
  starter.includes('requestTaskPlanNavigation(') && starter.includes('client.acknowledge(') &&
  !starter.includes('dispatchApprovedTaskPlan(') && !starter.includes('startProjectGoalTask('),
  'Creating a plan must open the selected session for review without dispatch')

const data = new FormData()
for (const [name, value] of Object.entries({
  title: '项目月报', objective: '只整理已核对的证据。', constraints: '不外发\n保留原始文字',
  acceptance: '保留来源, 日期和责任人\n标记缺口', deliverables: '报告, 完整版\n复核清单',
  risk: 'high', forbidden: '禁止上传', 'budget-amount': '0', 'budget-runs': '3', 'budget-currency': 'usd'
})) data.set(name, value)
const { contract } = goalFormValues(data)
for (const [field, preserved] of Object.entries({
  objective: contract.objective === data.get('objective'),
  constraints: isDeepStrictEqual(contract.constraints?.slice(0, 2), ['不外发', '保留原始文字']),
  acceptance: isDeepStrictEqual(contract.acceptance?.map(row => row.criterion), ['保留来源, 日期和责任人', '标记缺口']),
  deliverables: isDeepStrictEqual(contract.constraints?.slice(2), ['交付物：报告, 完整版', '交付物：复核清单'])
})) {
  check('goal-field-' + field, preserved && (forms.includes('data-goal-field="' + field + '"') ||
    forms.includes("many('" + field + "'")), 'Missing or lossy goal field ' + field)
}
check('deliverables-preserved', isDeepStrictEqual(contract.constraints, [
  '不外发', '保留原始文字', '交付物：报告, 完整版', '交付物：复核清单'
]), 'Deliverables must use the existing project contract without splitting prose at commas')
check('goal-budget-and-risk', contract.budget?.amount === 0 && contract.budget.currency === 'USD' &&
  contract.budget.maxRuns === 3 && contract.riskLevel === 'high' && contract.forbiddenActions?.[0] === '禁止上传',
  'Preserve zero cost, limits, risk and forbidden actions')

const values = new Map<string, string>()
const local: Storage = {
  get length() { return values.size },
  key: i => Array.from(values.keys())[i] ?? null,
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => { values.set(key, value) },
  removeItem: key => { values.delete(key) }, clear: () => values.clear()
}
writeComposerDraft(local, 'project-goal:A', 'A')
writeComposerDraft(local, 'project-goal:B', 'B')
writeComposerDraft(local, 'project-goal:A', '')
check('draft-isolation', !readComposerDraft(local, 'project-goal:A') && readComposerDraft(local, 'project-goal:B') === 'B',
  'Clearing one project draft must preserve other projects')

const failed = checks.filter(item => item.status === 'failed')
const report = {
  schemaVersion: 1,
  contract: 'Home and project goals, form values and draft isolation',
  status: failed.length ? 'failed' : 'passed',
  checks,
  summary: `${checks.length - failed.length}/${checks.length} checks passed`,
  coverage: {
    verified: ['Home and project source wiring', 'Goal form conversion', 'Composer storage round trip with synthetic inputs'],
    explicitlyNotVerified: ['Electron click path', 'Provider calls', 'execution or approval']
  },
  generatedAt: new Date().toISOString()
}
const output = resolve(root, 'test-results/goal-intake/latest.json')
mkdirSync(resolve(output, '..'), { recursive: true })
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify({ ...report, reportPath: output }, null, 2))
if (failed.length) process.exitCode = 1

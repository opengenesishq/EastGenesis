/** Disposable Electron journeys. Every mutation is a UI interaction, IPC is used for readback only. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

export function seedPlanFixture(repoRoot, userData, fixture) {
  const script = fixture === 'plan-confirmation' ? 'plan-confirmation' : 'runs-review'
  const child = spawnSync(process.execPath,
    ['--import', 'tsx', path.join(repoRoot, 'scripts', script + '-fixture-runtime.ts'), userData],
    { cwd: repoRoot, encoding: 'utf8', windowsHide: true, timeout: 45_000 })
  if (child.error) throw child.error
  assert.equal(child.status, 0, 'Disposable fixture unavailable. ' + child.stderr.slice(0, 500))
  const seed = JSON.parse(child.stdout)
  assert.equal(seed.status, 'passed')
  assert.equal(seed.kind, 'caogen.' + script + '-ui-fixture')
  assert.equal(seed.providerCalls, false)
  assert.ok(seed.projectId && seed.runId)
  return seed
}

const visible = (page, selector) => page.waitForSelector(selector, { visible: true, timeout: 15_000 })
const hidden = (page, selector) => page.waitForSelector(selector, { hidden: true, timeout: 15_000 })
async function click(page, selector, evidence) {
  if (!await page.evaluate(() => document.hasFocus())) await page.bringToFront()
  // Focusing a second Electron window refreshes its plan and can briefly
  // disable controls. Wait for an unobstructed stable target, then click once.
  const point = await page.waitForFunction(async (selector, observe) => {
    const node = document.querySelector(selector)
    const ready = () => node?.isConnected && !node.matches(':disabled, [aria-disabled="true"]')
    if (!ready()) return false
    node.scrollIntoView({ block: observe ? 'center' : 'nearest', inline: 'nearest', behavior: 'instant' })
    const box = node.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    for (let i = 0; i < (observe ? 3 : 1); i++) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const next = node.getBoundingClientRect()
      if (!ready() || x !== next.left + next.width / 2 || y !== next.top + next.height / 2 ||
          !node.contains(document.elementFromPoint(x, y))) return false
    }
    const events = []
    if (observe) for (const type of ['pointerdown', 'click']) {
      document.addEventListener(type, event => events.push({
        type, trusted: event.isTrusted, hit: event.composedPath().includes(node), enabled: !node.disabled
      }), { once: true, capture: true })
    }
    return { x, y, events }
  }, { timeout: 15_000 }, selector, !!evidence)
  const { x, y } = await point.jsonValue()
  try {
    await page.mouse.click(x, y)
    if (evidence) {
      const { events } = await point.jsonValue()
      evidence.push({ selector, x, y, events })
      assert.deepEqual(events.map(event => event.type), ['pointerdown', 'click'], selector)
      assert.ok(events.every(event => event.trusted && event.hit && event.enabled), selector)
    }
  } finally {
    await point.dispose()
  }
}
async function replace(page, selector, value) {
  await click(page, selector)
  await page.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control')
  await page.keyboard.press('a')
  await page.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control')
  await page.keyboard.press('Backspace')
  await page.keyboard.type(value)
  assert.equal(await page.$eval(selector, node => node.value), value)
}
const planSelector = id => '[data-task-plan-session="' + id + '"]'
const status = (id, state) => planSelector(id) + '[data-task-plan-status="' + state + '"]'
const read = (page, id) => page.evaluate(id => window.agentDesk.getTaskPlan(id), id)
async function openMenuAction(page, action) {
  await click(page, '.header-more > button')
  await click(page, '[data-header-action="' + action + '"]')
}

export async function verifyPlanFixture({ page, browser, seed, fixture, report, outputPath }) {
  const errors = []
  const observe = win => win.on('pageerror', reason => errors.push(reason.message))
  observe(page)
  const shot = async (name, win = page) => {
    const file = outputPath.replace(/\.json$/i, '') + '-' + name + '.png'
    mkdirSync(path.dirname(file), { recursive: true })
    await win.screenshot({ path: file })
    report.screenshots.push(path.basename(file))
  }
  report.fixture = (fixture === 'plan-confirmation' ? 'plan-confirmation' : 'runs-review') + '-canonical-local'
  report.clicks = []
  report.screenshots = []
  report.pageErrors = errors
  const record = (name, details) => report.clicks.push({ name, ...details })
  try {
    report.providerCount = await page.evaluate(async () => (await window.agentDesk.listProviders()).length)
    assert.equal(report.providerCount, 0, 'The local test profile must have no configured providers')
    const ctx = { page, browser, seed, report, observe, shot, record }
    if (fixture === 'plan-confirmation') await confirmPlan(ctx)
    else if (fixture === 'mission-compile') await compileMission(ctx)
    else if (fixture === 'run-detail-delivery') await openRecovery(ctx)
    else throw new Error('Unhandled UI fixture ' + fixture)
    assert.deepEqual(errors, [])
  } catch (error) {
    await shot('failed').catch(() => {})
    report.visibleErrors = await page.$$eval('[role="alert"]', nodes =>
      nodes.filter(node => node.offsetWidth).map(node => node.textContent.slice(0, 300))).catch(() => [])
    throw error
  }
}

async function confirmPlan({ page, browser, seed, report, observe, shot, record }) {
  const { sessionId, runId, workItemId, projectId, goalId } = seed
  assert.ok(sessionId && seed.snapshotId)
  await click(page, '[data-sidebar-action="recovery-center"]')
  const recovery = '.task-recovery-row .task-recovery-actions button:first-child'
  await visible(page, recovery)
  assert.equal((await page.$$(recovery)).length, 1)
  await click(page, recovery)
  const pending = status(sessionId, 'pending')
  await visible(page, pending)
  if (await page.$('.task-recovery-drawer-close')) await click(page, '.task-recovery-drawer-close')
  await hidden(page, '.task-recovery-drawer-close')
  const toggle = pending + ' .task-plan-summary .task-plan-toggle'
  await click(page, toggle + '[aria-expanded="true"]')
  await hidden(page, pending + ' [data-task-plan-review]')
  await openMenuAction(page, 'execution')
  // Resolving the goal revision rebinds the budget above the Run, moving its actions.
  // Wait for the bound figures before measuring. Do not replay missed clicks.
  const execution = '[data-task-execution-session="' + sessionId + '"]'
  await page.waitForFunction(selector =>
    document.querySelector(selector + ' .goal-continuation-panel > p')?.textContent.includes('验证 Run 入口'),
  { timeout: 15_000 }, execution)
  const budget = execution + ' [data-task-budget-session="' + sessionId + '"]'
  await visible(page, budget + ' [data-budget-field="remaining"]')
  await visible(page, budget + ' button[aria-busy="false"]')
  report.pointerEvents = []
  const run = '[data-task-execution-session="' + sessionId + '"] [data-run-id="' + runId + '"]'
  await click(page, run + ' [data-run-open-plan]', report.pointerEvents)
  await visible(page, pending + ' [data-task-plan-review]')
  const first = await read(page, sessionId)
  assert.equal(first.approvalStatus, 'pending')
  const { binding, digest, version } = first.currentVersion
  assert.equal(binding.sessionId, sessionId)
  assert.equal(binding.workspaceId, projectId)
  assert.equal(binding.workItemId, workItemId)
  assert.equal(binding.goalId, goalId)
  record('Run opens pending TaskPlan', { sessionId, runId, version })
  await shot('run-to-plan')

  const existing = new Set(browser.targets())
  const [opened] = await Promise.all([
    browser.waitForTarget(target => !existing.has(target) && target.type() === 'page', { timeout: 15_000 }),
    openMenuAction(page, 'task-window')
  ])
  const task = await opened.page()
  assert.ok(task && task !== page)
  observe(task)
  await visible(task, '[data-task-window-session="' + sessionId + '"] ' + pending + ' [data-task-plan-review]')
  await page.bringToFront()
  await click(page, pending + ' .task-plan-status')
  await click(page, pending + ' [data-task-plan-approve]', report.pointerEvents)
  const approved = status(sessionId, 'approved')
  await visible(page, approved)
  await visible(task, approved + ' [data-task-plan-revoke]')
  const result = await read(task, sessionId)
  assert.equal(result.approvalStatus, 'approved')
  assert.equal(result.approvedVersion, version)
  assert.equal(result.approvedDigest, digest)
  record('TaskPlan approve', { sessionId, version, from: 'main', observed: 'task-window' })
  await shot('approved-in-task', task)
  await task.bringToFront()
  await click(task, approved + ' .task-plan-status')
  await click(task, approved + ' [data-task-plan-revoke]', report.pointerEvents)
  await visible(task, pending + ' [data-task-plan-approve]')
  await visible(page, pending + ' [data-task-plan-approve]')
  const revoked = await read(page, sessionId)
  assert.equal(revoked.approvalStatus, 'pending')
  assert.equal(revoked.currentVersion.digest, digest)
  const events = revoked.approvalEvents.slice(first.approvalEvents.length)
  assert.deepEqual(events.map(item => item.kind), ['approved', 'revoked'])
  assert.ok(events.every(item => item.sessionId === sessionId && item.version === version && item.digest === digest))
  record('TaskPlan revoke', { sessionId, version, from: 'task-window', observed: 'main' })
  report.planConfirmation = { sessionId, runId, version, status: revoked.approvalStatus, events: events.map(e => e.kind) }
  await shot('revoked-in-main')
}

async function compileMission({ page, seed, report, shot, record }) {
  const { projectId } = seed
  const openGoal = async () => {
    await click(page, '[data-open-goals]')
    await click(page, '[data-project-goals="' + projectId + '"] [data-goal-task-starter] > summary')
  }
  const home = '.welcome-composer-input'
  const homeText = 'Keep the original Home draft.'
  const target = '[data-goal-task-objective]'
  const objective = '本地产品发布准备清单，验证功能并给出测试与说明。'
  await replace(page, home, homeText)
  await openGoal()
  assert.equal(await page.$eval(target, node => node.value), homeText)
  await replace(page, target, objective)
  await click(page, '[data-goal-task-options] > summary')
  await page.select('[data-goal-task-template]', 'product-launch')
  await page.keyboard.press('Escape')
  await hidden(page, '[data-project-goals]')
  await openGoal()
  assert.equal(await page.$eval(target, node => node.value), objective)
  assert.equal(await page.$eval('[data-goal-task-template]', node => node.value), 'product-launch')
  await click(page, '[data-goal-task-submit]')
  await hidden(page, '[data-project-goals]')
  await visible(page, '[data-task-plan-status="pending"] [data-task-plan-review]')
  const selected = () => page.$eval('[data-task-plan-session]', node => node.dataset.taskPlanSession)
  const sessionId = await selected()
  const first = await read(page, sessionId)
  const original = first.currentVersion
  assert.equal(first.approvalStatus, 'pending')
  assert.equal(original.source, 'genesis')
  assert.equal(original.binding.workspaceId, projectId)
  assert.equal(original.binding.sessionId, sessionId)
  assert.equal(original.objective, objective)
  assert.equal(original.steps.length, 4)
  assert.equal(original.steps.flatMap(step => step.dependsOn).length, 4)
  const stepRows = '[data-task-plan-review] > ol > li'
  const rows = await page.$$eval(stepRows, nodes => nodes.map(node => ({
    heading: node.querySelector('summary').textContent, full: node.textContent
  })))
  assert.equal(rows.length, original.steps.length)
  for (const [index, step] of original.steps.entries()) {
    assert.ok(rows[index].heading.includes(step.description.split('。目标：')[0]))
    assert.ok(!rows[index].heading.includes(objective))
    assert.ok(rows[index].full.includes(step.title))
  }
  record('Goal starter opens compiled Mission plan', { sessionId, versionId: original.id })
  await visible(page, status(sessionId, 'pending') + ' [data-task-plan-edit]:not(:disabled)')
  await shot('compiled-plan')

  const criteria = '[data-task-plan-acceptance]'
  await visible(page, criteria + ':not([open]) > summary')
  await click(page, criteria + ' > summary')
  await visible(page, criteria + '[open] li')
  assert.deepEqual(await page.$$eval(criteria + ' li', nodes => nodes.map(node => node.textContent)), original.acceptanceCriteria)
  await click(page, criteria + ' > summary')
  // Closed native details may retain cached child geometry in Chromium.
  await visible(page, criteria + ':not([open]) > summary')
  assert.equal(await page.$eval(criteria, node => getComputedStyle(node, '::details-content').contentVisibility), 'hidden')
  await click(page, '[data-task-plan-edit]')
  const title = '核验本地发布需求及约束'
  const reason = '核实第一步范围，保留原分工与验收。'
  await replace(page, '[data-task-plan-step-title="0"]', title)
  await replace(page, '[data-task-plan-change-reason]', reason)
  await click(page, '[data-task-plan-save]')
  await visible(page, status(sessionId, 'pending') + ' [data-task-plan-approve]:not(:disabled)')
  const edited = await read(page, sessionId)
  const current = edited.currentVersion
  assert.notEqual(current.id, original.id)
  assert.equal(current.version, original.version + 1)
  assert.equal(current.changeReason, reason)
  assert.equal(current.steps[0].title, title)
  assert.deepEqual(current.binding, original.binding)
  assert.deepEqual(current.acceptanceCriteria, original.acceptanceCriteria)
  const assignment = ({ id, role, workItemType, acceptanceSpec, dependsOn }) =>
    ({ id, role, workItemType, acceptanceSpec, dependsOn })
  assert.deepEqual(current.steps.map(assignment), original.steps.map(assignment))
  await click(page, '[data-task-plan-approve]')
  await visible(page, status(sessionId, 'approved') + ' [data-task-plan-projection="canonical"]')
  const result = await read(page, sessionId)
  assert.equal(result.approvalStatus, 'approved')
  assert.equal(result.approvedVersion, current.version)
  assert.equal(result.currentVersion.id, current.id)
  assert.equal(result.approvedDigest, current.digest)
  assert.equal(await page.$eval(stepRows + ' summary', node => node.textContent), title)
  assert.equal(result.projection.mode, 'canonical')
  assert.equal(result.projection.steps.length, 4)
  const items = await page.evaluate(id => window.agentDesk.listProjectWorkItems(id, { includeArchived: true }), projectId)
  const children = items.filter(item => item.parentId === current.binding.workItemId)
  assert.equal(children.length, 4)
  assert.deepEqual(children.map(item => item.role).sort(), ['build', 'document', 'research', 'verify'])
  const mapped = new Map(result.projection.steps.map(item => [item.stepId, item.workItemId]))
  for (const step of current.steps) {
    const item = children.find(child => child.id === mapped.get(step.id))
    assert.ok(item && item.goalId === current.binding.goalId && item.projectId === projectId)
    assert.equal(item.status, 'backlog')
    assert.equal(item.role, step.role)
    assert.equal(item.type, step.workItemType)
    assert.deepEqual(item.acceptanceSpec, step.acceptanceSpec)
    assert.deepEqual(item.dependencyIds.slice().sort(), step.dependsOn.map(id => mapped.get(id)).sort())
  }
  record('Mission plan approval projects four WorkItems', { sessionId, versionId: current.id })
  await shot('approved-mission')
  await click(page, '.sidebar-new')
  await visible(page, home)
  assert.equal(await page.$eval(home, node => node.value), homeText)
  await openGoal()
  assert.equal(await page.$eval(target, node => node.value), homeText)
  assert.equal(await page.$eval('[data-goal-task-template]', node => node.value), 'auto')
  await page.keyboard.press('Escape')
  await hidden(page, '[data-project-goals]')
  await click(page, '[data-session-id="' + sessionId + '"] .session-card-open')
  await visible(page, status(sessionId, 'approved'))
  const continuedSessionId = await selected()
  assert.equal(continuedSessionId, sessionId)
  assert.equal((await read(page, sessionId)).currentVersion.id, current.id)
  report.missionCompilation = {
    sessionId, continuedSessionId, versionId: result.currentVersion.id, originalVersionId: original.id,
    editedVersionId: current.id, approvalStatus: result.approvalStatus, projection: result.projection,
    roles: children.map(item => item.role), dependencyCount: children.flatMap(item => item.dependencyIds).length,
    projectDraftRestored: true, homeDraftPreserved: true
  }
}

async function openRecovery({ page, seed, report, shot, record }) {
  const { recoveryRunId: runId, recoveryWorkItemId: workItemId, projectId, goalId } = seed
  const initial = await page.evaluate(async id => (await window.agentDesk.listTaskSnapshots())
    .filter(item => item.run?.id === id).map(item => ({
      sessionId: item.sessionId, workItemId: item.meta.workItemId, status: item.run.status
    })), runId)
  assert.equal(initial.length, 1)
  const { sessionId } = initial[0]
  assert.ok(sessionId && initial[0].workItemId === workItemId && initial[0].status === 'failed')
  const session = () => page.evaluate(async id => (await window.agentDesk.listSessions())
    .find(meta => meta.id === id), sessionId)
  assert.ok(!await session())
  await click(page, '[data-sidebar-action="recovery-center"]')
  await click(page, '[data-work-inbox-item="' + workItemId + '"] [data-work-inbox-open-run]')
  const run = '[data-recovery-work-item="' + workItemId + '"] [data-run-id="' + runId + '"]'
  await visible(page, run + '[data-run-status="failed"]')
  record('Work Inbox row opens Run detail', { sessionId, runId, workItemId, surface: 'recovery-center' })
  await click(page, run + ' button[data-run-detail-section="acceptance"]')
  await visible(page, run + '[data-run-section="acceptance"] [data-acceptance-gate-status="failed"]')
  assert.ok(!await session(), 'Reviewing a failed run must not resume execution')
  assert.ok(!await page.$(run + ' [data-run-open-delivery]'))
  record('Run detail opens Acceptance', { sessionId, runId, status: 'failed', resumed: false })
  await shot('failed-acceptance')
  await click(page, run + ' button[data-run-detail-section="recovery"]')
  await click(page, run + '[data-run-section="recovery"] [data-run-recover]')
  await visible(page, run + ' [data-run-recovery-result="completed"]')
  await visible(page, run + ' [data-recovery-receipt="processed"]')
  assert.ok(!await page.$(run + ' [data-run-recover]'))
  const restored = await session()
  assert.ok(restored && restored.workspaceId === projectId && restored.goalId === goalId && restored.workItemId === workItemId)
  const currentRunId = await page.$eval('[data-recovery-source="' + runId + '"]', el => el.dataset.recoveryCurrent)
  const after = await page.evaluate(scope => window.agentDesk.listWorkflowLedger(scope), { projectId, goalId, workItemId })
  assert.equal(after.workItems.items.find(item => item.id === workItemId)?.currentRunId, currentRunId)
  assert.ok(after.runs.items.some(item => item.id === currentRunId && item.sessionId === sessionId))
  record('Run detail recovery completed', { sessionId, runId, currentRunId, sessionStatus: restored.status, scope: 'session recovery receipt' })
  await shot('session-restored')
  await click(page, run + ' button[data-run-detail-section="acceptance"]')
  await visible(page, run + ' [data-acceptance-gate-status="failed"]')
  await click(page, run + ' [data-run-open-delivery]')
  await visible(page, '[data-studio-result-session="' + sessionId + '"][data-studio-result-state="ready"]')
  const actual = await page.evaluate(id => window.agentDesk.getStudioResultSnapshot(id), sessionId)
  assert.equal(actual.state, 'ready')
  assert.deepEqual(actual.scope, { sessionId, level: 'work_item', workspaceId: projectId, goalId, workItemId })
  assert.ok(actual.acceptances.some(item => item.workItemId === workItemId && item.status === 'failed'))
  record('Run detail opens delivery', { sessionId, runId, workItemId })
  report.recovery = { runId, currentRunId, workItemId, sessionId, status: restored.status, acceptance: 'failed',
    executionCompleted: false, note: 'The local session reopened. The fixture still has no Provider and retains failed acceptance.' }
  await shot('delivery')
}

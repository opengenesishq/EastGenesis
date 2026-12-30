'use strict'
// node --import tsx scripts/verify-r404-extensions.cjs
// Run the same assertions on a prior tree by copying both verify-r404-extensions*.cjs files.
const { join } = require('node:path')
const {
  assert, home, reset, close, calls, state, project, skill, server, update, team, input, discover,
  build, execute, direct, freeze, tool, effect, coldEffect, isEffectTarget, scanMigration, write, SkillManager
} = require('./verify-r404-extensions-fixture.cjs')
const tests = []
const check = (name, fn) => tests.push({ name, fn })
const actions = () => calls.map(call => call.name).filter(name => ['peekFlag', 'setFlag'].includes(name))
const disabled = root => update(root, 'mcp', false)
const selected = (root, marker) => {
  skill(root, marker)
  update(root, 'skill', true, true)
  const chosen = new SkillManager({ projectRoot: root }).list().find(item => item.name === team)
  assert(chosen)
  return chosen
}
function rejected(reply, expectedActions = []) {
  assert.deepEqual(actions(), expectedActions)
  assert.equal(reply.ok, false, reply.output)
  assert.doesNotMatch(reply.output, /excluded-local-value/)
}
function once(name, fn, ordinal = 1) {
  state.during = async current => {
    if (current === name && --ordinal === 0) await fn()
  }
}
check('hook-preview-only', () => {
  const root = project()
  write(join(home, '.codex', 'config.toml'), 'notify = ["fixture-never-run", "fixture-argument"]\n')
  const hook = scanMigration(root, home).assets.find(item => item.kind === 'hook')
  assert(hook)
  assert.equal(hook.risk, 'blocked')
  assert.equal(hook.importable, false)
  assert.equal(hook.recommended, false)
  assert.doesNotMatch(JSON.stringify(hook), /fixture-never-run|fixture-argument/)
  assert.deepEqual(calls, [])
})

check('skill-approval-name-id-and-confirmation', async () => {
  const root = project()
  skill(root, 'onlyA')
  const manager = new SkillManager({ projectRoot: root })
  assert.equal(manager.list().some(item => item.name === team), false)
  assert(manager.diagnosticsView().some(entry => entry.code === 'authorization_blocked'))
  const entry = selected(root, 'onlyA')
  const listed = await tool('list_skills', { query: 'batch' }, root)
  assert(JSON.parse(listed.output).skills.some(item => item.id === entry.id))
  const loaded = await tool('load_skill', { id: team.toUpperCase() }, root)
  assert(loaded.ok && loaded.output.includes('onlyA'))
  const preview = await tool('run_skill', { id: entry.id }, root)
  assert(!preview.ok && JSON.parse(preview.output).requiresConfirmation)
  const plan = await tool('run_skill', { id: entry.id, confirmed: true, parameters: { flag: true } }, root)
  assert.equal(JSON.parse(plan.output).executionPlan.id, entry.id)
  assert.deepEqual(JSON.parse(plan.output).executionPlan.parameters, { flag: true })
  const builtin = manager.list().find(item => item.scope === 'builtin')
  assert((await tool('load_skill', { id: builtin.id }, root)).ok)
})
for (const action of ['load_skill', 'run_skill']) {
  check('skill-wrong-workspace-' + action, async () => {
    const a = project(), b = project()
    const old = selected(a, 'onlyA')
    selected(b, 'onlyB')
    const reply = await tool(action, { id: old.id, confirmed: true }, b)
    assert.equal(reply.ok, false)
    assert.match(reply.output, /list_skills/)
    assert.doesNotMatch(reply.output, /onlyA|onlyB/)
  })
}
check('skill-disabled-no-builtin-substitution', async () => {
  const root = project()
  skill(root, 'onlyA', 'alpha', 'Dockerfile')
  update(root, 'skill', true, true)
  const manager = new SkillManager({ projectRoot: root })
  const old = manager.list().find(entry => entry.scope === 'project')
  update(root, 'skill', false)
  assert.throws(() => manager.authorize(old))
  const reply = await tool('run_skill', { id: old.id, confirmed: true }, root)
  assert.equal(reply.ok, false)
  assert.match(reply.output, /list_skills/)
})
check('skill-duplicate-name-requires-id', async () => {
  const root = project()
  const entry = selected(root, 'onlyA')
  skill(root, 'other', 'beta')
  update(root, 'skill', true, true, 'beta')
  const ambiguous = await tool('load_skill', { id: team }, root)
  assert(!ambiguous.ok && /list_skills/.test(ambiguous.output))
  const exact = await tool('load_skill', { id: entry.id }, root)
  assert(exact.ok && exact.output.includes('onlyA') && !exact.output.includes('other'))
})
check('skill-source-edited-reapprove', async () => {
  const root = project()
  const entry = selected(root, 'v1')
  const stale = new SkillManager({ projectRoot: root })
  skill(root, 'v2')
  assert.throws(() => stale.authorize(entry))
  assert(!(await tool('load_skill', { id: entry.id }, root)).ok)
  update(root, 'skill', true, true)
  assert.throws(() => stale.authorize(entry))
  const result = await tool('load_skill', { id: entry.id }, root)
  assert(result.ok && result.output.includes('v2'))
})
check('learning-skill-expiration-removes-old-plan', async () => {
  const root = project()
  const learningRoot = join(home, 'learning')
  const learning = require('../src/main/learning/learning-lifecycle.ts')
  const { createTrustedUserLearningDecision } = require('../src/main/learning/learning-security.ts')
  const deadline = Date.now() + 3600000
  const draft = await learning.createLearningDraft(root, learningRoot, {
    kind: 'skill', source: 'fixture', expiresAt: new Date(deadline).toISOString(),
    payload: {
      type: 'skill', name: 'Dockerfile', description: 'fixture', relativePath: 'fixture/SKILL.md',
      markdown: '---\nname: Dockerfile\ndescription: fixture\n---\n# Dockerfile\n\n## Steps\n- temporary-plan'
    }
  })
  await learning.approveLearningDraft(root, learningRoot, draft.id, createTrustedUserLearningDecision('extensions-fixture'))
  const manager = new SkillManager({ projectRoot: root })
  const before = manager.list().find(entry => entry.scope === 'project')
  assert(before?.body.includes('temporary-plan'))
  await learning.expireDueLearningRecords(root, learningRoot, deadline + 1)
  assert.equal((await learning.getLearningRecord(root, learningRoot, draft.id)).status, 'expired')
  assert(!manager.list().some(entry => entry.id === before.id))
  const reply = await tool('run_skill', { id: before.id, confirmed: true }, root)
  assert(!reply.ok && /list_skills/.test(reply.output))
  assert.doesNotMatch(reply.output, /temporary-plan/)
})
check('mcp-unapproved-disabled-or-unregistered', async () => {
  const root = project()
  rejected(await discover(root, { serverId: 'missing' }))
  disabled(root)
  rejected(await direct(root))
  rejected(await discover(root))
  server(root, input.serverId, 'stdio', 'changed')
  rejected(await discover(root))
  assert.deepEqual(calls, [])
})
check('mcp-cross-project-cache-no-eviction', async () => {
  const a = project(), b = project()
  const target = await freeze(a)
  await freeze(b)
  assert.deepEqual(build(a), target)
  assert((await execute(a, target)).ok)
  assert.deepEqual(actions(), ['peekFlag', 'setFlag'])
})
check('mcp-wrong-project-no-transport', async () => {
  const a = project(), b = project()
  const target = await freeze(a)
  await freeze(b)
  rejected(await execute(b, target))
  assert.deepEqual(calls, [])
})
const globalInput = { ...input, serverId: 'global-demo' }
function sharedServer() {
  server(home, globalInput.serverId)
  update(home, 'mcp', true, true)
}
check('global-server-project-discovery-required', async () => {
  const a = project(), b = project()
  sharedServer()
  await freeze(a, globalInput)
  assert.throws(() => build(b, globalInput), /mcp_discover/)
})
check('global-server-old-intent-in-other-project', async () => {
  const a = project(), b = project()
  sharedServer()
  const old = await freeze(a, globalInput)
  const fresh = await freeze(b, globalInput)
  rejected(await execute(b, old, globalInput))
  assert.deepEqual(calls, [])
  assert((await execute(b, fresh, globalInput)).ok)
})
for (const change of ['reenable', 'reapprove', 'edit', 'disconnect']) {
  check('mcp-stale-' + change, async () => {
    const root = project()
    if (change === 'disconnect') state.connection = 'connection-1'
    const old = await freeze(root)
    if (change === 'reenable') { disabled(root); update(root, 'mcp', true) }
    if (change === 'reapprove') update(root, 'mcp', undefined, true)
    if (change === 'edit') {
      server(root, input.serverId, 'stdio', 'v2')
      rejected(await discover(root))
      update(root, 'mcp', true, true)
    }
    if (change === 'disconnect') state.connection = undefined
    assert.throws(() => build(root))
    const fresh = await freeze(root)
    rejected(await execute(root, old))
    assert.deepEqual(calls, [])
    assert((await execute(root, fresh)).ok)
    assert.deepEqual(actions(), ['peekFlag', 'setFlag'])
  })
}
check('mcp-cold-restart-read-only-reconciliation', async () => {
  const root = project()
  const target = await freeze(root)
  const cold = coldEffect()
  assert.throws(() => cold.buildMcpEffectTarget(input, root), /mcp_discover/)
  state.value = true
  const observed = await cold.reconcileMcpEffectTarget(target)
  assert.equal(observed.kind, 'confirmed')
  assert.match(observed.evidenceDigest, /^[a-f0-9]{64}$/)
  assert.deepEqual(actions(), ['peekFlag'])
  calls.length = 0
  const blocked = await cold.executeMcpEffectTarget(target, input, 2000, root)
  assert.equal(blocked.ok, false)
  assert.deepEqual(calls, [])
})
check('mcp-legacy-read-only-and-invalid-bindings', async () => {
  const root = project()
  const current = await freeze(root)
  const { pluginApprovalDigest, pluginWorkspaceDigest, ...legacy } = current
  assert(isEffectTarget(legacy))
  state.value = true
  assert.equal((await effect.reconcileMcpEffectTarget(legacy)).kind, 'confirmed')
  assert.deepEqual(actions(), ['peekFlag'])
  calls.length = 0
  rejected(await execute(root, legacy))
  const { pluginRegistryItemKey, ...unbound } = legacy
  assert.equal((await effect.reconcileMcpEffectTarget(unbound)).kind, 'unresolved')
  assert.deepEqual(calls, [])
  assert.equal(isEffectTarget({ ...current, pluginWorkspaceDigest: 'bad' }), false)
  assert.equal(isEffectTarget({ ...legacy, pluginApprovalDigest }), false)
  assert.match(pluginWorkspaceDigest, /^[a-f0-9]{64}$/)
  assert.doesNotMatch(JSON.stringify(current), /excluded-local-value|FIXTURE_LABEL/)
})
check('mcp-restart-after-revocation', async () => {
  const root = project()
  const old = await freeze(root)
  disabled(root)
  state.value = true
  const cold = coldEffect()
  assert.equal((await cold.reconcileMcpEffectTarget(old)).kind, 'unresolved')
  update(root, 'mcp', true)
  assert.equal((await cold.reconcileMcpEffectTarget(old)).kind, 'unresolved')
  assert.deepEqual(calls, [])
})
check('mcp-no-downgrade-without-query-target', async () => {
  const root = project()
  await freeze(root)
  const reply = await tool('mcp_call_tool', input, root)
  rejected(reply)
  assert.match(reply.output, /mcp_discover/)
  assert.deepEqual(calls, [])
  assert((await direct(root)).ok)
  assert.deepEqual(actions(), ['setFlag'])
})
check('mcp-live-drift-evicts-stale-snapshot', async () => {
  const root = project()
  const target = await freeze(root)
  state.version = '2'
  rejected(await execute(root, target))
  assert.throws(() => build(root), /mcp_discover/)
  const fresh = await freeze(root)
  assert.notEqual(fresh.discoveryDigest, target.discoveryDigest)
  assert((await execute(root, fresh)).ok)
})
for (const stage of ['discover', 'direct', 'peekFlag', 'setFlag']) {
  check('mcp-cancel-during-' + stage, async () => {
    const root = project()
    const controller = new AbortController()
    const options = { signal: controller.signal }
    if (stage === 'peekFlag' || stage === 'setFlag') options.effectTarget = await freeze(root)
    once(stage === 'discover' || stage === 'direct' ? 'initialize' : stage, () => controller.abort())
    const reply = stage === 'discover'
      ? await tool('mcp_discover', { serverId: input.serverId }, root, options)
      : await tool('mcp_call_tool', stage === 'direct' ? { serverId: input.serverId, toolName: 'setFlag' } : input, root, options)
    assert(controller.signal.aborted)
    if (stage === 'setFlag') {
      assert(reply.ok && JSON.parse(reply.output).result)
      assert.deepEqual(actions(), ['peekFlag', 'setFlag'])
    } else {
      rejected(reply, stage === 'peekFlag' ? ['peekFlag'] : [])
      assert.match(reply.output, /中断/)
      if (stage === 'discover') assert.throws(() => build(root), /mcp_discover/)
    }
  })
}
check('mcp-capability-drift-or-unsafe-query', async () => {
  const root = project()
  const target = await freeze(root)
  state.readOnly = false
  rejected(await execute(root, target))
  assert((await discover(root)).ok)
  assert.throws(() => build(root), /readOnlyHint/)
  state.readOnly = true
  const fresh = await freeze(root)
  const changed = {
    ...input, reconciliation: { ...input.reconciliation, arguments: { token: 'fixture-value' } }
  }
  assert.throws(() => build(root, changed))
  rejected(await execute(root, fresh, { ...input, arguments: { value: false } }))
  rejected(await execute(root, fresh, { ...input, toolName: 'missing' }))
  rejected(await execute(root, fresh, { ...input, reconciliation: { ...input.reconciliation, expectedValue: false } }))
  assert.deepEqual(calls, [])
})
check('mcp-discovery-revoked-before-receipt', async () => {
  const root = project()
  once('tools/list', () => disabled(root))
  const result = await discover(root)
  rejected(result)
  assert.match(result.output, /mcp_discover/)
  update(root, 'mcp', true)
  assert.throws(() => build(root))
})
check('mcp-late-discovery-cannot-overwrite-newer-result', async () => {
  const root = project()
  const reached = Promise.withResolvers(), release = Promise.withResolvers()
  once('tools/list', () => { reached.resolve(); return release.promise })
  const pending = discover(root)
  await Promise.race([reached.promise, pending.then(() => { throw new Error('Expected an in-flight listing') })])
  state.version = '2'
  let newTarget
  try { newTarget = await freeze(root) } finally { release.resolve() }
  const stale = await pending
  assert.deepEqual(build(root), newTarget)
  rejected(stale)
})
check('mcp-failed-refresh-clears-old-approval', async () => {
  const root = project('http')
  await freeze(root)
  state.httpStatus = 403
  rejected(await discover(root))
  assert.throws(() => build(root), /mcp_discover/)
})
for (const stage of ['tools/list', 'peekFlag', 'write-initialize']) {
  check('mcp-disable-during-' + stage, async () => {
    const root = project()
    const target = await freeze(root)
    if (stage === 'write-initialize') once('initialize', () => disabled(root), 3)
    else once(stage, () => disabled(root))
    const reply = await execute(root, target)
    rejected(reply, stage === 'tools/list' ? [] : ['peekFlag'])
    assert.match(reply.output, /mcp_discover/)
  })
}
check('mcp-disable-during-positive-observation', async () => {
  const root = project()
  const target = await freeze(root)
  state.value = true
  once('peekFlag', () => disabled(root))
  rejected(await execute(root, target), ['peekFlag'])
})
check('mcp-disconnect-during-readback', async () => {
  const root = project()
  state.connection = 'connection-1'
  const target = await freeze(root)
  once('peekFlag', () => { state.connection = 'connection-2' })
  rejected(await execute(root, target), ['peekFlag'])
})
check('mcp-disable-and-reenable-during-readback', async () => {
  const root = project()
  const target = await freeze(root)
  once('peekFlag', () => { disabled(root); update(root, 'mcp', true) })
  rejected(await execute(root, target), ['peekFlag'])
})
check('mcp-late-receipt-preserved-no-automatic-retry', async () => {
  const root = project()
  const target = await freeze(root)
  once('setFlag', () => disabled(root))
  const result = await execute(root, target)
  assert(result.ok && JSON.parse(result.output).result)
  assert.deepEqual(actions(), ['peekFlag', 'setFlag'])
  calls.length = 0
  rejected(await execute(root, target))
  assert.equal((await effect.reconcileMcpEffectTarget(target)).kind, 'unresolved')
  assert.deepEqual(calls, [])
})
check('mcp-caller-arguments-frozen-through-readback', async () => {
  const root = project()
  const request = structuredClone(input)
  const target = await freeze(root, request)
  once('peekFlag', () => { request.arguments.value = false })
  const reply = await execute(root, target, request)
  assert(reply.ok)
  assert.deepEqual(calls.find(call => call.name === 'setFlag').args, { value: true })
})
check('mcp-already-applied-and-failed-read', async () => {
  const root = project()
  const target = await freeze(root)
  state.value = true
  const known = await execute(root, target)
  assert(known.ok && JSON.parse(known.output).existing)
  assert.deepEqual(actions(), ['peekFlag'])
  calls.length = 0
  state.isError = true
  rejected(await execute(root, target), ['peekFlag'])
})
for (const transport of ['stdio', 'http', 'sse']) {
  check('mcp-' + transport + '-ordinary-and-queryable', async () => {
    const root = project(transport)
    assert((await direct(root)).ok)
    assert.deepEqual(actions(), ['setFlag'])
    const target = await freeze(root)
    assert((await execute(root, target)).ok)
    assert.deepEqual(actions(), ['peekFlag', 'setFlag'])
    assert(!JSON.stringify(target).includes('excluded-local-value'))
  })
  check('mcp-' + transport + '-disable-after-initialize', async () => {
    const root = project(transport)
    once('initialize', () => disabled(root))
    const result = await direct(root)
    rejected(result)
    assert.match(result.output, /mcp_discover/)
    assert.deepEqual(calls.map(call => call.name), ['initialize'])
    assert.equal(state.headerLookups, transport === 'stdio' ? 0 : transport === 'http' ? 1 : 2)
  })
}
check('mcp-http-disable-during-headers', async () => {
  const root = project('http')
  once('headers', () => disabled(root), 2)
  rejected(await direct(root))
  assert.equal(state.headerLookups, 2)
  assert.deepEqual(calls.map(call => call.name), ['initialize'])
})
check('mcp-http-disable-before-dispatch', async () => {
  const root = project('http')
  once('lookup', () => disabled(root), 2)
  rejected(await direct(root))
  assert.equal(state.dnsCount, 2)
  assert.deepEqual(calls.map(call => call.name), ['initialize'])
})
check('mcp-http-disable-before-redirect', async () => {
  const root = project('http')
  state.redirect = true
  once('redirect', () => disabled(root))
  rejected(await direct(root))
  assert.deepEqual(calls, [])
})
for (const status of [401, 403]) {
  check('mcp-http-' + status + '-no-replay', async () => {
    const root = project('http')
    state.connection = 'connection-1'
    await freeze(root)
    state.httpStatus = status
    const reply = await direct(root)
    rejected(reply)
    assert.match(reply.output, /重新授权/)
    assert.equal(state.connection, undefined)
    assert.deepEqual(calls.map(call => call.name), ['initialize'])
    assert.throws(() => build(root))
  })
}
const snapshots = require('../src/main/task/task-snapshot.ts')
const task = require('../src/main/task/task-run.ts')
const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry.ts')
const lifecycle = require('../src/main/task/effect-runtime.ts')
const { effectRecordIntegrityMatches } = require('../src/main/task/effect-record-integrity.ts')

async function tracked(root, sessionId) {
  const meta = {
    id: sessionId, title: 'Fixture MCP', cwd: root, createdAt: 1, status: 'idle', taskStrategy: 'execute',
    providerId: 'fixture', model: 'fixture', engine: 'openai', permissionMode: 'default', costUsd: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0
  }
  const run = task.transitionTaskRun(task.createTaskRun({ sessionId, taskId: sessionId }), 'executing')
  const saved = await snapshots.saveTaskSnapshot(snapshots.buildTaskSnapshot({
    meta, run, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created'
  }), home)
  taskRuntimeRegistry.set(sessionId, saved.run)
  const request = { rootDir: home, sessionId, cwd: root, toolUseId: sessionId + '-call', toolName: 'mcp_call_tool', toolInput: input }
  const handle = await lifecycle.prepareEffectExecution(request)
  assert.equal(handle.target.kind, 'mcp_tool_call')
  return { request, handle, meta }
}

async function restored(sessionId) {
  taskRuntimeRegistry.delete(sessionId)
  const saved = await snapshots.getTaskSnapshot(sessionId, home)
  assert.equal(saved.run.effects.length, 1)
  const [record] = saved.run.effects
  assert(effectRecordIntegrityMatches(record))
  assert.doesNotMatch(JSON.stringify(record), /excluded-local-value|FIXTURE_LABEL/)
  return { record, saved }
}
check('mcp-persisted-abandon-stale-approval', async () => {
  const root = project(), session = 'extension-abandon'
  await freeze(root)
  const { request, handle } = await tracked(root, session)
  disabled(root)
  update(root, 'mcp', true)
  await assert.rejects(lifecycle.markEffectExecutionStarted(handle, request), lifecycle.AbandonedEffectAuthorizationError)
  assert.equal((await restored(session)).record.status, 'abandoned')
  assert.deepEqual(calls, [])
})
check('mcp-persisted-confirmed-with-query-evidence', async () => {
  const root = project(), session = 'extension-confirmed'
  await freeze(root)
  const { request, handle, meta } = await tracked(root, session)
  await lifecycle.markEffectExecutionStarted(handle, request)
  once('setFlag', () => { state.value = true })
  const reply = await tool(request.toolName, input, root, { sessionMeta: meta, userDataRoot: home, effectTarget: handle.target })
  assert(reply.ok, reply.output)
  await lifecycle.completeEffectExecution(handle, reply)
  const { record } = await restored(session)
  assert.equal(record.status, 'confirmed')
  assert(record.evidence.length > 1)
  assert.deepEqual(actions(), ['peekFlag', 'setFlag', 'peekFlag'])
})
check('mcp-persisted-unknown-no-second-lease', async () => {
  const root = project(), session = 'extension-uncertain'
  await freeze(root)
  const { request, handle, meta } = await tracked(root, session)
  await lifecycle.markEffectExecutionStarted(handle, request)
  once('setFlag', () => { state.value = true; disabled(root) })
  const reply = await tool(request.toolName, input, root, { sessionMeta: meta, userDataRoot: home, effectTarget: handle.target })
  assert(reply.ok, reply.output)
  await lifecycle.completeEffectExecution(handle, reply)
  const { record, saved } = await restored(session)
  assert.equal(record.status, 'waiting_reconciliation')
  assert.deepEqual(actions(), ['peekFlag', 'setFlag'])
  calls.length = 0
  update(root, 'mcp', true)
  const reconciled = await lifecycle.reconcilePersistedTaskSnapshot(saved, home)
  assert.equal(reconciled.run.effects[0].status, 'waiting_reconciliation')
  assert.deepEqual(calls, [])
  await freeze(root)
  await assert.rejects(tracked(root, 'extension-uncertain-second'), /未收敛/)
  assert.deepEqual(calls, [])
})
async function main() {
  const failures = []
  for (const test of tests) {
    reset()
    try {
      await test.fn()
      console.log('PASS', test.name)
    } catch (error) {
      failures.push(test.name)
      console.error('FAIL', test.name, error.message)
    }
  }
  reset()
  console.log(JSON.stringify({ passed: tests.length - failures.length, total: tests.length, failures }))
  if (failures.length) process.exitCode = 1
}
main().finally(close)

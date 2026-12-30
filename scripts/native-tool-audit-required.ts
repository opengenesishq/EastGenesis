import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { OpenAIEngine } from '../src/main/openaiEngine'
import { AnthropicEngine } from '../src/main/anthropicEngine'
import { NativeToolRuntime } from '../src/main/native-tool-runtime'
import { configurePermissionAuditUserDataRoot } from '../src/main/permission/audit-log'
import { normalizePermissionRules } from '../src/main/permission/tool-permission'
import { grantTemporaryToolCapability, revokeAllToolCapabilityGrants, TOOL_TEMPORARY_GRANT_MESSAGE } from '../src/main/permission/permission-manager'
import { TaskExecutionAuthorityStore, taskExecutionAuthorityBindingDigest } from '../src/main/permission/task-execution-authority-store'
import { updateSettings } from '../src/main/settings'
import { reduceTaskExecutionEvent, recoverTaskExecutionState, isToolPermissionOutcome } from '../src/main/task/task-execution'
import { reconcileSnapshotWithReceipts } from '../src/main/task/task-recovery'
import { recordTaskRunEvent, reduceTaskRunEvent } from '../src/main/task/task-run'
import { taskRuntimeRegistry } from '../src/main/task/task-runtime-registry'
import { buildTaskSnapshot, getTaskSnapshot, saveTaskSnapshot, taskSnapshotsDbFile } from '../src/main/task/task-snapshot'
import { eventReceiptsFile, readEventReceipts, readTranscriptEntriesStrict, type EventReceipt } from '../src/main/transcript'
import type { AgentEvent, AgentEventIdentity, PermissionRequestInfo, SessionMeta, TaskRunRecord } from '../src/shared/types'

const scenarios = [
  'allow', 'deny', 'stop', 'switch-strategy', 'switch-mode', 'input-changed', 'target-changed',
  'policy-before', 'policy-during', 'policy-after', 'revoke-live', 'revoke-regrant', 'temporary-allow', 'temporary-replaced',
  'ledger-deny', 'ledger-complete', 'audit-deny', 'plan-read', 'plan-deny', 'plan-temporary-failure', 'plan-audit-deny',
  'execute-auto-edit', 'plan-write-blocked'
] as const

type Scenario = typeof scenarios[number]
type EngineKind = 'openai' | 'anthropic'
type ToolResult = Extract<AgentEvent, { kind: 'tool-result' }>
type Approval = Extract<AgentEvent, { kind: 'permission-resolved' }>
const receiptPath = (root: string, id: string) => join(root, 'task-audit', id + '.jsonl')
const resetRules = () => updateSettings({
  sandboxMode: 'restrictedLocal', allowedTools: '', disallowedTools: '', permissionRules: [],
  permissionAllowlist: '', permissionDenylist: '', permissionTemporaryAllowlist: ''
})
const blockWrite = () => updateSettings({ permissionRules: normalizePermissionRules([
  { id: 'current-policy', enabled: true, effect: 'deny', toolPattern: 'write_file' }
]) })

async function exercise(root: string, kind: EngineKind, scenario: Scenario) {
  const id = kind + '-' + scenario, toolUseId = 'call-' + id
  const cwd = join(root, 'projects', id)
  const privateMode = scenario.startsWith('plan-')
  const fault = scenario === 'audit-deny' || scenario === 'plan-audit-deny'
  const dbFailure = scenario.startsWith('ledger-')
  const read = scenario === 'plan-read'
  const autoEdit = scenario === 'execute-auto-edit'
  const blocked = scenario === 'plan-write-blocked' || scenario === 'policy-before'
  const name = read ? 'read_file' : privateMode && !blocked ? 'web_search' : 'write_file'
  const content = 'PRIVATE_FIXTURE_CONTENT_' + id
  const path = 'reports/audit.txt', file = join(cwd, path)
  const input = read ? { path } : name === 'web_search' ? { query: 'must never reach a network' } : { path, content }
  mkdirSync(join(cwd, 'reports'), { recursive: true })
  writeFileSync(join(cwd, 'caogen.md'), 'Local test only. Do not publish.')
  if (read) writeFileSync(file, content)
  const workspaceAudit = join(cwd, '.caogen', 'audit.log'), privateAudit = receiptPath(root, id)
  if (fault) mkdirSync(privateMode ? privateAudit : workspaceAudit, { recursive: true })
  const meta = {
    id, model: 'audit-model', engine: kind, providerId: 'offline', title: id, cwd, sdkSessionId: id,
    status: 'idle', routingScope: 'fixed', taskStrategy: privateMode ? 'plan' : 'execute', permissionMode: autoEdit ? 'acceptEdits' : 'default',
    costUsd: 0, createdAt: Date.now(), contextTokens: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 },
    digitalWorkerBinding: { kind: 'unscoped' }
  } as SessionMeta
  const initial: TaskRunRecord = {
    schemaVersion: 1, id: 'run-' + id, sessionId: id, taskId: id, status: 'executing',
    revision: 1, attempt: 1, recoveryCount: 0, createdAt: meta.createdAt, updatedAt: meta.createdAt,
    steps: [], toolExecutions: [], effects: [], digitalWorkerBinding: { kind: 'unscoped' }
  }
  const authority = new TaskExecutionAuthorityStore(root)
  const grant = () => authority.grant(meta, {
    expectedRevision: authority.get(meta).revision, expectedBindingDigest: taskExecutionAuthorityBindingDigest(meta),
    pathPatterns: ['reports/**'], allowedWriteTools: ['write_file']
  }, 'local-user:audit-fixture')
  resetRules()
  if (scenario === 'policy-before') blockWrite()
  if (scenario === 'revoke-regrant' || scenario === 'revoke-live') grant()
  await saveTaskSnapshot(buildTaskSnapshot({ meta, run: initial, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created' }), root)
  taskRuntimeRegistry.set(id, initial)
  const events: AgentEvent[] = []
  const current = () => taskRuntimeRegistry.get(id)!
  const warnings: unknown[][] = []
  const originalWarn = console.warn
  const fsp: typeof import('node:fs/promises') = require('node:fs/promises')
  const originalRename = fsp.rename
  const controller = new AbortController()
  let injected = 0, transportCalls = 0, responseSent = false
  let rawInput: Record<string, unknown> | undefined
  let request: PermissionRequestInfo | undefined
  let beforeResolution: TaskRunRecord | undefined
  let engine: OpenAIEngine | AnthropicEngine
  const settle = (req: PermissionRequestInfo) => {
    const approve = !['deny', 'plan-deny', 'plan-audit-deny', 'audit-deny', 'ledger-deny'].includes(scenario)
    if (scenario === 'input-changed') rawInput!.content = 'unapproved replacement'
    if (scenario === 'target-changed') writeFileSync(file, 'independent edit')
    if (scenario === 'policy-during') blockWrite()
    if (scenario === 'revoke-regrant') {
      authority.revoke(meta, { expectedRevision: authority.get(meta).revision }, 'local-user:audit-fixture')
      grant()
    }
    if (scenario === 'revoke-live') {
      const revoked = authority.revoke(meta, { expectedRevision: authority.get(meta).revision }, 'local-user:audit-fixture')
      engine.invalidateRevokedPermissions(revoked.revision)
      assert.equal(engine.pendingPermissions().length, 0)
      // A duplicate notification and both late decisions must be harmless.
      engine.invalidateRevokedPermissions(revoked.revision)
    }
    responseSent = true
    if (scenario === 'stop') void engine.interrupt()
    else if (scenario === 'switch-strategy') void engine.setTaskStrategy('plan')
    else if (scenario === 'switch-mode') void engine.setPermissionMode('acceptEdits')
    else engine.respondPermission(req.requestId, approve,
      scenario.includes('temporary-') ? TOOL_TEMPORARY_GRANT_MESSAGE : undefined)
    engine.respondPermission(req.requestId, !approve)
  }
  const emit = (event: AgentEvent, _seq: number, identity?: AgentEventIdentity) => {
    events.push(event)
    const now = identity?.occurredAt ?? Date.now()
    let run = reduceTaskExecutionEvent(current(), event, cwd, now, identity)
    run = reduceTaskRunEvent(run, event, now)
    if (identity) run = recordTaskRunEvent(run, identity)
    taskRuntimeRegistry.set(id, run)
    if (event.kind === 'permission-request') {
      request = event.request
      beforeResolution = structuredClone(current())
      assert.equal(engine.pendingPermissions().length, 1)
      settle(event.request)
    }
    if (event.kind === 'permission-resolved') {
      if (scenario === 'policy-after') blockWrite()
      if (scenario === 'temporary-replaced') {
        assert.equal(revokeAllToolCapabilityGrants(), 1)
        grantTemporaryToolCapability(id, cwd, name, input, request!.riskLevel, request!.effectScope)
      }
    }
  }
  try {
    console.warn = (...args) => {
      if (args[0] !== '[permission-audit]') return originalWarn(...args)
      warnings.push(args)
      if (scenario === 'plan-audit-deny') throw new Error('fixture closed diagnostic stream')
    }
    // Fail the real atomic DB replacement only for the selected settlement.
    if (dbFailure) fsp.rename = async (from, to) => {
      if (!injected && responseSent && to === taskSnapshotsDbFile(root) &&
          (scenario === 'ledger-deny' || existsSync(file))) {
        injected++
        throw Object.assign(new Error('fixture write failure'), { code: 'EIO' })
      }
      return originalRename(from, to)
    }
    engine = kind === 'openai' ? new OpenAIEngine(meta, emit) : new AnthropicEngine(meta, emit)
    // The fixture deliberately enters at the native model response boundary. No Provider authentication or HTTP.
    const adapter = engine as any
    const runtime = adapter.nativeToolRuntime
    const invoke = runtime.executeToolWithPermission.bind(runtime)
    runtime.executeToolWithPermission = (tool: string, args: Record<string, unknown>, ...rest: unknown[]) => {
      rawInput = args
      return invoke(tool, args, ...rest)
    }
    engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model: meta.model })
    engine.emitSyntheticEvent({ kind: 'user-message', messageId: 'message-' + id, text: 'Verify ' + name })
    if (kind === 'openai') {
      adapter.fetchWithRetry = async (_url: string, _init: unknown, _signal: AbortSignal, _config: unknown, consume: (response: Response) => Promise<void>) => {
        const delta = transportCalls++ === 0
          ? { role: 'assistant', tool_calls: [{ index: 0, id: toolUseId, type: 'function', function: { name, arguments: JSON.stringify(input) } }] }
          : { content: 'Completed local test' }
        const body = 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n'
        return consume(new Response(body, { headers: { 'content-type': 'text/event-stream' } }))
      }
      const auth = { baseUrl: 'https://offline.invalid', headers: {}, provider: {
        baseUrl: 'https://offline.invalid', id: 'offline', advancedConfig: { modelProfiles: [{ model: meta.model, contextWindow: 128000 }] }
      } }
      try {
        await adapter.runChatCompletion({ text: 'Verify ' + name, images: [], documents: [], messageId: 'message-' + id }, controller, auth)
      } catch (error) {
        if (!dbFailure || !events.some(e => e.kind === 'tool-result' && e.effectStatus === 'waiting_reconciliation')) throw error
      }
      assert.equal(transportCalls, dbFailure ? 1 : 2)
    } else {
      const tool = { type: 'tool_use', id: toolUseId, name, input }
      await adapter.executeToolBatch({ stopReason: 'tool_use', contentBlocks: [tool], toolUses: [tool] }, [tool], new Set([name]), controller)
    }
    const results = events.filter((e): e is ToolResult => e.kind === 'tool-result')
    const resolved = events.filter((e): e is Approval => e.kind === 'permission-resolved')
    const prompted = !blocked && !read && !autoEdit
    assert.equal(results.length, 1, 'one result required')
    const result = results[0], outcome = result.permissionOutcome
    assert(outcome, 'missing permission outcome')
    assert.equal(resolved.length, Number(prompted), result.content.slice(0, 100))
    assert.equal(engine.pendingPermissions().length, 0)
    const expected = scenario === 'allow' || scenario === 'temporary-allow' || read || autoEdit || scenario === 'ledger-complete'
      ? undefined : ['stop', 'plan-temporary-failure'].includes(scenario) ? 'runtime-interrupted'
      : blocked || scenario.startsWith('policy-') ? 'policy'
      : scenario.includes('changed') || scenario.startsWith('switch-') || scenario === 'temporary-replaced' || scenario.startsWith('revoke-')
        ? 'authorization-lost' : 'user-denied'
    const userDecision = !prompted || scenario === 'stop' || scenario.startsWith('switch-') || scenario === 'revoke-live' ? undefined
      : expected === 'user-denied' ? 'deny' : 'allow'
    assert.equal(outcome.reasonKind, expected, result.content.slice(0, 100))
    assert.equal(outcome.userDecision, userDecision)
    assert(isToolPermissionOutcome(outcome))
    assert.equal(outcome.finalDecision, !expected ? 'allowed' : expected === 'user-denied' || blocked ? 'denied' : 'not-authorized')
    if (autoEdit) assert.equal(outcome.source, 'permission-mode')
    if (scenario === 'plan-write-blocked') assert.equal(outcome.source, 'task-strategy')
    const expectedEffect = privateMode || blocked ? undefined
      : dbFailure ? 'waiting_reconciliation' : expected ? 'abandoned' : 'confirmed'
    assert.equal(result.effectStatus, expectedEffect)
    assert.equal(result.isError, Boolean(expected || dbFailure))
    assert.equal(injected, Number(dbFailure))
    const physical = existsSync(file) ? readFileSync(file, 'utf8') : undefined
    assert.equal(physical, scenario === 'target-changed' ? 'independent edit' : expected ? undefined : content)
    if (privateMode) assert(!existsSync(join(cwd, '.caogen')), 'a planning task changed the project')
    assert.equal(Boolean(outcome.auditWriteFailed), fault)
    assert.equal(warnings.length > 0, fault)
    assert(!JSON.stringify(warnings).includes(id) && !JSON.stringify(warnings).includes(content))
    const executed = current().toolExecutions?.find(e => e.toolUseId === toolUseId)
    assert(executed)
    assert.deepEqual(executed.permissionOutcome, outcome)
    assert.equal(executed.effectStatus, expectedEffect)
    assert.equal(executed.requestId, request?.requestId)
    assert.equal(executed.status, dbFailure ? 'unknown_outcome' : expected ? 'cancelled' : 'succeeded')
    if (dbFailure) {
      const duplicate = taskRuntimeRegistry.evaluateTool({ sessionId: id, cwd, toolName: name, toolInput: input, toolUseId: 'retry' })
      assert.equal(duplicate.kind, 'deny', 'unknown effects cannot be retried by regular approval')
    }
    const log = fault ? [] : [workspaceAudit, privateAudit].flatMap(source =>
      existsSync(source) ? readFileSync(source, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line)) : [])
    if (!fault) {
      assert(!JSON.stringify(log).includes(content))
      const settlement = log.filter(row => row.stage === 'settlement')
      assert.equal(settlement.length, 1)
      assert.equal(log.filter(row => row.stage === 'decision' && row.userDecision).length, Number(Boolean(userDecision)))
      const final = settlement[0]
      for (const row of log) {
        assert.equal(row.sessionId, id)
        assert.equal(row.toolUseId, toolUseId)
        assert.equal(row.runId, initial.id)
        assert.equal(row.executionId, executed.id)
        assert.equal(row.effectId, executed.effectId)
        assert.equal(row.requestId, request?.requestId)
        assert(Number.isFinite(Date.parse(row.ts)))
      }
      assert.equal(final.userDecision, userDecision)
      assert.equal(final.reasonKind, expected)
      assert.equal(final.finalDecision, outcome.finalDecision)
      assert.equal(final.effectStatus, expectedEffect)
      if (prompted) {
        const choice = log.find(row => row.stage === 'decision')
        assert.equal(choice.reasonKind, resolved[0].reasonKind)
        assert.equal(choice.userDecision, userDecision)
      }
    }
    const transcript = readTranscriptEntriesStrict(id)
    const receipts = readEventReceipts(id)
    const receipt = receipts.find(e => e.kind === 'tool-result')
    assert.deepEqual(receipt?.permissionOutcome, outcome)
    assert.equal(receipt?.effectStatus, expectedEffect)
    assert.equal(transcript.filter(t => t.event.kind === 'tool-result').length, 1)
    await saveTaskSnapshot(buildTaskSnapshot({
      meta, run: current(), transcript, lastSeq: transcript.at(-1)!.seq, eventCount: transcript.length, reason: 'created'
    }), root)
    const restored = (await getTaskSnapshot(id, root))!.run!
    const recorded = restored.toolExecutions?.find(e => e.id === executed.id)
    assert.deepEqual(recorded?.permissionOutcome, outcome)
    assert.equal(recorded?.effectStatus, expectedEffect)
    const effect = restored.effects?.find(e => e.toolUseId === toolUseId)
    if (dbFailure) assert.equal(recoverTaskExecutionState(restored).effects?.[0]?.status, 'waiting_reconciliation')
    else assert.equal(effect?.status, expectedEffect)
    if (request) {
      assert(beforeResolution && receipt)
      const resolution = receipts.find(e => e.kind === 'permission-resolved')
      assert(resolution)
      // Reconstruct the pending snapshot from the canonical transcript, and
      // independently from only its compact receipts in a separate profile stream.
      const recover = (run: TaskRunRecord, projection?: EventReceipt[]) => {
        const sdkSessionId = projection ? id + '-receipts-only' : id
        if (projection) writeFileSync(eventReceiptsFile(sdkSessionId), projection.map(e => JSON.stringify(e)).join('\n') + '\n')
        const snap = buildTaskSnapshot({ meta: { ...meta, sdkSessionId }, run,
          lastSeq: run.lastAppliedEventSeq!, eventCount: 0, transcript: [], reason: 'created' })
        return reconcileSnapshotWithReceipts(snap).snapshot.run!
      }
      for (const recovered of [recover(beforeResolution), recover(beforeResolution, [resolution, receipt])]) {
        const item = recovered.toolExecutions!.find(e => e.toolUseId === toolUseId)!
        assert.deepEqual(item.permissionOutcome, outcome)
        assert.equal(item.effectStatus, expectedEffect)
        assert.equal(item.approvalResolvedEventId, resolution.eventId)
        assert.equal(item.resultEventId, receipt.eventId)
        assert.equal(recovered.pendingPermissionRequestId, undefined)
        assert(!recovered.steps?.some(step => step.pendingPermissionRequestId))
      }
      if (scenario === 'allow') {
        const stale = recover({ ...beforeResolution, effects: restored.effects }, [
          resolution, { ...receipt, isError: true, effectStatus: 'waiting_reconciliation' }
        ])
        assert.equal(stale.toolExecutions![0].status, 'succeeded')
        assert.equal(stale.toolExecutions![0].effectStatus, 'confirmed')
      }
      if (scenario === 'deny') {
        const legacy = recover(beforeResolution, [{ ...resolution, permissionOutcome: undefined }])
        assert.deepEqual(legacy.toolExecutions![0].permissionOutcome, {
          source: 'unknown', finalDecision: 'denied', reasonKind: 'unknown'
        })
        const conflicting = recover(beforeResolution, [
          { ...resolution, permissionOutcome: { source: 'user', userDecision: 'allow', finalDecision: 'allowed' } }
        ])
        assert.equal(conflicting.toolExecutions![0].permissionOutcome!.reasonKind, 'unknown')
        assert(!isToolPermissionOutcome({ source: 'runtime', finalDecision: 'allowed', reasonKind: 'user-denied' }))
        assert(!isToolPermissionOutcome({ source: 'user', finalDecision: 'denied', reasonKind: 'user-denied' }))
      }
      const replay = reduceTaskExecutionEvent(restored, {
        kind: 'permission-resolved', requestId: request.requestId, behavior: userDecision === 'deny' ? 'allow' : 'deny'
      }, cwd)
      assert.equal(replay, restored, 'late replies must not change the recorded result')
    }
    return { engine: kind, scenario, storage: privateMode ? 'private' : 'workspace', userDecision,
      finalDecision: outcome.finalDecision, reasonKind: expected, effectStatus: expectedEffect,
      rows: log.length, requests: resolved.length, toolResults: results.length, readback: true,
      ...(request ? { transcriptReplay: true, receiptReplay: true } : {}),
      file: physical === content ? read ? 'unchanged' : 'written' : physical ? 'independent edit retained' : 'absent',
      writeFaults: injected, auditWarnings: warnings.length }
  } finally {
    console.warn = originalWarn
    fsp.rename = originalRename
    taskRuntimeRegistry.delete(id)
    revokeAllToolCapabilityGrants()
    resetRules()
  }
}

async function batch(root: string, strategy: 'execute' | 'plan', reasonKind: 'runtime-interrupted' | 'authorization-lost') {
  const id = 'batch-' + strategy + '-' + reasonKind, cwd = join(root, 'projects', id)
  const write = strategy === 'execute', tool = write ? 'write_file' : 'web_search'
  const meta = {
    id, cwd, taskStrategy: strategy, permissionMode: 'default', status: 'running', engine: 'openai',
    title: id, createdAt: Date.now(), sdkSessionId: id, providerId: 'offline', model: 'audit-model',
    digitalWorkerBinding: { kind: 'unscoped' }, costUsd: 0, contextTokens: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
  } as SessionMeta
  const initial: TaskRunRecord = {
    schemaVersion: 1, id: 'run-' + id, sessionId: id, taskId: id, status: 'executing',
    revision: 1, attempt: 1, recoveryCount: 0, createdAt: meta.createdAt, updatedAt: meta.createdAt,
    steps: [], toolExecutions: [], effects: [], digitalWorkerBinding: { kind: 'unscoped' }
  }
  resetRules()
  mkdirSync(cwd, { recursive: true })
  taskRuntimeRegistry.set(id, initial)
  await saveTaskSnapshot(buildTaskSnapshot({ meta, run: initial, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created' }), root)
  const events: AgentEvent[] = [], requests: PermissionRequestInfo[] = []
  const emit = (event: AgentEvent) => {
    events.push(event)
    const state = reduceTaskExecutionEvent(taskRuntimeRegistry.get(id)!, event, cwd)
    taskRuntimeRegistry.set(id, reduceTaskRunEvent(state, event))
    if (event.kind === 'permission-request') {
      requests.push(event.request)
      if (requests.length === 2) {
        assert.equal(runtime.pendingPermissions().length, 2)
        runtime.rejectAllPending('batch closure', reasonKind)
        for (const request of requests) runtime.respondPermission(request.requestId, true)
      }
    }
  }
  const runtime = new NativeToolRuntime(meta, emit)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    emit({ kind: 'user-message', messageId: id, text: 'two operations' })
    const results = await Promise.all(['a', 'b'].map(async key => {
      emit({ kind: 'tool-start', name: tool, toolUseId: key })
      const args = write ? { path: key + '.txt', content: 'synthetic' } : { query: key }
      return runtime.executeToolWithPermission(tool, args, key, controller.signal)
    }))
    assert(!controller.signal.aborted)
    assert.equal(new Set(requests.map(r => r.requestId)).size, 2)
    assert.equal(runtime.pendingPermissions().length, 0)
    const log = readFileSync(write ? join(cwd, '.caogen', 'audit.log') : receiptPath(root, id), 'utf8')
      .trim().split(/\r?\n/).map(line => JSON.parse(line))
    for (const request of requests) {
      const records = log.filter(r => r.requestId === request.requestId)
      const result = results[request.toolUseId === 'a' ? 0 : 1]
      const resolved = events.filter((e): e is Approval => e.kind === 'permission-resolved' && e.requestId === request.requestId)
      assert.equal(resolved.length, 1)
      assert.equal(resolved[0].reasonKind, reasonKind)
      assert.equal(result.reasonKind, reasonKind)
      assert.equal(result.permissionOutcome!.userDecision, undefined)
      assert.equal(result.permissionOutcome!.finalDecision, 'not-authorized')
      assert.equal(result.effectStatus, write ? 'abandoned' : undefined)
      assert.deepEqual(records.map(r => r.stage), ['preflight', 'decision', 'settlement'])
      assert(records.every(r => r.sessionId === id && r.runId === initial.id && r.toolUseId === request.toolUseId &&
        r.executionId === initial.id + ':tool:' + request.toolUseId && !r.userDecision))
      assert(records.slice(1).every(r => r.reasonKind === reasonKind && r.finalDecision === 'not-authorized'))
      assert(!existsSync(join(cwd, request.toolUseId + '.txt')))
    }
    if (!write) assert(!existsSync(join(cwd, '.caogen')))
    return { engine: 'shared-runtime', scenario: 'batch-' + reasonKind, storage: write ? 'workspace' : 'private',
      rows: log.length, requests: requests.length, finalDecision: 'not-authorized', reasonKind, file: 'absent' }
  } finally {
    clearTimeout(timer)
    taskRuntimeRegistry.delete(id)
  }
}

export async function run(root: string, output: string) {
  assert.equal(basename(root), 'profile')
  configurePermissionAuditUserDataRoot(root)
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('Network unavailable in audit fixture') }
  const checks: unknown[] = []
  const expected = scenarios.length * 2 + 4
  const record = (complete = false) => writeFileSync(output, JSON.stringify({ checks, expected, complete }))
  record()
  try {
    for (const kind of ['openai', 'anthropic'] as const) {
      for (const scenario of scenarios) {
        try {
          checks.push(await exercise(root, kind, scenario))
          record()
          console.log('PASS ' + kind + ' ' + scenario)
        } catch (error) {
          console.error('FAIL ' + kind + ' ' + scenario)
          throw error
        }
      }
    }
    for (const strategy of ['execute', 'plan'] as const) {
      for (const reason of ['runtime-interrupted', 'authorization-lost'] as const) {
        checks.push(await batch(root, strategy, reason))
        record()
        console.log('PASS concurrent ' + strategy + ' ' + reason)
      }
    }
    assert.equal(checks.length, expected)
    record(true)
  } finally { globalThis.fetch = originalFetch }
}

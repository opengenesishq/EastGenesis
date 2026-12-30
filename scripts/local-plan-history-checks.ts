import assert from 'node:assert/strict'
import { AUTO_MODEL, AUTO_PROVIDER_ID, type AgentEvent, type CreateSessionOptions, type HistoryEntry } from '../src/shared/types'
import { listHistory, upsertHistory } from '../src/main/history'
import { OpenAIEngine } from '../src/main/openaiEngine'
import { listProviders, providerIsReady, restoreProviderProfileStoreMemory } from '../src/main/providers'
import { prepareSessionCreationDraft } from '../src/main/session-create-lifecycle'
import { prepareSessionIdentityForActivation } from '../src/main/session-domain-activation'
import { sessionHistoryEntry } from '../src/main/session-history-entry'
import { buildTaskSnapshotReplayPrompts } from '../src/main/session-manager-support'
import { createAutomaticTaskPlan } from '../src/main/task/automatic-task-plan'
import { archiveConversationLedgerFromJsonl } from '../src/main/task/conversation-ledger-archive'
import { conversationLedgerArchiveIdentity } from '../src/main/task/conversation-ledger-store'
import { planningObjectiveMessageId } from '../src/main/task/planning-objective-message'
import { TaskPlanSessionCoordinator } from '../src/main/task/task-plan-session-coordinator'
import { buildTaskSnapshot } from '../src/main/task/task-snapshot-builder'
import { readTranscriptEntriesStrict } from '../src/main/transcript'

/** Runs after the legacy migration fixture in its empty, isolated profile. */
export async function verifyLocalPlanHistory(root: string): Promise<string[]> {
  const draft = prepareSessionCreationDraft({
    cwd: root, model: AUTO_MODEL, providerId: AUTO_PROVIDER_ID, taskStrategy: 'plan',
    workspaceId: 'local-plan-project', goalId: 'local-plan-goal', workItemId: 'local-plan-item',
    businessLineId: 'studio', title: 'Local planning history', budgetUsd: 12
  })
  const meta = await prepareSessionIdentityForActivation(draft.baseMeta, root, false)
  meta.taskExecutionAuthorityRequired = true
  const initial = new OpenAIEngine(meta, () => {})
  await initial.start()
  const sdkSessionId = initial.meta.sdkSessionId!
  const objective = '核对本地文稿，保留原文。'
  const plans = new TaskPlanSessionCoordinator(id => id === meta.id ? initial : undefined, () => root)
  const pending = await plans.createGeneratedVersion(meta.id, await createAutomaticTaskPlan(objective))
  initial.emitSyntheticEvent({ kind: 'user-message', text: objective, messageId: planningObjectiveMessageId(meta.id, objective) })
  await initial.dispose()
  const history = sessionHistoryEntry({ ...initial.meta, sdkSessionId })
  upsertHistory(history)
  const identity = conversationLedgerArchiveIdentity(history)!
  const options: CreateSessionOptions = { cwd: root, resumeSdkSessionId: sdkSessionId,
    providerId: '', model: AUTO_MODEL, engine: 'openai', routingScope: 'global', taskStrategy: 'plan',
    workspaceId: meta.workspaceId, goalId: meta.goalId, workItemId: meta.workItemId, businessLineId: meta.businessLineId }
  const load = async () => {
    const recovered = prepareSessionCreationDraft(options)
    assert.equal(recovered.opts.resumeSdkSessionId, sdkSessionId)
    return prepareSessionIdentityForActivation(recovered.baseMeta, root, true)
  }
  await assert.rejects(load)
  assert(await archiveConversationLedgerFromJsonl(identity, { rootDir: root }))
  const reopen = async () => {
    const recovered = await load()
    for (const key of ['id', 'createdAt', 'title', 'sdkSessionId', 'workspaceId', 'goalId', 'workItemId', 'businessLineId',
      'taskStrategy', 'permissionMode', 'taskExecutionAuthorityRequired', 'budgetUsd', 'providerId', 'model', 'routingScope', 'engine'] as const) {
      assert.equal(recovered[key], history[key], key)
    }
    assert.equal(recovered.modelRoutingDecision, undefined)
    const transcript = readTranscriptEntriesStrict(sdkSessionId)
    const starting = buildTaskSnapshot({ meta: recovered, transcript, eventCount: transcript.length,
      lastSeq: transcript.at(-1)!.seq, reason: 'created' })
    assert.equal(starting.replayCandidate, undefined)
    const legacy = { ...starting, replayCandidate: { messageId: planningObjectiveMessageId(meta.id, objective),
      text: objective, seq: 1, capturedAt: Date.now(), reason: 'running-user-message' as const } }
    assert.deepEqual(buildTaskSnapshotReplayPrompts(legacy), [])
    assert.equal(buildTaskSnapshotReplayPrompts({ ...legacy, meta: { ...recovered, providerId: 'bound' } }).length, 1)
    const events: AgentEvent[] = []
    const engine = new OpenAIEngine(recovered, event => events.push(event), sdkSessionId)
    await engine.start()
    assert.equal(engine.meta.status, 'idle')
    assert.equal(engine.meta.providerId, '')
    assert(events.every(event => event.kind === 'init' || event.kind === 'status' && event.status !== 'running'))
    const messages = readTranscriptEntriesStrict(sdkSessionId).filter(row => row.event.kind === 'user-message')
    assert.equal(messages.length, 1)
    assert(messages[0].event.kind === 'user-message')
    assert.equal(messages[0].event.text, objective)
    return { engine, plans: new TaskPlanSessionCoordinator(id => id === meta.id ? engine : undefined, () => root) }
  }
  const first = await reopen()
  assert.deepEqual(first.plans.get(meta.id), pending)
  await assert.rejects(first.plans.setStrategy(meta.id, 'execute'), /计划|授权/)
  const approved = await first.plans.approve(meta.id, pending.currentVersion!)
  await first.engine.dispose()
  await assert.rejects(load, /本地计划/)
  assert(await archiveConversationLedgerFromJsonl(identity, { rootDir: root }))
  for (const patch of [
    { taskStrategy: 'execute' }, { taskStrategy: 'view' }, { parentSessionId: 'parent' }, { childTaskId: 'child' },
    { providerId: 'other' }, { model: 'other' }, { engine: 'anthropic' }, { routingScope: 'fixed' },
    { workspaceId: 'other' }, { goalId: 'other' }, { workItemId: 'other' }, { permissionMode: 'acceptEdits' },
    { initialPrompt: 'execute' }, { budgetUsd: 100 }
  ] as Partial<CreateSessionOptions>[]) assert.throws(() => prepareSessionCreationDraft({ ...options, ...patch }))
  for (const patch of [
    { taskStrategy: 'execute' }, { parentSessionId: 'parent' }, { permissionMode: 'bypassPermissions' },
    { routingScope: 'provider' }, { model: 'other' }, { engine: 'gemini' }, { goalId: undefined },
    { workItemId: undefined }, { createdAt: history.createdAt + 1 }, { conversationForkSourceSdkSessionId: 'other' }
  ] as Partial<HistoryEntry>[]) {
    upsertHistory({ ...history, ...patch })
    await assert.rejects(load)
  }
  upsertHistory(history)
  restoreProviderProfileStoreMemory([{ id: 'later', name: 'Later', engine: 'openai', baseUrl: 'http://127.0.0.1:1/v1',
    authMode: 'none', encryptedToken: '', models: ['local-fixture'], createdAt: Date.now() }])
  assert(listProviders().some(providerIsReady))
  const second = await reopen()
  assert.deepEqual(second.plans.get(meta.id), approved)
  assert.equal(listHistory().filter(row => row.sdkSessionId === sdkSessionId).length, 1)
  await second.engine.dispose()
  const bound = { ...identity, providerId: 'later', providerBinding: 'provider' as const }
  assert(await archiveConversationLedgerFromJsonl(bound, { rootDir: root }))
  await assert.rejects(load, /本地计划/)
  await assert.rejects(archiveConversationLedgerFromJsonl(identity, { rootDir: root }), /local plan/)
  return [
    'history requires a verified matching conversation archive and rejects a stale transcript',
    'closed local planning session reopens with original task, objective, authority and budget',
    'pending approval remains pending and prevents execution',
    'neither new nor legacy local plan startup snapshots replay an objective',
    'history and request overrides cannot change ownership, routing or execution authority',
    'approved plan reopens after a Provider is added with no routing, resubmission or execution',
    'a previously bound conversation cannot revert to an unbound local plan through backfill'
  ]
}

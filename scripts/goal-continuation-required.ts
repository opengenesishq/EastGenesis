import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Goal, WorkItem } from '../src/shared/project-workspace-types'
import type { SessionMeta, TaskRunRecord } from '../src/shared/types'
import { normalizeRoutineGoalContinuation } from '../src/shared/routine-heartbeat-types'
import { createRoutine, listRoutines, updateRoutine } from '../src/main/routineStore'
import { captureRoutineSessionTarget } from '../src/main/routines/routine-heartbeat-target'
import { RoutineHeartbeatService, type RoutineHeartbeatRuntime } from '../src/main/routines/routine-heartbeat-service'
import { SessionInputService } from '../src/main/task/session-input-service'
import { goalContinuationDecision, type GoalContinuationContext } from '../src/main/routines/goal-continuation-policy'
import { reserveGoalContinuationTurn, settleGoalContinuationTurn, stopCompletedGoalContinuations } from '../src/main/routines/goal-continuation-progress'
import { pauseSessionContinuations } from '../src/main/routines/pause-session-continuations'
import { listRoutineRuns } from '../src/main/routines/routine-runner'

const roots: string[] = []
let checks = 0
const check = async (label: string, run: () => Promise<void>) => { await run(); checks++; console.log(`PASS ${label}`) }
async function fixture(maxTurns = 5) {
  const root = mkdtempSync(join(tmpdir(), 'caogen-goal-continuation-')); roots.push(root)
  const meta = { id: 'session-a', sdkSessionId: 'sdk-a', createdAt: 1, cwd: root, workspaceId: 'project-a', goalId: 'goal-a', workItemId: 'work-a', taskStrategy: 'execute', status: 'idle' } as SessionMeta
  const runs: TaskRunRecord[] = []
  const results = new Map<string, { text: string; isError: boolean }>()
  let sends = 0, unknown = false, preflight = async () => {}
  const context: GoalContinuationContext = { workspaceActive: true, meta,
    goal: { id: meta.goalId, projectId: meta.workspaceId, status: 'running' } as Goal,
    workItem: { id: meta.workItemId, goalId: meta.goalId, projectId: meta.workspaceId, status: 'running' } as WorkItem,
    budget: { schemaVersion: 1, sessionId: meta.id, source: 'request_budget_ledger', observedAt: Date.now(), state: 'ready', remainingState: 'unlimited' },
    taskRuns: runs, supervisorRuns: [] }
  const inputs = new SessionInputService(root, { meta: id => id === meta.id ? meta : undefined,
    preflight: () => preflight(),
    send: async (id, payload) => {
      assert.equal(id, meta.id); sends++
      if (unknown) return false
      runs.push({ id: `run-${sends}`, sessionId: id, messageId: payload.messageId, status: 'running',
        steps: [{ messageId: payload.messageId, requestText: payload.text }] } as TaskRunRecord)
      meta.status = 'running'; return true
    },
    accepted: async record => runs.some(run => run.messageId === record.messageId && run.steps[0]?.requestText === record.payload.text) })
  const runtime: RoutineHeartbeatRuntime = { meta: id => id === meta.id ? meta : undefined, inputs, runs: async () => runs,
    result: (_session, id) => results.get(id),
    goalCheck: async (routine, record) => goalContinuationDecision(routine, record.id, context),
    goalReserve: record => reserveGoalContinuationTurn(root, record), goalSettle: record => settleGoalContinuationTurn(root, record) }
  const service = new RoutineHeartbeatService(root, runtime)
  const routine = await createRoutine(root, { id: 'goal-continuation-session-a', name: 'Continue goal', prompt: 'Make the next verified step', projectCwd: root,
    executionTarget: captureRoutineSessionTarget(meta), goalContinuation: { maxTurns }, schedule: 'every 1m', nextRunAt: 100 })
  const current = async () => (await listRoutines(root))[0]
  let tick = 0
  return { root, meta, context, runs, inputs, service, current, sends: () => sends,
    trigger: async () => service.trigger(await current(), 1000 + tick, ++tick),
    finish: async (text: string) => { const run = runs.at(-1)!; run.status = 'completed'; run.finishedAt = Date.now(); meta.status = 'idle'; results.set(run.messageId!, { text, isError: false }); await service.sweep() },
    unknown: () => { unknown = true }, preflight: (fn: () => Promise<void>) => { preflight = fn },
    restart: () => new RoutineHeartbeatService(root, runtime) }
}

async function main() {
  await check('goal continuation always requires a bounded turn limit', async () => {
    for (const value of [{}, { maxTurns: 0 }, { maxTurns: Infinity }, { maxTurns: 101 }]) assert.throws(() => normalizeRoutineGoalContinuation(value), /1–100/)
    assert.deepEqual(normalizeRoutineGoalContinuation({ maxTurns: 5 }), { maxTurns: 5 })
  })
  await check('same task continues across turns and persists the cap before dispatch', async () => {
    const f = await fixture(2), identity = { ...f.meta }
    const started = await f.trigger(); assert.equal(f.sends(), 1); assert.equal((await f.current()).goalContinuationState?.turns, 1)
    assert.equal(started.dispatchState, 'prompt_accepted')
    await f.finish('First deliverable'); await f.trigger(); assert.equal(f.sends(), 2)
    await f.finish('Second deliverable')
    const plan = await f.current(); assert.equal(plan.enabled, false); assert.equal(plan.goalContinuationState?.status, 'limited')
    await f.restart().sweep(); assert.equal(f.sends(), 2)
    assert.equal(f.meta.id, identity.id); assert.equal(f.meta.sdkSessionId, identity.sdkSessionId); assert.equal(f.meta.goalId, identity.goalId); assert.equal(f.meta.workItemId, identity.workItemId)
  })
  await check('canonical goal completion stops without a provider call or inventing acceptance', async () => {
    const f = await fixture(); f.context.goal!.status = 'completed'
    const record = await f.trigger(); assert.equal(record.status, 'succeeded'); assert.equal(f.sends(), 0)
    assert.equal(record.inboxStatus, 'skipped'); assert.equal(record.reviewDecision, undefined)
    assert.equal((await f.current()).goalContinuationState?.status, 'completed')
    assert.equal((await f.current()).enabled, false); assert.equal(f.context.goal!.acceptanceResult, undefined)
  })
  await check('approval waits in the original task and explicit pause prevents queued dispatch', async () => {
    const f = await fixture(); f.context.goal!.status = 'waiting_approval'
    const waiting = await f.trigger(); assert.equal(f.sends(), 0); assert.equal((await f.current()).enabled, true)
    assert.equal(waiting.inboxStatus, 'waiting_approval')
    await pauseSessionContinuations(f.root, f.meta.id); f.context.goal!.status = 'running'
    await f.restart().sweep(); assert.equal(f.sends(), 0)
    await updateRoutine(f.root, (await f.current()).id, { enabled: true }); await f.service.sweep()
    assert.equal(f.sends(), 1)
  })
  await check('budget exhaustion during authorization is checked again before sending', async () => {
    const f = await fixture(); f.preflight(async () => { f.context.budget.remainingState = 'exhausted' })
    await f.trigger(); assert.equal(f.sends(), 0); assert.equal((await f.current()).enabled, false)
    assert.equal((await f.current()).goalContinuationState?.turns, 0)
  })
  await check('a delivery date alone does not stop continuation, but billing expiry stops it without another turn', async () => {
    const f = await fixture()
    f.context.goal!.dueAt = Date.now() - 60_000
    await f.trigger()
    assert.equal(f.sends(), 1)
    await f.finish('One finished deliverable')
    f.context.goal!.budget = { billingDeadlineAt: Date.now() }
    await f.trigger()
    const stopped = await f.current()
    assert.equal(stopped.enabled, false)
    assert.equal(stopped.goalContinuationState?.status, 'limited')
    assert.match(stopped.goalContinuationState?.reason ?? '', /收费截止时间/)
    assert.equal(stopped.goalContinuationState?.turns, 1)
    await f.restart().sweep()
    assert.equal(f.sends(), 1)
  })
  await check('a new deadline while awaiting authorization prevents dispatch and turn reservation', async () => {
    const f = await fixture()
    f.preflight(async () => {
      f.context.budget.billingDeadlineAt = Date.now()
      f.context.budget.billingDeadlineState = 'active'
    })
    await f.trigger()
    assert.equal(f.sends(), 0)
    const stopped = await f.current()
    assert.equal(stopped.enabled, false)
    assert.match(stopped.goalContinuationState?.reason ?? '', /收费截止时间/)
    assert.equal(stopped.goalContinuationState?.turns, 0)
  })
  await check('unknown dispatch keeps the reserved turn and never replays after restart', async () => {
    const f = await fixture(); f.unknown(); await f.trigger()
    assert.equal((await f.current()).enabled, false); assert.equal((await f.current()).goalContinuationState?.turns, 1)
    await f.restart().sweep(); await f.restart().sweep(); assert.equal(f.sends(), 1)
    assert.equal((await listRoutineRuns(f.root))[0].heartbeat?.phase, 'needs_reconciliation')
  })
  await check('repeated identical results stop automatic looping', async () => {
    const f = await fixture(5); await f.trigger(); await f.finish('No additional progress')
    await f.trigger(); await f.finish('No additional progress')
    assert.equal((await f.current()).enabled, false); assert.equal((await f.current()).goalContinuationState?.status, 'stalled')
    await f.restart().sweep(); assert.equal(f.sends(), 2)
  })
  await check('create, adjust cap, pause while waiting, resume, exit and restore without losing the used turns', async () => {
    const f = await fixture(4)
    const original = await f.current()
    const identity = structuredClone(original.executionTarget)
    f.context.budget = { ...f.context.budget, remainingState:'available', limitUsd:7, remainingUsd:2 }
    await f.trigger()
    await f.finish('verified one')
    f.context.goal!.status = 'waiting_approval'
    const pending = await f.trigger()
    assert.equal(f.sends(),1)
    await pauseSessionContinuations(f.root,f.meta.id)
    await updateRoutine(f.root,original.id,{goalContinuation:{maxTurns:3},prompt:'Continue the same work after review'})
    f.context.goal!.status = 'running'
    await f.restart().sweep()
    assert.equal(f.sends(),1)
    let current = await f.current()
    assert.equal(current.enabled,false)
    assert.equal(current.goalContinuationState?.turns,1)
    await updateRoutine(f.root,original.id,{enabled:true})
    await f.restart().sweep()
    assert.equal(f.sends(),2)
    assert.equal(f.runs[1].steps[0].requestText,pending.heartbeat!.prompt)
    assert.equal((await f.current()).goalContinuationState?.turns,2)
    await f.finish('verified two')
    const cleared = await f.restart().retireSessionGoalMode(f.meta.id)
    assert.deepEqual(cleared.routineIds,[original.id])
    await f.restart().sweep()
    current = await f.current()
    assert.equal(current.enabled,false)
    assert.equal(current.goalContinuationState?.turns,2)
    assert.equal(current.goalContinuationState?.status,'exited')
    assert.equal(current.goalContinuationState?.generation,1)
    assert.equal(f.sends(),2)
    await updateRoutine(f.root,original.id,{enabled:true,goalContinuationState:{...current.goalContinuationState!,status:'active'}})
    await f.restart().sweep()
    assert.equal(f.sends(),2)
    await f.trigger()
    assert.equal(f.sends(),3)
    assert.equal(f.runs[2].steps[0].requestText,'Continue the same work after review')
    await f.finish('verified three')
    await f.restart().sweep()
    current = await f.current()
    assert.equal(current.goalContinuationState?.turns,3)
    assert.equal(current.goalContinuationState?.status,'limited')
    assert.equal(current.enabled,false)
    assert.deepEqual(current.executionTarget,identity)
    assert.equal(f.context.budget.remainingUsd,2)
    assert.equal(f.sends(),3)
  })
  await check('a queued approval resolved by canonical completion stops on restart without spending a turn', async () => {
    const f = await fixture()
    f.context.workItem!.status = 'waiting_approval'
    await f.trigger()
    assert.equal(f.sends(),0)
    f.context.goal!.status = 'completed'
    await f.restart().sweep()
    await f.restart().sweep()
    const plan = await f.current()
    assert.equal(plan.goalContinuationState?.status,'completed')
    assert.equal(plan.goalContinuationState?.turns,0)
    assert(!plan.enabled && !f.sends())
    assert.equal((await listRoutineRuns(f.root))[0].inboxStatus,'skipped')
  })
  await check('exit retires pending generation without re-queue on explicit resume', async () => {
    const f = await fixture()
    f.context.goal!.status = 'waiting_approval'
    const old = await f.trigger()
    await f.service.retireSessionGoalMode(f.meta.id)
    const stopped = await f.current()
    assert.equal(stopped.goalContinuationState?.turns,0)
    f.context.goal!.status = 'running'
    await updateRoutine(f.root,stopped.id,{enabled:true,goalContinuationState:{...stopped.goalContinuationState!,status:'active'}})
    await assert.rejects(reserveGoalContinuationTurn(f.root,old),/退出|旧排队/)
    await f.restart().sweep()
    assert.equal(f.sends(),0)
    await f.trigger()
    assert.equal(f.sends(),1)
    assert.equal((await f.current()).goalContinuationState?.turns,1)
    await f.finish('new generation only')
    await settleGoalContinuationTurn(f.root,{...old,status:'failed',error:'late old result'})
    assert.equal((await f.current()).enabled,true)
  })
  for (const reason of ['no-goal','wrong-project','different-item','plan','unknown-charge','missing-usage','awaiting-reconciliation','supervisor-paused'] as const) {
    await check('not eligible after restart: '+reason,async () => {
      const f = await fixture()
      if (reason==='no-goal') f.context.goal=undefined
      if (reason==='wrong-project') f.context.workspaceActive=false
      if (reason==='different-item') f.context.workItem!.goalId='redirected'
      if (reason==='plan') f.meta.taskStrategy='plan'
      if (reason==='unknown-charge') f.context.budget.uncertainCount=1
      if (reason==='missing-usage') f.context.budget.missingUsageRunCount=1
      if (reason==='awaiting-reconciliation') f.runs.push({status:'waiting_reconciliation'} as TaskRunRecord)
      if (reason==='supervisor-paused') f.context.supervisorRuns.push({status:'paused'} as GoalContinuationContext['supervisorRuns'][number])
      await f.trigger()
      await f.restart().sweep()
      assert.equal(f.sends(),0)
      assert.equal((await f.current()).enabled,false)
      assert.equal((await f.current()).goalContinuationState?.turns,0)
    })
  }
  await check('user pause while executing survives a late success, turn retained, no replay',async()=>{
    const f = await fixture()
    await f.trigger()
    await pauseSessionContinuations(f.root,f.meta.id)
    await f.finish('completed in flight')
    await f.restart().sweep()
    const current = await f.current()
    assert(!current.enabled)
    assert.equal(current.goalContinuationState?.status,'paused')
    assert.equal(current.goalContinuationState?.turns,1)
    assert.equal(f.sends(),1)
  })
  for (const effect of ['prepared','executing','waiting_reconciliation'] as const) {
    await check('a terminal task with an unsettled '+effect+' effect stops the next dispatch',async()=>{
      const f = await fixture()
      f.runs.push({id:'prior',sessionId:f.meta.id,status:'completed',steps:[],effects:[{status:effect}]} as unknown as TaskRunRecord)
      await f.trigger()
      await f.restart().sweep()
      assert.equal(f.sends(),0)
      assert.equal((await f.current()).enabled,false)
      assert.equal((await f.current()).goalContinuationState?.turns,0)
    })
  }
  await check('concurrent reservations, repeated confirmation and a late older receipt never lose a turn',async()=>{
    const f = await fixture(3)
    f.context.goal!.status='waiting_approval'
    const queued = await f.trigger()
    const sibling = {...queued,id:queued.id+'-new'}
    const results = await Promise.allSettled([queued,sibling].map(record=>reserveGoalContinuationTurn(f.root,record)))
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
    const [accepted,next] = results[0].status==='fulfilled' ? [queued,sibling] : [sibling,queued]
    await reserveGoalContinuationTurn(f.root,accepted)
    assert.equal((await f.current()).goalContinuationState?.turns,1)
    const first = {...accepted,status:'succeeded' as const,resultText:'first'}
    await Promise.all([settleGoalContinuationTurn(f.root,first),settleGoalContinuationTurn(f.root,first)])
    assert.equal((await f.current()).goalContinuationState?.repeatedResults,1)
    await assert.rejects(reserveGoalContinuationTurn(f.root,first),/已结束/)
    await reserveGoalContinuationTurn(f.root,next)
    await settleGoalContinuationTurn(f.root,{...next,status:'succeeded',resultText:'next'})
    const before = (await f.current()).goalContinuationState
    await settleGoalContinuationTurn(f.root,{...first,status:'failed',error:'stale'})
    assert.deepEqual((await f.current()).goalContinuationState,before)
    assert.equal(before?.turns,2)
    assert.equal(f.sends(),0)
  })
  await check('exit in flight keeps the spent turn and permits only a fresh occurrence once the old result is known',async()=>{
    const f = await fixture(3)
    await f.trigger()
    const cleared = await f.service.retireSessionGoalMode(f.meta.id)
    assert.equal(cleared.pendingInputIds.length,1)
    await f.finish('old request completed after exit')
    const retired = await f.current()
    assert.equal(retired.goalContinuationState?.status,'exited')
    assert.equal(retired.goalContinuationState?.turns,1)
    await updateRoutine(f.root,retired.id,{enabled:true,goalContinuationState:{...retired.goalContinuationState!,status:'active'}})
    await f.restart().sweep()
    assert.equal(f.sends(),1)
    await f.trigger()
    assert.equal(f.sends(),2)
    await f.finish('current generation')
    assert.equal((await f.current()).goalContinuationState?.turns,2)
  })
  await check('late user pause and completion serialize, with no additional delivery',async()=>{
    const f = await fixture()
    await f.trigger()
    await Promise.all([f.finish('complete'),pauseSessionContinuations(f.root,f.meta.id)])
    const plan = await f.current()
    assert(!plan.enabled)
    assert.equal(plan.goalContinuationState?.status,'paused')
    assert.equal(plan.goalContinuationState?.turns,1)
    assert(plan.goalContinuationState?.resultRunId)
    await f.restart().sweep()
    assert.equal(f.sends(),1)
  })
  await check('a committed completion affects only its own project, goal and work item',async()=>{
    const f = await fixture()
    const scope = { projectId:f.meta.workspaceId!, goalId:f.meta.goalId!, workItemId:f.meta.workItemId! }
    for (const key of Object.keys(scope)) {
      await stopCompletedGoalContinuations(f.root, { ...scope, [key]:'other' })
      assert((await f.current()).enabled)
    }
    await stopCompletedGoalContinuations(f.root, scope)
    const done = await f.current()
    assert(!done.enabled)
    assert.equal(done.goalContinuationState?.status,'completed')
    await assert.rejects(f.trigger(), /暂停/)
    assert.equal(f.sends(),0)
  })
  await check('a completion between queue and dispatch cancels only the unsent input on restart',async()=>{
    const f = await fixture()
    f.preflight(()=>stopCompletedGoalContinuations(f.root,{projectId:f.meta.workspaceId!,goalId:f.meta.goalId!}))
    await f.trigger()
    await f.restart().sweep()
    assert.equal(f.sends(),0)
    assert.deepEqual((await f.inputs.list(f.meta.id)).map(i=>i.phase),['cancelled'])
    const plan = await f.current()
    assert(!plan.enabled)
    assert.equal(plan.goalContinuationState?.status,'completed')
    assert.equal(plan.goalContinuationState?.turns,0)
    assert.equal((await listRoutineRuns(f.root))[0].status,'succeeded')
    assert.equal((await listRoutineRuns(f.root))[0].inboxStatus,'skipped')
  })
  await check('a racing final reply and completion stay stopped across repeated settlement and restart',async()=>{
    const f = await fixture(1)
    const scope = {projectId:f.meta.workspaceId!,goalId:f.meta.goalId!}
    await f.trigger()
    await Promise.all([f.finish('last receipt'),stopCompletedGoalContinuations(f.root,scope)])
    const [run] = await listRoutineRuns(f.root)
    const before = (await f.current()).goalContinuationState
    assert.equal(before?.resultRunId,run.id)
    assert.equal(before?.turns,1)
    assert.equal(before?.status,'completed')
    await settleGoalContinuationTurn(f.root,{...run,status:'failed',error:'late duplicate'})
    await stopCompletedGoalContinuations(f.root,scope)
    await f.restart().sweep()
    assert.deepEqual((await f.current()).goalContinuationState,before)
    assert(!(await f.current()).enabled)
    assert.equal(f.sends(),1)
  })
  console.log(`goal-continuation-required: ${checks}/${checks}; real Routine and SessionInput stores; local execution boundary only; no Provider calls`)
}
main().finally(() => roots.forEach(root => rmSync(root, { recursive: true, force: true }))).catch(error => { console.error(error); process.exitCode = 1 })

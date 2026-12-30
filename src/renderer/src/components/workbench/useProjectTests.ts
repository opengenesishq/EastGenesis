import { useEffect, useRef, useState } from 'react'
import type { ProjectTestActivity, ProjectTestCommand, ProjectTestRunResult, SessionMeta } from '../../../../shared/types'
import { useStore } from '../../store'
import { observeProjectChanges } from '../../store/project-test-review'

export type ProjectTestOutputStream = 'stdout' | 'stderr'

export interface ProjectTestsController {
  activeId: string | null
  commands: ProjectTestCommand[]
  loading: boolean
  error: string
  result: ProjectTestRunResult | null
  stale: boolean
  runningCommandId: string | null
  cancelPending: boolean
  finalizing: boolean
  canCancel: boolean
  otherOutcome: ProjectTestActivity['outcome']
  stream: ProjectTestOutputStream
  runningHere: boolean
  refresh(): Promise<void>
  run(command: ProjectTestCommand): Promise<void>
  cancel(): Promise<void>
  setStream(stream: ProjectTestOutputStream): void
  invalidate(): void
}

function projectView(id: string | null, meta?: SessionMeta): string {
  return JSON.stringify([id, meta?.createdAt, meta?.cwd, meta?.projectId, meta?.workspaceId, meta?.goalId,
    meta?.workItemId, meta?.parentSessionId, meta?.orchestrationId, meta?.childTaskId, meta?.isolated,
    meta?.worktreePath, meta?.worktreeState, meta?.branch, meta?.status === 'closed',
    meta?.executionEnvironment?.kind === 'wsl' ? meta.executionEnvironment : null])
}

// Renderer-only invalidation. A matching path is never a grant or a reason
// to reuse another session's test. Keep separate managed trees independent.
function directory(path?: string): string | undefined {
  if (!path) return
  const windows = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(path)
  if (!windows && !path.startsWith('/')) return
  const normalized = windows ? path.replaceAll('\\', '/').toLowerCase() : path
  if (normalized.split('/').some(item => item === '.' || item === '..')) return
  return normalized.replace(/\/+$/, '') + '/'
}

function overlaps(active?: SessionMeta, peer?: SessionMeta): boolean {
  if (!active || !peer) return false
  const a = active.executionEnvironment, b = peer.executionEnvironment
  if (a?.kind === 'wsl' || b?.kind === 'wsl') {
    if (a?.kind !== 'wsl' || b?.kind !== 'wsl' || a.distribution !== b.distribution) return false
  }
  const left = directory(active.cwd), right = directory(peer.cwd)
  if (!left || !right || (!left.startsWith(right) && !right.startsWith(left))) return false
  const leftTree = directory(active.worktreePath), rightTree = directory(peer.worktreePath)
  if (leftTree && rightTree && leftTree !== rightTree) return false
  return (!leftTree || right.startsWith(leftTree)) && (!rightTree || left.startsWith(rightTree))
}

export function useProjectTests(): ProjectTestsController {
  const activeId = useStore((state) => state.activeId)
  const owner = useStore(state => projectView(state.activeId, state.activeId ? state.sessions[state.activeId]?.meta : undefined))
  const currentOwner = useRef(owner)
  currentOwner.current = owner
  const [commands, setCommands] = useState<ProjectTestCommand[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [saved, setResult] = useState<{ owner: string; value: ProjectTestRunResult } | null>(null)
  const result = saved?.owner === owner ? saved.value : null
  const [stale, setStale] = useState(false)
  const [activity, setActivity] = useState<ProjectTestActivity | null>(null)
  const [starting, setStarting] = useState<string | null>(null)
  const [otherOutcome, setOtherOutcome] = useState<ProjectTestActivity['outcome']>()
  const [cancelPending, setCancelPending] = useState(false)
  const [stream, setStream] = useState<ProjectTestOutputStream>('stdout')
  const discoverySequence = useRef(0)
  const localRuns = useRef(new Map<string, string>())
  const latestRequest = useRef<string | undefined>(undefined)
  const completedHere = useRef<{ requestId: string; commandId: string } | undefined>(undefined)
  const stalePending = useRef(new Set<string>())
  const revision = useRef(0)
  const activeSessionId = useRef(activeId)
  activeSessionId.current = activeId

  const refreshSession = async (sessionId: string): Promise<void> => {
    if (currentOwner.current !== owner) return
    const sequence = ++discoverySequence.current
    setLoading(true); setError('')
    try {
      const discovered = await window.agentDesk.discoverProjectTests(sessionId)
      if (sequence !== discoverySequence.current || currentOwner.current !== owner) return
      setCommands(discovered.commands)
      if (!discovered.ok) setError(discovered.error ?? 'Test discovery failed')
    } catch (caught) {
      if (sequence === discoverySequence.current && currentOwner.current === owner) setError(errorMessage(caught))
    } finally {
      if (sequence === discoverySequence.current) setLoading(false)
    }
  }

  useEffect(() => observeProjectChanges(id => {
    const active = activeSessionId.current
    if (!active || currentOwner.current !== owner) return
    if (id !== active) {
      const { sessions } = useStore.getState()
      if (!overlaps(sessions[active]?.meta, sessions[id]?.meta)) return
    }
    revision.current++
    if (result || localRuns.current.has(active)) setStale(true)
  }), [result, owner])

  useEffect(() => {
    revision.current++
    discoverySequence.current += 1
    setCommands([]); setError(''); setResult(null); setStale(false)
    latestRequest.current = undefined
    completedHere.current = undefined
    stalePending.current.clear()
    setOtherOutcome(undefined); setCancelPending(false); setActivity(null)
    setStarting(activeId ? localRuns.current.get(activeId) ?? null : null)
    if (!activeId) { setLoading(false); return }
    void refreshSession(activeId)
    // Subscribe before requesting a snapshot. A delayed snapshot must not
    // resurrect a run that stopped while this panel was opening.
    let changed = false
    const observe = (item: ProjectTestActivity) => {
      if (item.sessionId !== activeId || currentOwner.current !== owner) return
      if (item.phase === 'stale') {
        const completed = completedHere.current
        if (completed?.requestId === item.requestId && completed.commandId === item.commandId &&
            latestRequest.current === item.requestId) setStale(true)
        // A preflight may finish before the IPC promise delivers the result.
        // A late success for that same request still belongs to the old revision.
        if (localRuns.current.get(activeId) === item.commandId) {
          const pending = stalePending.current
          if (pending.size >= 8 && !pending.has(item.requestId)) {
            const old = [...pending].find(id => id !== latestRequest.current)
            if (old !== undefined) pending.delete(old)
          }
          pending.add(item.requestId)
        }
        return
      }
      changed = true
      if (item.phase === 'finished') {
        if (latestRequest.current && latestRequest.current !== item.requestId) return
        latestRequest.current = item.requestId
        setActivity(null); setCancelPending(false)
        if (completedHere.current?.requestId !== item.requestId) {
          setResult(null); setOtherOutcome(item.outcome)
        }
        return
      }
      if (completedHere.current?.requestId === item.requestId) return
      latestRequest.current = item.requestId
      setActivity(item); setCancelPending(item.phase === 'stopping'); setOtherOutcome(undefined)
      setResult(null); setStale(false); setError('')
    }
    const unsubscribe = window.agentDesk.onProjectTestActivity(observe, true)
    void window.agentDesk.getProjectTestActivity(activeId).then(item => {
      if (item && !changed) observe(item)
    }).catch(caught => {
      if (!changed && currentOwner.current === owner) setError(errorMessage(caught))
    })
    return () => { changed = true; unsubscribe() }
  }, [activeId, owner])

  const current = activity?.sessionId === activeId ? activity : null
  const runningCommandId = current?.commandId ?? starting
  const run = async (command: ProjectTestCommand): Promise<void> => {
    if (!activeId || currentOwner.current !== owner || current || localRuns.current.has(activeId)) return
    const sessionId = activeId
    const started = revision.current
    const previousRequest = latestRequest.current
    stalePending.current.clear()
    localRuns.current.set(sessionId, command.id)
    setStarting(command.id); setResult(null); setOtherOutcome(undefined); setError(''); setStale(false); setStream('stdout')
    try {
      const next = await window.agentDesk.runProjectTest(sessionId, command.id)
      // Only the caller receives an IPC result bearing the main process's
      // request ID. The same command can be clicked in two views at once.
      if (currentOwner.current === owner && next.requestId && next.commandId === command.id &&
          (!latestRequest.current || latestRequest.current === previousRequest || latestRequest.current === next.requestId)) {
        completedHere.current = { requestId: next.requestId, commandId: next.commandId }
        latestRequest.current = next.requestId
        setOtherOutcome(undefined); setActivity(null); setCancelPending(false)
        setResult({ owner, value: next })
        setStale(started !== revision.current || stalePending.current.has(next.requestId))
        setStream(next.stderr && !next.stdout ? 'stderr' : 'stdout')
      }
    } catch (caught) {
      if (currentOwner.current === owner &&
          (latestRequest.current === previousRequest || !/already running/i.test(errorMessage(caught)))) setError(errorMessage(caught))
    } finally {
      localRuns.current.delete(sessionId)
      if (activeSessionId.current === sessionId) setStarting(null)
    }
  }

  const cancel = async (): Promise<void> => {
    const running = current
    if (running?.phase !== 'running' || cancelPending || currentOwner.current !== owner ||
        latestRequest.current !== running.requestId) return
    setCancelPending(true)
    try {
      const ok = await window.agentDesk.cancelProjectTest(running.sessionId, running.requestId)
      if (!ok && currentOwner.current === owner && latestRequest.current === running.requestId) {
        setCancelPending(false)
      }
    } catch (caught) {
      if (currentOwner.current === owner && latestRequest.current === running.requestId) {
        setError(errorMessage(caught)); setCancelPending(false)
      }
    }
  }

  return {
    activeId, commands, loading, error, result, stale, runningCommandId, cancelPending, stream,
    runningHere: Boolean(runningCommandId), canCancel: current?.phase === 'running' && !cancelPending,
    finalizing: current?.phase === 'finalizing', otherOutcome,
    refresh: () => activeId ? refreshSession(activeId) : Promise.resolve(),
    run, cancel, setStream, invalidate: () => setStale(true)
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

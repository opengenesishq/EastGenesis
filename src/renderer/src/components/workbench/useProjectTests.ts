import { useEffect, useRef, useState } from 'react'
import type { ProjectTestActivity, ProjectTestCommand, ProjectTestRunResult } from '../../../../shared/types'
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

export function useProjectTests(): ProjectTestsController {
  const activeId = useStore((state) => state.activeId)
  const [commands, setCommands] = useState<ProjectTestCommand[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ProjectTestRunResult | null>(null)
  const [stale, setStale] = useState(false)
  const [activity, setActivity] = useState<ProjectTestActivity | null>(null)
  const [starting, setStarting] = useState<string | null>(null)
  const [otherOutcome, setOtherOutcome] = useState<ProjectTestActivity['outcome']>()
  const [cancelPending, setCancelPending] = useState(false)
  const [stream, setStream] = useState<ProjectTestOutputStream>('stdout')
  const discoverySequence = useRef(0)
  const localRuns = useRef(new Map<string, string>())
  const latestRequest = useRef<string | undefined>(undefined)
  const completedHere = useRef<string | undefined>(undefined)
  const revision = useRef(0)
  const activeSessionId = useRef(activeId)
  activeSessionId.current = activeId

  const refreshSession = async (sessionId: string): Promise<void> => {
    const sequence = ++discoverySequence.current
    setLoading(true); setError('')
    try {
      const discovered = await window.agentDesk.discoverProjectTests(sessionId)
      if (sequence !== discoverySequence.current) return
      setCommands(discovered.commands)
      if (!discovered.ok) setError(discovered.error ?? 'Test discovery failed')
    } catch (caught) {
      if (sequence === discoverySequence.current) setError(errorMessage(caught))
    } finally {
      if (sequence === discoverySequence.current) setLoading(false)
    }
  }

  useEffect(() => observeProjectChanges(id => {
    if (id !== activeSessionId.current) return
    revision.current++
    if (result || localRuns.current.has(id)) setStale(true)
  }), [result])

  useEffect(() => {
    revision.current++
    discoverySequence.current += 1
    setCommands([]); setError(''); setResult(null); setStale(false)
    latestRequest.current = undefined
    completedHere.current = undefined
    setOtherOutcome(undefined); setCancelPending(false); setActivity(null)
    setStarting(activeId ? localRuns.current.get(activeId) ?? null : null)
    if (!activeId) return
    void refreshSession(activeId)
    // Subscribe before requesting a snapshot. A delayed snapshot must not
    // resurrect a run that stopped while this panel was opening.
    let changed = false
    const observe = (item: ProjectTestActivity) => {
      if (item.sessionId !== activeId || activeSessionId.current !== activeId) return
      changed = true
      if (item.phase === 'finished') {
        if (latestRequest.current && latestRequest.current !== item.requestId) return
        latestRequest.current = item.requestId
        setActivity(null); setCancelPending(false)
        if (completedHere.current !== item.requestId) {
          setResult(null); setOtherOutcome(item.outcome)
        }
        return
      }
      if (completedHere.current === item.requestId) return
      latestRequest.current = item.requestId
      setActivity(item); setCancelPending(item.phase === 'stopping'); setOtherOutcome(undefined)
      setResult(null); setStale(false); setError('')
    }
    const unsubscribe = window.agentDesk.onProjectTestActivity(observe)
    void window.agentDesk.getProjectTestActivity(activeId).then(item => {
      if (item && !changed) observe(item)
    }).catch(caught => {
      if (!changed && activeSessionId.current === activeId) setError(errorMessage(caught))
    })
    return () => { changed = true; unsubscribe() }
  }, [activeId])

  const current = activity?.sessionId === activeId ? activity : null
  const runningCommandId = current?.commandId ?? starting
  const run = async (command: ProjectTestCommand): Promise<void> => {
    if (!activeId || activeSessionId.current !== activeId || current || localRuns.current.has(activeId)) return
    const sessionId = activeId
    const started = revision.current
    const previousRequest = latestRequest.current
    localRuns.current.set(sessionId, command.id)
    setStarting(command.id); setResult(null); setOtherOutcome(undefined); setError(''); setStale(false); setStream('stdout')
    try {
      const next = await window.agentDesk.runProjectTest(sessionId, command.id)
      // Only the caller receives an IPC result bearing the main process's
      // request ID. The same command can be clicked in two views at once.
      if (activeSessionId.current === sessionId && next.requestId &&
          (!latestRequest.current || latestRequest.current === previousRequest || latestRequest.current === next.requestId)) {
        completedHere.current = next.requestId
        latestRequest.current = next.requestId
        setOtherOutcome(undefined); setActivity(null); setCancelPending(false)
        setResult(next); setStale(started !== revision.current)
        setStream(next.stderr && !next.stdout ? 'stderr' : 'stdout')
      }
    } catch (caught) {
      if (activeSessionId.current === sessionId &&
          (latestRequest.current === previousRequest || !/already running/i.test(errorMessage(caught)))) setError(errorMessage(caught))
    } finally {
      localRuns.current.delete(sessionId)
      if (activeSessionId.current === sessionId) setStarting(null)
    }
  }

  const cancel = async (): Promise<void> => {
    const running = current
    if (running?.phase !== 'running' || cancelPending || activeSessionId.current !== running.sessionId ||
        latestRequest.current !== running.requestId) return
    setCancelPending(true)
    try {
      const ok = await window.agentDesk.cancelProjectTest(running.sessionId, running.requestId)
      if (!ok && activeSessionId.current === running.sessionId && latestRequest.current === running.requestId) {
        setCancelPending(false)
      }
    } catch (caught) {
      if (activeSessionId.current === running.sessionId && latestRequest.current === running.requestId) {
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

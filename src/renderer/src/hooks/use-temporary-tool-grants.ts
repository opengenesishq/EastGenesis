import { useCallback, useEffect, useRef, useState } from 'react'
import type { ToolCapabilityGrantView } from '../../../shared/types'
import { useStore } from '../store'

type Grant = ToolCapabilityGrantView
const CHANNEL = 'caogen:temporary-tool-grants'

async function readGrants(sessionId?: string): Promise<Grant[]> {
  const grants = await window.agentDesk.listToolCapabilityGrants()
  const now = Date.now()
  return grants.filter(grant => grant.expiresAt > now && (sessionId === undefined || grant.sessionId === sessionId))
    .sort((a, b) => a.expiresAt - b.expiresAt || a.id.localeCompare(b.id))
}

// Every window reads its own inventory over the existing desktop API. The channel
// carries only an invalidation signal, never grant data or permission decisions.
export function useTemporaryToolGrants(scope: 'all' | { sessionId: string }, active = true) {
  const global = scope === 'all'
  const sessionId = global ? undefined : scope.sessionId
  const zh = useStore(state => state.settings.language === 'zh')
  const pending = useStore(state => sessionId ? state.sessions[sessionId]?.pendingPermissions : undefined)
  const [grants, setGrants] = useState<Grant[]>([])
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const generation = useRef(0)
  const mutation = useRef<symbol | undefined>(undefined)
  const channel = useRef<BroadcastChannel | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    if (!active) return
    const request = ++generation.current
    try {
      const current = await readGrants(sessionId)
      if (request !== generation.current) return
      setGrants(current)
      setLoaded(true)
      setError('')
    } catch {
      if (request !== generation.current) return
      setGrants([])
      setLoaded(false)
      setError(zh ? '临时授权状态暂时无法确认，请刷新重试。' : 'Temporary access could not be verified. Refresh to retry.')
    }
  }, [active, sessionId, zh])

  useEffect(() => {
    setGrants([])
    setLoaded(false)
    setNotice('')
    setError('')
    setBusy(false)
    if (!active) return
    const update = (): void => { void refresh() }
    const bus = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null
    channel.current = bus
    if (bus) bus.onmessage = update
    window.addEventListener('focus', update)
    // Settings can stay open while a detached window approves a new operation.
    const unsubscribe = global ? window.agentDesk.onSessionEvent?.((_id, event) => {
      if (event.kind === 'permission-resolved' && event.behavior === 'allow') update()
    }) : undefined
    return () => {
      generation.current++
      mutation.current = undefined
      unsubscribe?.()
      window.removeEventListener('focus', update)
      bus?.close()
      channel.current = null
    }
  }, [active, global, refresh])
  useEffect(() => { void refresh() }, [refresh, pending])
  useEffect(() => {
    if (!active || !grants.length) return
    const timer = window.setTimeout(() => {
      const now = Date.now()
      setGrants(current => current.filter(g => g.expiresAt > now))
      void refresh()
    }, Math.max(0, grants[0].expiresAt - Date.now()) + 50)
    return () => window.clearTimeout(timer)
  }, [active, grants, refresh])

  const revoke = async (selected?: Grant): Promise<void> => {
    if (!active || mutation.current) return
    const request = Symbol()
    mutation.current = request
    generation.current++
    setBusy(true)
    setError('')
    setNotice('')
    let failed = false
    try {
      if (global && !selected) await window.agentDesk.revokeAllToolCapabilityGrants()
      else {
        // Batch revocation from a task is always limited to its fresh, filtered inventory.
        const targets = selected ? [selected] : await readGrants(sessionId)
        if (!global && targets.some(grant => grant.sessionId !== sessionId)) throw Error('Task mismatch')
        const results = await Promise.allSettled(targets.map(grant => window.agentDesk.revokeToolCapabilityGrant(grant.id)))
        failed = results.some(result => result.status === 'rejected')
      }
    } catch { failed = true }
    // A false result can mean the grant already expired or another window revoked
    // it. Always re-read, even when a subset of a batch failed.
    const bus = channel.current
    if (bus) bus.postMessage('refresh')
    else if (typeof BroadcastChannel === 'function') {
      const pulse = new BroadcastChannel(CHANNEL)
      pulse.postMessage('refresh')
      pulse.close()
    }
    if (mutation.current !== request) return
    await refresh()
    if (mutation.current !== request) return
    mutation.current = undefined
    setBusy(false)
    if (failed) setError(zh ? '部分临时授权未能撤销，请刷新后重试。' : 'Some grants could not be revoked. Refresh and retry.')
    else setNotice(zh ? '所选临时授权已撤销或到期。后续操作将重新按权限规则判断。' : 'Selected grants were revoked or expired. Future actions will follow the current permission rules.')
  }
  return { grants, loaded, busy, error, notice, refresh, revoke }
}

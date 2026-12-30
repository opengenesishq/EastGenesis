import { setTimeout as pause } from 'node:timers/promises'
import type { DesktopControl, PracticeKind, PracticeResult } from '../../shared/desktop-assist-types'

/** Non-persistent, main-only. This anonymous UIA identity is never shared
 * with the renderer or model. It cannot authorize an action. */
export interface PracticeHint {
  scope: string
  kind: PracticeKind
  baseline: string
}

function validState(kind:PracticeKind, state:unknown):state is string {
  if (typeof state !== 'string') return false
  if (kind==='toggle') return ['On','Off','Indeterminate'].includes(state)
  if (kind==='select') return state==='selected' || state==='unselected'
  return kind==='scroll' && /^\d{1,3}(?:\.\d)?$/.test(state) && Number(state)<=100
}

export function practiceHint(control:DesktopControl, scope?:string):PracticeHint|undefined {
  const kind = control.actions.find(a=>a==='toggle' || a==='select' || a==='scroll')
  if (!scope || !/^[A-F0-9]{64}$/.test(scope) || !kind || control.actions.includes('set') ||
      !validState(kind,control.state)) return
  return { scope, kind, baseline:control.state }
}

export function comparePracticeState(hint:PracticeHint, current:unknown):PracticeResult|undefined {
  const { kind, baseline } = hint
  if (!validState(kind,baseline) || !validState(kind,current)) return 'unavailable'
  if (current===baseline) return
  if (kind==='toggle') return current==='On' ? 'on' : current==='Off' ? 'off' : 'mixed'
  if (kind==='select') return current==='selected' ? 'selected' : 'unselected'
  if (Number(current)!==Number(baseline)) return Number(current)>Number(baseline) ? 'down' : 'up'
}

/** Two matching observations avoid announcing a one-frame update as stable.
 * No image request, UI mutation, transcript entry or model call. */
export async function watchPractice(hint:PracticeHint, read:()=>Promise<unknown>,
  permitted:()=>boolean, signal:AbortSignal, durationMs=30_000, intervalMs=900):Promise<PracticeResult> {
  const deadline = performance.now()+Math.min(30_000,Math.max(0,durationMs))
  let previous:unknown
  try {
    while (!signal.aborted && performance.now()<deadline) {
      if (!permitted()) return 'unavailable'
      const state=await read()
      if (signal.aborted) return 'cancelled'
      if (!permitted()) return 'unavailable'
      if (performance.now()>=deadline) return 'timeout'
      const result=comparePracticeState(hint,state)
      if (result==='unavailable' || (result && previous===state)) return result
      previous=state
      await pause(Math.min(intervalMs, Math.max(0,deadline-performance.now())),undefined,{signal})
    }
  } catch { return signal.aborted ? 'cancelled' : 'unavailable' }
  return signal.aborted ? 'cancelled' : 'timeout'
}

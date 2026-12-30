import type { DesktopObservation, DesktopPollToken } from '../../shared/desktop-assist-types'
import type { ControlMap } from './controls'
import type { NativeView } from './windows-bridge'

export interface FollowSelection {
  selected?: ControlMap
  lastPoll?: number
  poll?: DesktopPollToken & { cancelled:boolean }
}

/** The sender has already selected its own picker. Never cancel a later poll
 * of the same revision, another target, or the entire picker by mistake. */
export function cancelDesktopPoll(picker: FollowSelection | undefined, raw: object): void {
  const token = raw as Partial<DesktopPollToken>
  const poll = picker?.poll
  if (poll && poll.pollId===token.pollId && poll.target===token.target && poll.revision===token.revision) {
    poll.cancelled = true
  }
}

export async function followDesktopSelection(
  picker: FollowSelection,
  map: ControlMap,
  raw: object,
  observe: (image:boolean) => Promise<NativeView>,
  verify: (current:ControlMap) => void
): Promise<DesktopObservation | undefined> {
  verify(map)
  const {pollId} = raw as Partial<DesktopPollToken>
  if (pollId!==undefined && (typeof pollId!=='string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(pollId))) {
    throw new Error('无效的跟随请求。')
  }
  if (picker.lastPoll && Date.now()-picker.lastPoll<750) throw new Error('刷新过于频繁。')
  picker.lastPoll=Date.now()
  const {target,revision}=map.observation
  const poll=picker.poll=pollId ? {target:target.key,revision,pollId,cancelled:false} : undefined
  const requireFollowing = (): void => {
    // A known change invalidates the previous view even if the user paused
    // before requesting pixels or while those pixels were in flight.
    if (poll?.cancelled) {
      picker.selected=undefined
      throw new Error('跟随已暂停，窗口有变化，请重新选择。')
    }
  }
  try {
    const current=await observe(false)
    verify(map)
    if (current.version===map.version) return
    requireFollowing()
    const view=await observe(true)
    verify(map)
    requireFollowing()
    if (view.version===map.version) return
    const next=map.follow(view)
    verify(next)
    const preview=next.compare(map)
    picker.selected=next
    return preview
  } finally {
    if (picker.poll===poll) picker.poll=undefined
  }
}

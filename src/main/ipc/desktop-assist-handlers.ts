import { randomUUID } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { setTimeout as pause } from 'node:timers/promises'
import { BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { DesktopAssistEvent, DesktopAssistRequest, DesktopObservation, DesktopTarget } from '../../shared/desktop-assist-types'
import { AUTO_MODEL } from '../../shared/types'
import { desktopWindowRole } from '../desktop-window-registry'
import { getSettings } from '../settings'
import { evaluateToolPermission } from '../permission/tool-permission'
import { getProvider, getProviderConnectionIdentity, listProviders } from '../providers'
import { resolveProviderRuntimeTarget } from '../provider/providerRuntimeTarget'
import type { ProviderConnectionIdentity } from '../../shared/provider-connection-identity'
import { sessionManager } from '../sessionManager'
import { ControlMap, DesktopMission, desktopPrompt, projectTarget } from '../desktop-assist/controls'
import { cancelDesktopPoll, followDesktopSelection, type FollowSelection } from '../desktop-assist/follow'
import { DesktopBridgeError, WindowsAssistBridge, type NativeTarget, type NativeView } from '../desktop-assist/windows-bridge'
import { offlineSpeech } from '../desktop-assist/offline-speech'
import { PracticeAudio } from '../desktop-assist/practice-audio'
import { canReviewPracticeStep, practiceInstruction } from '../../shared/desktop-practice-handoff'
import type { PracticeReview, PracticeHandoff } from '../../shared/desktop-assist-types'
import { practicePosition } from '../../shared/desktop-practice-guide'
import type { PracticeAudioRequest,PracticeAudioReply,PracticePosition,ChecklistMark } from '../../shared/desktop-assist-types'
import { PracticeChecklist } from '../desktop-assist/checklist'
import { CHECKLIST_DURATION, type ChecklistRequest, type ChecklistSnapshot } from '../../shared/desktop-assist-types'
import { watchPractice, type PracticeHint } from '../desktop-assist/practice'
import type { LocalSpeechInput, PracticeResult } from '../../shared/desktop-assist-types'
import { DesktopIndicators } from '../desktop-assist/indicators'
import { endDesktopTurn, registerDesktopTurn, stopDesktopTurn } from '../desktop-assist/runtime'
import { assertTrustedWorkflowLedgerSender } from './workflow-ledger-handlers'
import { createUnassignedSession } from './unassigned-session'

export type DesktopAssistAction = 'list' | 'observe' | 'poll' | 'reopen' | 'point' | 'release' | 'start' | 'stop' | 'speech' | 'cancel-speech' | 'practice' | 'stop-practice' | 'checklist' | 'checklist-poll' | 'practice-audio' | 'review-practice'
interface Choice { native: NativeTarget; display: DesktopTarget; previewStarted?: boolean }
interface Picker extends FollowSelection {
  owner: WebContents
  bridge: WindowsAssistBridge
  indicators: DesktopIndicators
  choices: Map<string,Choice>
  connections:Map<string,ProviderConnectionIdentity>
  timer: NodeJS.Timeout
  step?: Omit<PracticeReview, 'view'> & { ref:string; zh:boolean }
  detachReview?: () => void
  busy: boolean
  starting?: boolean
  preview?: AbortController
  speech?: AbortController
  checklist?:{plan:PracticeChecklist;target:NativeTarget;key:string;last?:number;zh:boolean
    guide?:ChecklistRequest['guide'];position?:PracticePosition;mark?:ChecklistMark;audio?:PracticeAudio;live?:boolean;detach?:()=>void}
}
interface Running {
  owner: WebContents
  id: string
  takeOver(): void
}
function canInspect(target: NativeTarget, toolName = 'gui_list_windows'): boolean {
  const settings = getSettings()
  return settings.sandboxMode !== 'disabled' && !settings.limitedFileExecutionEnabled && settings.driveMode !== 'spark' &&
    evaluateToolPermission(settings, { toolName, input:{}, cwd:'', desktopWindow:target }).kind !== 'deny'
}
function requireInspection(target: NativeTarget, toolName?: string): void {
  if (!canInspect(target,toolName)) throw new Error('当前权限规则不允许读取或标注此窗口。')
}
const pickers = new Map<WebContents, Picker>()
const observed = new WeakSet<WebContents>()
let running: Running | undefined
let preparing: Picker | undefined
// Only the most recent window may be offered locally for a short follow-up.
// A practice hint contains an opaque control identity and an enumerated or
// numeric state. Opening a one-shot check requires an explicit user action.
let recent: { owner: WebContents; id: string; target: NativeTarget; until: number; steadyUntil: number; timer: NodeJS.Timeout
  phase:'stopped'|'ended'; sequence:number; hint?: PracticeHint; watch?: AbortController; dismiss?: () => void } | undefined
let revokeGeneration = 0
// Only for disposal, never an admission or permission check. A detached
// observer or failed worker cannot keep another owner's grant alive.
function dispose(operation?: () => void): void {
  try { operation?.() } catch { /* continue retiring the other resources */ }
}
function returnTimeLeft(prior: NonNullable<typeof recent>): number {
  const left = Math.min(prior.until - Date.now(), prior.steadyUntil - performance.now())
  if (left > 0 && recent === prior) return left
  if (recent === prior) clearRecent()
  return 0
}
function clearRecent(): void {
  const prior=recent
  if (!prior) return
  recent = undefined
  clearTimeout(prior.timer)
  prior.watch?.abort()
  dispose(prior.dismiss)
}

const pickerStops = ['revoked','released','superseded','navigation','renderer-gone','expired'] as const
type PickerStop = typeof pickerStops[number]
function discard(owner: WebContents, expected?: Picker, reason: PickerStop = 'revoked'): void {
  const picker = pickers.get(owner)
  if (!picker || (expected && picker !== expected)) return
  pickers.delete(owner)
  disposePicker(picker,reason)
}
function disposePicker(picker:Picker, reason:PickerStop): void {
  const {owner,checklist}=picker
  clearTimeout(picker.timer)
  picker.selected = undefined
  picker.checklist=undefined
  picker.connections.clear()
  picker.choices.clear()
  picker.preview?.abort(reason)
  dispose(picker.detachReview)
  picker.speech?.abort()
  dispose(()=>picker.bridge.close())
  dispose(()=>picker.indicators.close())
  if(checklist?.audio){
    dispose(()=>checklist.audio?.close())
    dispose(()=>{if(!owner.isDestroyed())owner.send('desktop-assist:practice-audio-end',checklist.plan.id)})
  }
  dispose(checklist?.detach)
}
// A submitted preview leaves the picker map before the session's send queue
// admits it. Closing that same dialog must also revoke this pending grant.
function releasePicker(picker: Picker): void {
  if (preparing === picker && running?.owner === picker.owner) running.takeOver()
  discard(picker.owner,picker,'released')
}
function listen(owner: WebContents): void {
  if (observed.has(owner)) return
  observed.add(owner)
  const retire = (reason:PickerStop): void => {
    discard(owner,undefined,reason)
    if (recent?.owner===owner) clearRecent()
    if (running?.owner === owner) { revokeGeneration++; running.takeOver() }
  }
  owner.once('destroyed',() => retire('renderer-gone'))
  owner.on('render-process-gone',() => retire('renderer-gone'))
  owner.on('did-start-navigation', (_event,_url,inPlace,main) => { if (main && !inPlace) retire('navigation') })
}
export function revokeDesktopAccess(): void {
  revokeGeneration++
  // Disconnect all pickers before the first external teardown callback.
  const pending=[...pickers.values()]
  pickers.clear()
  const prior = recent
  clearRecent()
  running?.takeOver()
  for (const picker of pending) disposePicker(picker,'revoked')
  if (prior) {
    // Invalidate the shortcut in the original renderer as well. Preserve
    // visible cancellation feedback for an interrupted one-shot check.
    const update: DesktopAssistEvent = { sessionId:prior.id, sequence:prior.sequence+1,
      at:Date.now(), phase:prior.phase, ...(prior.watch ? {practiceStopped:true} : {}) }
    dispose(()=>{if(!prior.owner.isDestroyed())prior.owner.send('desktop-assist:state',update)})
  }
}

function requireOwner(picker: Picker): void {
  if (picker.owner.isDestroyed() || pickers.get(picker.owner) !== picker) throw new Error('窗口选择已过期，请刷新。')
}
function newPicker(owner: WebContents): Picker {
  recent?.watch?.abort()
  if (recent?.owner === owner) recent.dismiss?.()
  if (running || preparing) throw new Error('已有桌面协作，请先接管或等待结束。')
  discard(owner,undefined,'superseded')
  const picker: Picker = { owner, busy:true, bridge:new WindowsAssistBridge(), indicators:new DesktopIndicators(),
    connections:new Map(listProviders().filter(p=>p.ready).map(p=>[p.id,getProviderConnectionIdentity(p.id)])),
    choices:new Map(), timer:setTimeout(() => discard(owner,picker,'expired'),5*60_000) }
  pickers.set(owner,picker)
  return picker
}
// Starting a fresh check never revives the mission's native process or grant.
// Only a live renderer in the original window may use the one-shot hint.
async function practice(owner: WebContents, id: unknown): Promise<PracticeResult> {
  const prior=recent
  if (!prior || prior.owner!==owner || prior.id!==id || !returnTimeLeft(prior) ||
    !prior.hint || prior.watch || running || preparing || pickers.size) return 'unavailable'
  assertEnabled()
  requireInspection(prior.target)
  requireInspection(prior.target,'gui_point')
  const hint=prior.hint
  prior.hint=undefined
  const watch=prior.watch=new AbortController()
  const bridge=new WindowsAssistBridge()
  const close=():void=>dispose(()=>bridge.close())
  watch.signal.addEventListener('abort',close,{once:true})
  let timedOut=false
  const duration=Math.min(30_000,returnTimeLeft(prior))
  const timer=setTimeout(()=>{timedOut=true;watch.abort()},duration)
  const allowed=():boolean=> !owner.isDestroyed() && recent===prior && prior.watch===watch &&
    returnTimeLeft(prior)>0 && !running && !preparing && pickers.size===0 &&
    canInspect(prior.target) && canInspect(prior.target,'gui_point')
  try {
    const result=await watchPractice(hint,()=>bridge.practiceState(prior.target,hint.scope),
      allowed,watch.signal,duration)
    if (timedOut) return 'timeout'
    if (watch.signal.aborted) return 'cancelled'
    return allowed() ? result : 'unavailable'
  } finally {
    clearTimeout(timer)
    watch.signal.removeEventListener('abort',close)
    close()
    if (prior.watch===watch) prior.watch=undefined
  }
}

async function reopen(owner: WebContents, id: unknown) {
  const prior=recent
  if (!prior || prior.owner!==owner || prior.id!==id || !returnTimeLeft(prior) || running || preparing) {
    throw new Error('原窗口快捷入口已失效，请重新选择。')
  }
  assertEnabled()
  requireInspection(prior.target)
  clearRecent()
  const picker=newPicker(owner)
  const display=projectTarget(prior.target)
  try {
    const view=await picker.bridge.observe(prior.target,true)
    requireOwner(picker)
    assertEnabled()
    requireInspection(prior.target)
    picker.choices.set(display.key,{native:prior.target,display})
    picker.selected=new ControlMap(display,view)
    picker.busy=false
    return picker.selected.observation
  } catch (error) { discard(owner,picker); throw error }
}
async function list(owner: WebContents): Promise<DesktopTarget[]> {
  const picker=newPicker(owner)
  try {
    const windows = await picker.bridge.list()
    requireOwner(picker)
    for (const native of windows) {
      if (native.pid === process.pid || !native.title || !Number.isSafeInteger(native.hwnd) || !canInspect(native)) continue
      const display = projectTarget(native)
      picker.choices.set(display.key,{ native,display })
    }
    picker.busy = false
    return [...picker.choices.values()].map(choice => choice.display)
  } catch (error) { discard(owner,picker); throw error }
}

function requireFreshPreview(map: ControlMap): void {
  if (!map.isCurrentPreview()) throw new Error(getSettings().language === 'zh'
    ? '预览已过期，请重新核对窗口。' : 'The preview expired. Review the window again.')
}
function validateSelection(picker: Picker, data: Partial<DesktopAssistRequest>): { map: ControlMap; target: NativeTarget } {
  const map = picker.selected
  const choice = data.target && picker.choices.get(data.target)
  if (!map || !choice || data.target !== map.observation.target.key || data.revision !== map.observation.revision)
    throw new Error('画面已过期，请刷新当前窗口。')
  requireFreshPreview(map)
  return { map,target:choice.native }
}

// Opt-in, process-local diagnostics for a first-read test. Never publish the
// request, raw error, native IDs, window titles, controls or preview pixels.
const chromePreview = channel('eastgenesis.desktop-assist.chrome-preview')
const previewErrors = new Set(['browser-pending','cancelled','changed','unsupported','target','timeout','unavailable'])
function previewError(error: unknown): string {
  return error instanceof DesktopBridgeError && previewErrors.has(error.code) ? error.code : 'error'
}

// Only the first user-selected Chrome preview can wait for its UIA document.
// Nothing in the poll, approval, capture verification or action paths retries.
async function initialChromePreview(picker: Picker, choice: Choice, window: BrowserWindow): Promise<DesktopObservation> {
  const target = Object.freeze({ ...choice.native })
  const key = choice.display.key
  const token = picker.preview = new AbortController()
  const started = performance.now()
  const wall = Date.now()
  const reads: {atMs:number;durationMs:number;outcome:string}[] = []
  let replacementStarted = false
  let outcome = 'ready'
  let stopped: string | undefined
  const aborted = (): PickerStop => pickerStops.find(reason => reason === token.signal.reason) ?? 'revoked'
  const cancel = (reason: string): void => {
    stopped ??= token.signal.aborted ? aborted() : reason
    if (picker.preview === token) discard(picker.owner, picker)
  }
  // A pipe can disappear between reads, including while Add-Type is running.
  // Only the current worker may invalidate this picker.
  const lost = (): void => cancel(replacementStarted && reads.length < 3 ? 'startup' : 'disconnected')
  let transport: AbortSignal | undefined
  const watchTransport = (): void => {
    transport?.removeEventListener('abort',lost)
    transport = picker.bridge.disconnected
    if (transport?.aborted) lost()
    else transport?.addEventListener('abort',lost,{once:true})
  }
  const blur = (): void => cancel('blur')
  const hide = (): void => cancel('hide')
  const minimize = (): void => cancel('minimize')
  const timeout = (): void => cancel('timeout')
  const focused = window.isFocused()
  // One native read budget for the entire selection, including worker startup.
  // The retry phase is additionally capped, even if the event loop was paused.
  let expiresAt = started + 8500
  let wallDeadline = wall + 8500
  const check = (retry: boolean): void => {
    const live = choice.native
    const now = Date.now()
    if (performance.now() >= expiresAt || now >= wallDeadline || now < wall) timeout()
    else if (token.signal.aborted || picker.preview !== token || picker.choices.get(key) !== choice ||
             picker.owner.isDestroyed() || window.isDestroyed()) cancel('revoked')
    else if (live.hwnd !== target.hwnd || live.pid !== target.pid || live.stamp !== target.stamp ||
             live.title !== target.title || live.app !== target.app) cancel('target')
    else if (window.isMinimized()) minimize()
    else if (!window.isVisible()) hide()
    else if ((retry && !focused) || (focused && !window.isFocused())) blur()
    if (stopped) throw new DesktopBridgeError('cancelled')
    requireOwner(picker)
    try { requireInspection(target) }
    catch (error) { cancel('denied'); throw error }
  }
  window.on('blur', blur)
  window.on('hide', hide)
  window.on('minimize', minimize)
  let deadline = setTimeout(timeout, 8500)
  try {
    watchTransport()
    for (const [attempt, delay] of [0, 200, 500].entries()) {
      if (attempt === 1) {
        const now = performance.now()
        expiresAt = Math.min(expiresAt, now + 2500)
        wallDeadline = Math.min(wallDeadline, Date.now() + 2500)
        clearTimeout(deadline)
        deadline = setTimeout(timeout, Math.max(0, expiresAt - now))
      }
      // At equality the read would already be out of time. Keep the user's
      // original cancellation window and timeout, but do not launch another
      // process when even the mandatory wait cannot fit.
      const remaining = Math.min(expiresAt-performance.now(), wallDeadline-Date.now())
      if (delay && remaining <= delay) {
        try {
          if (remaining > 0) await pause(Math.ceil(remaining), undefined, {signal:token.signal})
        } catch { throw new DesktopBridgeError('cancelled') }
        timeout()
        throw new DesktopBridgeError('cancelled')
      }
      if (attempt === 2) {
        // After two empty documents, start only the replacement UIA process
        // during the existing wait. Read after the delay and fresh checks.
        check(true)
        const previous = picker.bridge
        try { picker.bridge = new WindowsAssistBridge({confirmCompilation:true}) }
        catch (error) { cancel('startup'); throw error }
        replacementStarted = true
        watchTransport()
        previous.close()
        check(true)
      }
      if (delay) {
        // Never queue a target in the replacement's stdin before compilation.
        // The original deadline still covers both the wait and the read.
        try {
          const [,compiled] = await Promise.all([
            pause(delay, undefined, {signal:token.signal}), picker.bridge.compilation
          ])
          if (compiled === false) cancel('startup')
        }
        catch { throw new DesktopBridgeError('cancelled') }
      }
      check(delay !== 0)
      const readAt = performance.now()
      const read = {atMs:Math.round(readAt-started),durationMs:0,outcome:'ready'}
      reads.push(read)
      let view: NativeView
      try {
        view = await picker.bridge.observe(target, true)
        check(delay !== 0)
      } catch (error) {
        read.outcome = previewError(error)
        if (!(error instanceof DesktopBridgeError) || error.code !== 'browser-pending' || !focused) throw error
        check(true)
        continue
      } finally {
        read.durationMs = Math.round(performance.now()-readAt)
      }
      // A worker can return successfully without a usable snapshot. Keep the
      // deadline and cancellation listeners through projection, then commit
      // synchronously. Projection failures are never native retry signals.
      const selected = new ControlMap(choice.display,view)
      check(delay !== 0)
      picker.selected = selected
      return selected.observation
    }
    throw new DesktopBridgeError('browser-pending')
  } catch (error) {
    outcome = stopped ?? (token.signal.aborted ? aborted() : previewError(error))
    if (outcome === 'startup' || outcome === 'disconnected') throw new DesktopBridgeError('unavailable')
    throw error
  } finally {
    clearTimeout(deadline)
    transport?.removeEventListener('abort',lost)
    window.removeListener('blur', blur)
    window.removeListener('hide', hide)
    window.removeListener('minimize', minimize)
    if (picker.preview === token) picker.preview = undefined
    if (chromePreview.hasSubscribers) chromePreview.publish({
      initiallyFocused:focused, replacementStarted, reads, outcome, elapsedMs:Math.round(performance.now()-started)
    })
  }
}

function assertEnabled(): void {
  const settings = getSettings()
  if (!settings.guiAutomationEnabled || settings.sandboxMode === 'disabled' || settings.limitedFileExecutionEnabled ||
      settings.driveMode === 'spark') throw new Error('当前权限不允许桌面协作，请核对权限、执行范围和驱动模式。')
}

// An explicit handoff consumes the local check, shuts down the audio device,
// and starts an independent read. No screenshot or model request is made.
// The review contains one re-identified control, never the rest of the plan.
async function reviewPractice(picker: Picker, window: BrowserWindow, raw: unknown): Promise<PracticeReview> {
  const active = picker.checklist
  const input = raw as PracticeHandoff
  const { owner } = picker
  if (!active || !input || typeof input !== 'object' || Array.isArray(input) ||
      input.id !== active.plan.id || (input.mode !== 'guide' && input.mode !== 'assist') ||
      Object.keys(input).some(k => !['id', 'ref', 'goal', 'mode'].includes(k))) {
    throw new Error('无效的练习步骤。')
  }
  const { target, zh } = active
  const { goal, mode } = input
  const check = (current: Picker): void => {
    requireOwner(current)
    assertEnabled()
    if (!window.isVisible() || window.isMinimized() || running || preparing ||
        zh !== (getSettings().language === 'zh')) throw new Error('练习不可用。')
    requireInspection(target)
    requireInspection(target, 'gui_point')
  }
  check(picker)
  const hint = active.plan.handoff(input.ref, goal)
  discard(owner, picker)
  const fresh = newPicker(owner)
  const hide = (): void => releasePicker(fresh)
  window.once('hide', hide)
  window.once('minimize', hide)
  // Keep the review tied to one continuous visible interaction through
  // confirmation, including a hide + restore while the send is queued.
  fresh.detachReview = (): void => {
    window.removeListener('hide', hide)
    window.removeListener('minimize', hide)
    fresh.detachReview = undefined
  }
  try {
    const data = await fresh.bridge.observe(target, false)
    check(fresh)
    if (data.truncated || data.preview) throw new Error('无法核对窗口。')
    // UIA's state check also rejects newly appeared protected content.
    const [state] = await fresh.bridge.checklistStates(target, [hint.scope], data.version)
    check(fresh)
    const display = projectTarget(target)
    const map = new ControlMap(display, data, 1, Date.now(), new Set([hint.scope]))
    const [control] = map.observation.controls
    if (map.observation.controls.length !== 1 || !control || state !== hint.baseline || control.state !== state ||
        map.practice(control.ref)?.kind !== hint.kind || !canReviewPracticeStep(control, goal, mode)) {
      throw new Error('控件或目标已变化，请重新选择窗口。')
    }
    const instruction = practiceInstruction(goal, mode, zh)
    fresh.choices.set(display.key, { native:target, display })
    fresh.selected = map
    fresh.step = { mode, goal, instruction, ref:control.ref, zh }
    fresh.busy = false
    return { view:map.observation, goal, mode, instruction }
  } catch (error) {
    discard(owner, fresh)
    throw error
  }
}

async function start(picker: Picker, window: BrowserWindow, request: DesktopAssistRequest): Promise<string> {
  const { mode,providerId,model,point } = request
  if (preparing || running) throw new Error('已有桌面协作。')
  if ((mode !== 'guide' && mode !== 'assist') || typeof request.instruction !== 'string' ||
      !request.instruction.trim() || request.instruction.length > 4000 || (point !== undefined && !point)) throw new Error('请核对模式和任务要求。')
  const { map, target } = validateSelection(picker,request)
  const step = picker.step
  if (step && (step.mode !== mode || step.instruction !== request.instruction || step.ref !== point ||
      !Array.isArray(request.sharedRefs) || request.sharedRefs.length !== 1 || request.sharedRefs[0] !== step.ref ||
      step.zh !== (getSettings().language === 'zh') || window.isMinimized() || !window.isVisible())) {
    throw new Error('请重新核对这一步，不能扩大授权范围。')
  }
  requireInspection(target)
  const assertSelectable = (): void => {
    const provider = listProviders().find(p => p.id === providerId)
    if (!provider?.ready || provider.credentialSelectable === false || !model || model === AUTO_MODEL ||
        !provider.models.includes(model) || provider.baseUrl !== request.expectedEndpoint) {
      throw new Error('模型或接收方已变化，请重新核对。')
    }
  }
  assertSelectable()
  assertEnabled()
  const identity=picker.connections.get(providerId)
  if(!identity)throw new Error('模型连接已变化，请重新选择窗口。')
  const assertReceiver=():void=>{
    const live=getProviderConnectionIdentity(providerId)
    const record=getProvider(providerId)
    if (!record || !record.models.includes(model) || live.generationId!==identity.generationId || live.revision!==identity.revision)
      throw new Error('模型连接已变化，请重新选择窗口。')
    const actual=resolveProviderRuntimeTarget(record,{appId:record.engine,model})
    if(actual.model!==model || new URL(actual.baseUrl).origin!==new URL(request.expectedEndpoint).origin)
      throw new Error('所选模型使用其他接收地址或别名，请核对模型连接。')
  }
  assertReceiver()
  if (!map.observation.controls.length) throw new Error('窗口未提供可用控件。')
  preparing = picker
  picker.starting = true
  let sessionId: string | undefined
  const { owner,bridge,indicators } = picker
  const checkStep = (): void => {
    if (step && (step.zh !== (getSettings().language === 'zh') || window.isMinimized() || !window.isVisible()))
      throw new Error('请重新核对这一步。')
    if (step) requireInspection(target,'gui_point')
  }
  const checkPreview = (): void => {
    requireOwner(picker)
    if (validateSelection(picker,request).map !== map) throw new Error('画面已更新，请重新核对。')
    checkStep()
    assertEnabled()
    assertReceiver()
    requireInspection(target)
  }
  try {
    const view = await bridge.observe(target,false)
    checkPreview()
    if (view.version !== map.version) throw new Error('窗口已变化，请刷新后核对再发送。')
    const scoped=map.bind(view,request.sharedRefs)
    const zh=getSettings().language==='zh'
    const text=desktopPrompt(request.instruction.trim(),mode,scoped,point,zh)
    await sessionManager.whenInitialized()
    checkPreview()
    const meta = await createUnassignedSession({
      cwd:'', desktopAssistMode:mode, title:mode === 'guide' ? (zh?'桌面协作 · 教我做':'Desktop assistance · Guide me') : (zh?'桌面协作 · 帮我做':'Desktop assistance · Do it for me'),
      taskStrategy:mode === 'guide' ? 'view' : 'execute',
      driveMode:getSettings().driveMode, providerId, model, routingScope:'fixed', isolated:false
    })
    checkPreview()
    const id = sessionId = meta.id
    let sequence = 0
    let shortcut: string | undefined
    let stopping = false
    let finished = false
    let pendingWrite: string | undefined
    const ownerPresent = (): boolean => {
      try { return !owner.isDestroyed() } catch { return false }
    }
    const closeIndicators = (keepLastPoint = false): (() => void) | undefined => {
      try { return indicators.close(keepLastPoint) } catch { return undefined }
    }
    const emit = (entry: Omit<DesktopAssistEvent,'at'|'sequence'|'sessionId'>): void => {
      // A late UIA reply must never replace a completed takeover or restore
      // the active button. Preserve uncertainty even if the worker hangs.
      if (finished || !ownerPresent() || (stopping && entry.phase !== 'stopped')) return
      const update: DesktopAssistEvent = { ...entry, sessionId:id, sequence:++sequence, at:Date.now(), shortcut,
        ...(pendingWrite ? {ref:pendingWrite,verification:'unconfirmed'} : {}) }
      try { owner.send('desktop-assist:state',update) } catch { /* observer detached */ }
      if (entry.phase !== 'stopped' && entry.phase !== 'ended') {
        try { indicators.updateMission(entry,zh) } catch { takeOver() }
      }
    }
    const interrupted = (): void => {
      if (stopping || running?.id !== id) return
      stopping = true
      pendingWrite = mission.pendingWriteRef
      closeIndicators()
      emit({phase:'stopped'})
    }
    const takeOver = (): void => {
      if (stopping || running?.id !== id) return
      stopDesktopTurn(id)
      void sessionManager.interrupt(id).catch(() => { /* already revoked at dispatch */ })
    }
    const assertOwner = (): void => {
      if (owner.isDestroyed() || running?.id !== id || stopping) throw new Error('桌面授权已失效。')
      assertEnabled()
      assertReceiver()
      requireInspection(target)
    }
    let guideInvalidated = false
    const checkGuide = (): void => {
      try {
        assertOwner()
        if (!mission.active) throw new DesktopBridgeError('cancelled')
        requireInspection(target,'gui_point')
      } catch (error) {
        guideInvalidated = true
        takeOver()
        throw error
      }
    }
    const mission = new DesktopMission(mode,bridge,target,scoped,(rect,ref,view,visible) => {
      // Both native positioning and loading the indicator yield to the event
      // loop. Neither a late result nor a changed policy may show a marker.
      checkGuide()
      return visible ? indicators.point(rect,ref,checkGuide)
        : indicators.diagram(view,ref,getSettings().language==='zh',checkGuide)
    }, emit, Date.now, step?.goal)
    const messageId = 'desktop-assist:' + randomUUID()
    const timer = setTimeout(takeOver,10*60_000)
    const generation = revokeGeneration
    let started = false
    let admitted = false
    let dispatched = false
    const finish = (): void => {
      clearTimeout(timer)
      if (running?.id === id) running = undefined
      pendingWrite ??= mission.pendingWriteRef
      const dismiss = closeIndicators(!stopping)
      const phase = stopping ? 'stopped' : 'ended'
      let returnUntil: number | undefined
      if (dispatched && !guideInvalidated && generation===revokeGeneration && ownerPresent() && getSettings().guiAutomationEnabled && canInspect(target)) {
        clearRecent()
        returnUntil=Date.now()+120_000
        const timer = setTimeout(() => { if (recent?.timer === timer) clearRecent() }, 120_000)
        recent={ owner, id, target, phase, sequence:sequence+1, until:returnUntil, steadyUntil:performance.now()+120_000, timer, dismiss,
          hint:!stopping && mode==='guide' ? mission.practice : undefined }
      } else dismiss?.()
      emit({phase,returnUntil,practice:recent?.id===id ? recent.hint?.kind : undefined})
      finished = true
    }
    registerDesktopTurn(id, { mission, messageId, providerId, model, identity, endpoint:request.expectedEndpoint, prompt:text,
      previewCurrent: () => map.isCurrentPreview(),
      assertAdmission() {
        // The picker has left the map while waiting for the session queue.
        // Only this original selection can bind the first turn.
        assertSelectable()
        checkStep()
        requireFreshPreview(map)
        admitted = true
      },
      assertOwner, interrupted, finish })
    running = {owner,id,takeOver}
    shortcut = await indicators.start(window,zh,takeOver,false,()=>{
      if (started && !stopping && running?.id===id && !owner.isDestroyed()) owner.send('desktop-assist:return',id)
    },checkPreview)
    checkPreview()
    if (stopping) throw new Error('桌面协作已停止。')
    pickers.delete(owner)
    clearTimeout(picker.timer)
    picker.choices.clear()
    clearRecent()
    started=true
    emit({phase:'running'})
    const accepted = await sessionManager.send(id,{ text:request.instruction.trim(),messageId })
    if (!accepted || !admitted) {
      if (!admitted) requireFreshPreview(map)
      throw new Error('未能提交桌面任务，请查看任务记录。')
    }
    dispatched = true
    return id
  } catch (error) {
    if (sessionId) endDesktopTurn(sessionId)
    discard(owner,picker)
    throw error
  } finally {
    picker.detachReview?.()
    if (preparing === picker) preparing = undefined
  }
}

// Tell the owner why a check ended before invalidating an in-flight read.
// A rejected UIA read must never overtake a user's explicit stop.
function stopPractice(picker: Picker): void {
  const {owner,checklist}=picker
  if(!checklist||pickers.get(owner)!==picker)return
  try {
    if(!owner.isDestroyed())owner.send('desktop-assist:checklist-stop',checklist.key)
  }finally{discard(owner,picker)}
}

// This channel is independent of the native UIA read queue. It can neither
// create a practice nor alter the selected controls or grant. At most one
// short speech exchange can be outstanding per enabled practice.
async function practiceAudio(picker:Picker,window:BrowserWindow,raw:unknown):Promise<PracticeAudioReply> {
  const data=raw as PracticeAudioRequest
  const active=picker.checklist
  const {owner}=picker
  if(!data||typeof data!=='object'||Array.isArray(data)||!active||
     (active.guide!=='speak'&&active.guide!=='listen')||data.id!==active.plan.id||
     !['ready','hint','progress','command','mute','live'].includes(data.action)||
     Object.keys(data).some(key=>key!=='action'&&key!=='id'&&(key!=='pcm'||data.action!=='command'))) {
    throw new Error('练习语音未启用。')
  }
  const close=(reason?:'unavailable'|'voice-mute'):void=>{
    active.audio?.close()
    active.audio=undefined
    active.guide='map'
    active.live=false
    picker.indicators.setListening(false,active.zh)
    if(!owner.isDestroyed())owner.send('desktop-assist:practice-audio-end',active.plan.id,reason)
  }
  if(data.action==='mute'){close();return {}}
  const verify=():void=>{
    requireOwner(picker)
    assertEnabled()
    if(!window.isVisible()||window.isMinimized()||preparing||running||active!==picker.checklist||
        performance.now()>=active.plan.deadline||active.zh!==(getSettings().language==='zh')||
        !active.position||!active.plan.indicator()||active.guide==='map')throw new Error('练习语音已结束。')
    requireInspection(active.target)
    requireInspection(active.target,'gui_point')
  }
  verify()
  if(data.action==='ready'){
    if(active.audio)throw new Error('语音已初始化。')
    const audio=active.audio=new PracticeAudio(active.zh?'zh':'en',active.guide==='listen',()=>{
      if(picker.checklist!==active||!active.audio||pickers.get(owner)!==picker)return
      close('unavailable')
    })
    const caps=await audio.ready
    verify()
    return {capabilities:caps}
  }
  const audio=active.audio
  if(!audio)throw new Error('练习语音不可用。')
  if(data.action==='live'){
    if(active.guide!=='listen'||!(await audio.ready).listen)throw new Error('本次未启用口令。')
    verify()
    picker.indicators.setListening(true,active.zh)
    active.live=true
    return {}
  }
  if(data.action==='command'){
    if(active.guide!=='listen'||!active.live||!data.pcm)throw new Error('本次未启用口令。')
    const command=await audio.hear(data.pcm)
    verify()
    if(command==='stop')stopPractice(picker)
    else if(command==='mute')close('voice-mute')
    return {command}
  }
  const progress=active.plan.indicator()!
  const position=active.position!
  const mark=active.mark!
  const pcm=await audio.speak(data.action==='progress'
    ?{kind:'progress',count:progress.count,total:progress.total}
    :{kind:'hint',goal:progress.goal,position,mark})
  verify()
  const after=active.plan.indicator()
  // Drop a slow utterance if a step changed or the user moved the control.
  if(!after||after.ref!==progress.ref||after.count!==progress.count||mark!==active.mark||
    active.position?.row!==position.row||active.position?.column!==position.column)return {}
  return {pcm}
}

/** Transition from a preview to a read-only checklist. The old preview,
 * dispatch proposal and receiver bindings are discarded before polling. */
async function checklist(picker:Picker,window:BrowserWindow,action:'checklist'|'checklist-poll',raw:unknown):Promise<ChecklistSnapshot> {
  const {owner,bridge}=picker
  try {
    const assertCurrent=():void=>{
      requireOwner(picker)
      assertEnabled()
      if(!window.isVisible() || window.isMinimized() || preparing || running)throw new Error('已停止核对。')
    }
    assertCurrent()
    let version:string|undefined
    if(action==='checklist'){
      if(picker.checklist || !raw || typeof raw!=='object' || Array.isArray(raw) ||
          Object.keys(raw).some(k=>!['target','revision','steps','guide'].includes(k)))throw new Error('无效的核对请求。')
      const data=raw as ChecklistRequest
      const {map,target}=validateSelection(picker,data)
      const plan=new PracticeChecklist(map,data.steps)
      if(data.guide!==undefined&&!['map','speak','listen'].includes(data.guide))throw new Error('练习模式无效。')
      picker.checklist={plan,target,key:data.target,zh:getSettings().language==='zh',guide:data.guide}
      version=map.version
      picker.selected=undefined
      picker.connections.clear()
      for(const key of picker.choices.keys())if(key!==data.target)picker.choices.delete(key)
      clearTimeout(picker.timer)
      picker.timer=setTimeout(()=>discard(owner,picker),CHECKLIST_DURATION)
      requireInspection(target)
      requireInspection(target,'gui_point')
      // Switching focus to the selected target is expected. Hiding or
      // minimizing the owner instead ends the practice, even if JS is paused.
      const finish=():void=>stopPractice(picker)
      window.once('hide',finish)
      window.once('minimize',finish)
      picker.checklist.detach=()=>{
        window.removeListener('hide',finish)
        window.removeListener('minimize',finish)
      }
      await picker.indicators.start(window,getSettings().language==='zh',finish,true)
      assertCurrent()
    }else if(!picker.checklist || typeof raw!=='string' || picker.checklist.plan.id!==raw){
      throw new Error('核对已结束，请重新选择窗口。')
    }
    const {plan,target}=picker.checklist
    const verify=():void=>{
      assertCurrent()
      requireInspection(target)
      requireInspection(target,'gui_point')
    }
    verify()
    const now=performance.now()
    if(picker.checklist.last!==undefined && now-picker.checklist.last<600)throw new Error('核对过于频繁。')
    picker.checklist.last=now
    const active=picker.checklist
    if(active.zh!==(getSettings().language==='zh'))throw new Error('语言设置已改变。')
    const located=active.guide?await bridge.checklistLocations(target,plan.scopes,version):undefined
    const states=located?located.states:await bridge.checklistStates(target,plan.scopes,version)
    verify()
    const snapshot=plan.sample(states)
    const progress=plan.indicator()
    if(snapshot.phase!=='watching'||!progress)discard(owner,picker)
    else {
      const index=snapshot.marks.findIndex(mark=>mark!=='matched')
      if(located){
        if(!Array.isArray(located.positions)||located.positions.length!==states.length)throw new Error('位置不可核对。')
        snapshot.position=active.position=practicePosition(located.positions[index])
      }
      active.mark=snapshot.marks[index]
      picker.indicators.updateChecklist(progress,active.zh,active.position,active.mark)
    }
    return snapshot
  } catch (error) {
    discard(owner,picker)
    throw error
  }
}

export async function handleDesktopAssistIpc(event: IpcMainInvokeEvent, action: unknown, raw: unknown): Promise<unknown> {
  assertTrustedWorkflowLedgerSender(event)
  const owner = event.sender
  const window = BrowserWindow.fromWebContents(owner)
  if (process.platform !== 'win32' || !window || desktopWindowRole(window) !== 'main') throw new Error('请从 Windows 主窗口打开桌面协作。')
  listen(owner)
  if (action === 'stop') {
    if (typeof raw !== 'string' || running?.owner !== owner || running.id !== raw) throw new Error('任务已结束或已切换。')
    running.takeOver()
    return
  }
  if (action === 'practice') return practice(owner,raw)
  if (action === 'stop-practice') {
    if (recent?.owner===owner && recent.id===raw) recent.watch?.abort()
    return
  }
  if (action === 'list') return list(owner)
  if (action === 'reopen') return reopen(owner,raw)
  const picker = pickers.get(owner)
  if (action === 'release') {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return cancelDesktopPoll(picker,raw)
    }
    const current = picker ?? (preparing?.owner===owner ? preparing : undefined)
    if (current && (raw === undefined || (typeof raw === 'string' &&
        (current.starting ? current.selected?.observation.target.key===raw : current.choices.has(raw))))) releasePicker(current)
    return
  }
  if (action==='cancel-speech') {
    picker?.speech?.abort()
    return
  }
  if (action==='review-practice' && picker)return reviewPractice(picker,window,raw)
  if (action==='practice-audio' && picker)return practiceAudio(picker,window,raw)
  if (!picker || picker.busy || picker.starting || picker.speech) throw new Error('请刷新窗口列表或等待语音识别完成。')
  if (picker.step && action!=='start' && action!=='point')throw new Error('本次仅可核对这一项。')
  if (action==='checklist'||action==='checklist-poll') {
    picker.busy=true
    try {return await checklist(picker,window,action,raw)}
    finally {picker.busy=false}
  }
  if (picker.checklist)throw new Error('正在本机核对，请先停止。')
  if (action==='speech') {
    const map=picker.selected
    if (!map) throw new Error('请先选择窗口。')
    requireFreshPreview(map)
    const controller=picker.speech=new AbortController()
    try {
      const result=await offlineSpeech(raw as LocalSpeechInput,controller.signal)
      requireOwner(picker)
      requireFreshPreview(map)
      if (controller.signal.aborted) throw new Error('语音输入已取消。')
      return result
    } finally { picker.speech=undefined }
  }
  picker.busy = true
  try {
    if (action === 'observe') {
      const choice = typeof raw === 'string' && picker.choices.get(raw)
      if (!choice) throw new Error('目标窗口不在当前列表。')
      requireInspection(choice.native)
      const first = !choice.previewStarted && !picker.selected && /^chrome$/i.test(choice.native.app)
      choice.previewStarted = true
      picker.selected = undefined
      if (first) return await initialChromePreview(picker,choice,window)
      const view = await picker.bridge.observe(choice.native,true)
      requireOwner(picker)
      requireInspection(choice.native)
      picker.selected = new ControlMap(choice.display,view)
      return picker.selected.observation
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('无效窗口请求。')
    const data = raw as DesktopAssistRequest
    if (action === 'poll') {
      const {map,target}=validateSelection(picker,data)
      return await followDesktopSelection(picker,map,raw,image=>picker.bridge.observe(target,image),current=>{
        requireOwner(picker)
        requireFreshPreview(current)
        requireInspection(target)
      })
    }
    if (action === 'point') {
      const {map,target} = validateSelection(picker,data)
      const checkPoint=():void=>{
        requireOwner(picker)
        requireFreshPreview(map)
        requireInspection(target)
        requireInspection(target,'gui_point')
      }
      checkPoint()
      const {key,item} = map.resolve(data.point)
      const position = await picker.bridge.point(target,map.version,key)
      checkPoint()
      const shown = position.visible ? await picker.indicators.point(position,item.ref,checkPoint)
        : await picker.indicators.diagram(map.observation,item.ref,getSettings().language==='zh',checkPoint)
      checkPoint()
      if (!shown) throw new Error('无法显示标注，请核对窗口位置。')
      return position.visible?'window':'diagram'
    }
    if (action === 'start') return await start(picker,window,data)
    throw new Error('不支持的桌面请求。')
  } finally { picker.busy = false }
}

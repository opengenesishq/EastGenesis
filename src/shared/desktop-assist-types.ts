/** Only these projections cross the isolated renderer boundary. A ref is not a native handle. */
export type DesktopAssistMode = 'guide' | 'assist'
export type DesktopControlAction = 'invoke' | 'toggle' | 'select' | 'set' | 'scroll'
export interface DesktopRect { x: number; y: number; width: number; height: number }
export interface DesktopTarget {
  key: string
  app: string
  title: string
}
export interface DesktopControl {
  ref: string
  label: string
  role: string
  actions: DesktopControlAction[]
  state?: string
  rect: DesktopRect
}
export interface DesktopChanges {
  /** Only local references into the current preview. No prior labels or text. */
  items: Array<{ref:string; kind:'appeared'|'state'|'moved'|'updated'; before?:string}>
  gone: number
}
export interface DesktopObservation {
  target: DesktopTarget
  revision: string
  width: number
  height: number
  capturedAt: number
  /** Local follow updates the picture without extending the original selection. */
  previewStartedAt?: number
  /** Optional local preview. Never becomes a model tool result, message, or persistent record. */
  preview?: string
  changes?: DesktopChanges
  controls: DesktopControl[]
  truncated: boolean
}
/** Only the preview has this lifetime. An admitted task or a local checklist
 * has its own deadline. A future or malformed timestamp is never trusted. */
export const DESKTOP_PREVIEW_MS = 120_000
export function previewRemaining(
  {capturedAt, previewStartedAt = capturedAt}: Pick<DesktopObservation,'capturedAt'|'previewStartedAt'>,
  now = Date.now()
): number {
  const age = now - previewStartedAt
  return Number.isSafeInteger(previewStartedAt) && Number.isSafeInteger(capturedAt) && Number.isSafeInteger(now) &&
    previewStartedAt >= 0 && previewStartedAt <= capturedAt && capturedAt <= now && age < DESKTOP_PREVIEW_MS
    ? DESKTOP_PREVIEW_MS - age : 0
}
export interface DesktopAssistRequest {
  target: string
  revision: string
  mode: DesktopAssistMode
  instruction: string
  /** An explicit list restricts every observation and action to these control identities. */
  sharedRefs?: string[]
  point?: string
  providerId: string
  expectedEndpoint: string
  model: string
}
export interface DesktopApproval {
  app: string
  title: string
  op: 'point' | 'read' | 'set' | 'invoke' | 'toggle' | 'select' | 'up' | 'down'
  ref?: string
  label?: string
  state?: string
  text?: string
}
export type PracticeKind = 'toggle' | 'select' | 'scroll'
export type PracticeResult = 'on' | 'off' | 'mixed' | 'selected' | 'unselected' | 'up' | 'down' |
  'cancelled' | 'unavailable' | 'timeout'
export interface DesktopAssistEvent {
  sessionId: string
  sequence: number
  phase: 'running' | 'waiting' | 'executing' | 'pointed' | 'acted' | 'unconfirmed' | 'stopped' | 'ended'
  action?: string
  ref?: string
  label?: string
  verification?: 'shown' | 'diagram' | 'value' | 'toggle' | 'selected' | 'scrolled' | 'changed' | 'unconfirmed'
  at: number
  shortcut?: string
  /** An explicit new preview may be requested until this time. No permission survives. */
  returnUntil?: number
  practice?: PracticeKind
  practiceStopped?: boolean
}
/** A local historical record. No native IDs, titles, labels, text, model
 * arguments or preview data are copied into the receipt. */
export type DesktopStepOutcome = 'blocked' | 'declined' | 'cancelled' | 'read' |
  NonNullable<DesktopAssistEvent['verification']>
export interface DesktopReceiptStep {
  op: DesktopApproval['op'] | 'unknown'
  ref?: string
  outcome: DesktopStepOutcome
}
export interface DesktopReceipt {
  version: 1
  mode: DesktopAssistMode
  steps: DesktopReceiptStep[]
  omitted?: number
}
/** Intentionally no send, approve, type or click command. */
export const desktopVoicePhrases = {
  zh:['教我做','帮我做','上一个控件','下一个控件','标出位置','取消选择'],
  en:['Guide me','Assist me','Previous control','Next control','Highlight control','Clear selection']
} as const
export interface LocalSpeechInput {
  mode: 'command' | 'dictate'
  language: 'zh' | 'en'
  pcm?: ArrayBuffer
}
export interface LocalSpeechResult {
  culture:string
  maxSeconds:number
  text:string
}
export type ChecklistGoal = 'on' | 'off' | 'selected' | 'unselected' | 'up' | 'down'
export type ChecklistMark = 'pending' | 'checking' | 'matched' | 'reverted' | 'opposite'
/** Coarse 5 by 5 grid in the selected window. Never a screen coordinate. */
export interface PracticePosition { row:number; column:number }
export interface ChecklistRequest {
  guide?: 'map' | 'speak' | 'listen'
  target: string
  revision: string
  steps: Array<{ ref: string; goal: ChecklistGoal }>
}
export interface ChecklistSnapshot {
  position?: PracticePosition
  id: string
  remainingMs: number
  phase: 'watching' | 'complete' | 'timeout'
  marks: ChecklistMark[]
}
export const MAX_CHECKLIST_STEPS = 6
export const CHECKLIST_DURATION = 90_000

/** Only actions with a non-text, observable state can be checked. */
export function checklistGoals(control: Pick<DesktopControl,'actions'|'state'>):ChecklistGoal[] {
  const {actions,state}=control
  if(actions.includes('set') || state===undefined)return []
  if(actions.includes('toggle')){
    if(state==='On')return ['off']
    if(state==='Off')return ['on']
    if(state==='Indeterminate')return ['on','off']
  }
  if(actions.includes('select')){
    if(state==='selected')return ['unselected']
    if(state==='unselected')return ['selected']
  }
  if(actions.includes('scroll') && /^\d{1,3}(?:\.\d)?$/.test(state) && Number(state)<=100){
    const n=Number(state)
    return n===100?['up']:n===0?['down']:['down','up']
  }
  return []
}

export interface PracticeHandoff {
  id: string
  ref: string
  goal: ChecklistGoal
  mode: DesktopAssistMode
}
export interface PracticeReview {
  view: DesktopObservation
  mode: DesktopAssistMode
  goal: ChecklistGoal
  instruction: string
}
export interface PracticeAudioRequest {
  id:string
  action:'ready'|'live'|'hint'|'progress'|'command'|'mute'
  pcm?:ArrayBuffer
}
export interface PracticeAudioReply {
  capabilities?:{speak:boolean;listen:boolean}
  command?:import('./desktop-practice-guide').PracticeVoiceAction
  pcm?:ArrayBuffer
}

/** Cancels one follow read only. A target and revision can outlive many reads. */
export interface DesktopPollToken {
  target:string
  revision:string
  pollId:string
}

export interface DesktopAssistApi {
  reviewPracticeStep(request:PracticeHandoff):Promise<PracticeReview>
  desktopPracticeAudio(request:PracticeAudioRequest):Promise<PracticeAudioReply>
  onPracticeAudioEnd(handler:(id:string,reason?:'unavailable'|'voice-mute')=>void):()=>void
  startDesktopChecklist(request:ChecklistRequest):Promise<ChecklistSnapshot>
  pollDesktopChecklist(id:string):Promise<ChecklistSnapshot>
  onDesktopChecklistStop(handler:(target:string)=>void):()=>void
  recognizeDesktopSpeech(input:LocalSpeechInput):Promise<LocalSpeechResult>
  cancelDesktopSpeech():Promise<void>
  desktopAssistAvailable: boolean
  listDesktopTargets(): Promise<DesktopTarget[]>
  observeDesktopTarget(key: string): Promise<DesktopObservation>
  pollDesktopTarget(target: string, revision: string, pollId: string): Promise<DesktopObservation | undefined>
  cancelDesktopPoll(token:DesktopPollToken): Promise<void>
  checkDesktopPractice(sessionId: string): Promise<PracticeResult>
  stopDesktopPractice(sessionId: string): Promise<void>
  reopenDesktopTarget(previousSessionId: string): Promise<DesktopObservation>
  pointAtDesktopControl(key: string, revision: string, ref: string): Promise<'window' | 'diagram'>
  releaseDesktopTarget(key?: string): Promise<void>
  startDesktopAssist(input: DesktopAssistRequest): Promise<string>
  takeOverDesktop(sessionId: string): Promise<void>
  onDesktopAssistReturn(callback: (sessionId: string) => void): () => void
  onDesktopAssist(callback: (event: DesktopAssistEvent) => void): () => void
}

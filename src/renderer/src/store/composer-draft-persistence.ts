import { taskWindowSessionId } from '../task-window-context'

const STORAGE_KEY = 'caogen.composer-drafts.v1'
const TASK_WINDOW_STORAGE_KEY = 'caogen.task-window-composer-drafts.v1'
const DELETION_KEY = 'caogen.composer-drafts-deleted.v1'
const MAX_DRAFTS = 50
const MAX_TEXT_LENGTH = 200_000
// Keep a paste larger than the durable limit intact while this window is
// open. A clipped prefix would look like a newer edit when a receipt arrives.
const oversizedDrafts = new Map<string, string>()
// The original text from a rejected send belongs to this window alone.
// A delivery from a different panel must neither persist it nor replace it.
// A second rejection can restore identical text and different attachments
// before the first receipt finishes clearing its draft. Every restoration
// has its own identity, even when the user did not change any characters.
const recoveredDrafts = new Map<string, Readonly<{ text: string }>>()
export function recoveredComposerDraft(sessionId: string | null) {
  return sessionId ? recoveredDrafts.get(sessionId) : undefined
}
export function recoveredComposerText(sessionId: string | null): string | undefined {
  return recoveredComposerDraft(sessionId)?.text
}
export function rememberRecoveredText(sessionId: string, text: string): void {
  if (!isDeletedComposerDraft(sessionId)) recoveredDrafts.set(sessionId, Object.freeze({ text }))
}
export function forgetRecoveredText(sessionId: string | null): void {
  if (sessionId) recoveredDrafts.delete(sessionId)
}
const unsaved = new Set<string>()
const persistenceListeners = new Set<() => void>()
export function subscribeDraftPersistence(listener: () => void): () => void {
  persistenceListeners.add(listener)
  return () => { persistenceListeners.delete(listener) }
}
export const draftWriteFailed = (id: string) => unsaved.has(id)
function setWriteFailure(id: string, failed: boolean) {
  if (failed === unsaved.has(id)) return
  if (failed) unsaved.add(id)
  else unsaved.delete(id)
  queueMicrotask(() => persistenceListeners.forEach(listener => listener()))
}
export function exceedsComposerStorageLimit(text: string): boolean {
  return text.length > MAX_TEXT_LENGTH
}
const deletedDraftKeys = new Set<string>()
export const COMPOSER_DRAFTS_DELETED_EVENT = 'caogen:composer-drafts-deleted'
export const COMPOSER_DRAFT_DELIVERED_EVENT = 'caogen:composer-draft-delivered'
const MAX_DELIVERY_RECEIPTS = 2000

// Existing editors in other windows must discard deleted drafts as well.
if (typeof window !== 'undefined') window.addEventListener('storage', (event) => {
  if (event.key !== DELETION_KEY || !event.newValue) return
  try {
    const value: unknown = JSON.parse(event.newValue)
    if (!isRecord(value) || !Array.isArray(value.keys)) return
    for (const key of value.keys) if (typeof key === 'string') {
      deletedDraftKeys.add(key)
      oversizedDrafts.delete(key)
      recoveredDrafts.delete(key)
      setWriteFailure(key, false)
    }
    window.dispatchEvent(new Event(COMPOSER_DRAFTS_DELETED_EVENT))
  } catch { /* A corrupt deletion notice must not break another window. */ }
})

export function isDeletedComposerDraft(key: string): boolean { return deletedDraftKeys.has(key) }

/** Only called after the main process confirms permanent deletion. */
export function deleteComposerDrafts(storage: Storage, keys: readonly string[]): void {
  keys.forEach((key) => {
    deletedDraftKeys.add(key)
    oversizedDrafts.delete(key)
    recoveredDrafts.delete(key)
    setWriteFailure(key, false)
  })
  const storageKeys = new Set([STORAGE_KEY, TASK_WINDOW_STORAGE_KEY])
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (key?.startsWith(`${TASK_WINDOW_STORAGE_KEY}:`)) storageKeys.add(key)
  }
  for (const storageKey of storageKeys) {
    const raw = storage.getItem(storageKey)
    if (raw === null) continue
    let document: StoredComposerDrafts
    try { document = parseDocument(raw) }
    catch { throw new Error('任务已删除，但本地草稿格式无法识别，请清理应用缓存。') }
    for (const key of keys) {
      delete document.drafts[key]
      for (const [deliveryId, receipt] of Object.entries(document.deliveries)) if (receipt.sessionId === key) delete document.deliveries[deliveryId]
    }
    if (Object.keys(document.drafts).length || Object.keys(document.deliveries).length) storage.setItem(storageKey, JSON.stringify(document))
    else storage.removeItem(storageKey)
  }
  storage.setItem(DELETION_KEY, JSON.stringify({ keys, nonce: `${Date.now()}:${Math.random()}` }))
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(COMPOSER_DRAFTS_DELETED_EVENT))
}

interface StoredComposerDraft {
  text: string
  updatedAt: number
}

interface StoredComposerDrafts {
  version: 1
  drafts: Record<string, StoredComposerDraft>
  deliveries: Record<string, { sessionId: string; receivedAt: number }>
}

export function readComposerDraft(storage: Storage | undefined, sessionId: string | null): string {
  if (!sessionId || deletedDraftKeys.has(sessionId)) return ''
  return oversizedDrafts.get(sessionId) ?? (storage ? readDocument(storage).drafts[sessionId]?.text : undefined) ?? ''
}

// Do not flush on every key. A fixed interval also bounds the delay while
// typing continuously. This requests persistence, not a power-loss guarantee.
const flushTimers = new Map<string, ReturnType<typeof setTimeout>>()
const activeFlushes = new Map<string, symbol>()
function requestDraftFlush(id: string): void {
  if (typeof window === 'undefined' || !window.agentDesk ||
      !Object.hasOwn(window.agentDesk, 'flushDraftStorage') || flushTimers.has(id)) return
  flushTimers.set(id, setTimeout(async () => {
    flushTimers.delete(id)
    if (isDeletedComposerDraft(id)) return
    const ticket = Symbol()
    activeFlushes.set(id, ticket)
    let ok = false
    try { ok = await window.agentDesk.flushDraftStorage(id) } catch { /* Warn below if this is still current. */ }
    if (activeFlushes.get(id) !== ticket) return
    activeFlushes.delete(id)
    if (!ok && !flushTimers.has(id) && !isDeletedComposerDraft(id)) setWriteFailure(id, true)
  }, 250))
}

export function writeComposerDraft(
  storage: Storage | undefined,
  sessionId: string | null,
  text: string,
  now = Date.now()
): void {
  if (!sessionId || deletedDraftKeys.has(sessionId)) return
  if (!storage) {
    oversizedDrafts.set(sessionId, text)
    setWriteFailure(sessionId, true)
    return
  }
  if (exceedsComposerStorageLimit(text)) {
    oversizedDrafts.set(sessionId, text)
    setWriteFailure(sessionId, false)
    return
  }
  try {
    const document = readDocument(storage, true)
    if (!text) delete document.drafts[sessionId]
    else document.drafts[sessionId] = { text, updatedAt: now }
    const drafts = Object.fromEntries(
      Object.entries(document.drafts)
        .sort((left, right) => right[1].updatedAt - left[1].updatedAt)
        .slice(0, MAX_DRAFTS)
    )
    storage.setItem(draftStorageKey(), JSON.stringify({ version: 1, drafts, deliveries: document.deliveries } satisfies StoredComposerDrafts))
    oversizedDrafts.delete(sessionId)
    requestDraftFlush(sessionId)
  } catch {
    // Keep even an empty edit in memory so a previous saved draft cannot
    // silently replace it on the next navigation in this window.
    oversizedDrafts.set(sessionId, text)
    setWriteFailure(sessionId, true)
    return
  }
  setWriteFailure(sessionId, false)
}

function readDocument(storage: Storage, writing = false): StoredComposerDrafts {
  try {
    return parseDocument(storage.getItem(draftStorageKey()), writing)
  } catch {
    // A failed read is not an empty document for a read/modify/write operation.
    if (writing) throw new Error('未能读取已有草稿，原始记录未覆盖。')
    return emptyDocument()
  }
}

function parseDocument(value: string | null, writing = true): StoredComposerDrafts {
  const result = emptyDocument()
  if (value === null) return result
  const parsed: unknown = JSON.parse(value)
  if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.drafts)) throw new Error('无法识别草稿格式。')
  for (const [sessionId, raw] of Object.entries(parsed.drafts)) {
    if (!sessionId || !isRecord(raw) || typeof raw.text !== 'string' ||
        !Number.isSafeInteger(raw.updatedAt) || Number(raw.updatedAt) < 0) {
      if (writing) throw new Error('无法识别已有草稿。')
      continue
    }
    if (writing && exceedsComposerStorageLimit(raw.text)) throw new Error('已有草稿过长，未覆盖。')
    result.drafts[sessionId] = { text: raw.text.slice(0, MAX_TEXT_LENGTH), updatedAt: Number(raw.updatedAt) }
  }
  if (writing && parsed.deliveries !== undefined && !isRecord(parsed.deliveries)) throw new Error('无法识别草稿交付记录。')
  if (isRecord(parsed.deliveries)) for (const [deliveryId, raw] of Object.entries(parsed.deliveries)) {
    if (!deliveryId || !isRecord(raw) || typeof raw.sessionId !== 'string' || !Number.isSafeInteger(raw.receivedAt)) {
      if (writing) throw new Error('无法识别草稿交付回执。')
      continue
    }
    result.deliveries[deliveryId] = { sessionId: raw.sessionId, receivedAt: Number(raw.receivedAt) }
  }
  return result
}

function emptyDocument(): StoredComposerDrafts {
  return { version: 1, drafts: Object.create(null) as Record<string, StoredComposerDraft>, deliveries: Object.create(null) as Record<string, { sessionId: string; receivedAt: number }> }
}

/** Durable, idempotent text delivery used by side-chat adoption and the companion. */
export function appendPersistentComposerDraft(
  storage: Storage | undefined,
  sessionId: string,
  text: string,
  deliveryId: string,
  now = Date.now()
): { text: string; duplicate: boolean } {
  if (!storage || !sessionId || !deliveryId || !text) throw new Error('草稿接收参数无效。')
  if (deletedDraftKeys.has(sessionId)) throw new Error('任务已删除，不能写入草稿。')
  if (text.length > MAX_TEXT_LENGTH) throw new Error('交付文字超过草稿上限。')
  const document = readDocument(storage, true)
  const receipt = document.deliveries[deliveryId]
  if (receipt) {
    if (receipt.sessionId !== sessionId) throw new Error('交付 ID 已绑定其他任务。')
    return { text: document.drafts[sessionId]?.text ?? '', duplicate: true }
  }
  if (oversizedDrafts.has(sessionId)) throw new Error('请先缩短当前草稿，再加入交付文字。')
  if (recoveredComposerText(sessionId)) throw new Error('当前任务有仅保留在本窗口的恢复稿，请先编辑或清空，再加入交付文字。')
  const current = document.drafts[sessionId]?.text ?? ''
  const next = current ? `${current}\n\n${text}` : text
  if (next.length > MAX_TEXT_LENGTH) throw new Error('加入后草稿超过 200,000 字符上限。')
  document.drafts[sessionId] = { text: next, updatedAt: now }
  document.deliveries[deliveryId] = { sessionId, receivedAt: now }
  const receipts = Object.entries(document.deliveries).sort((a, b) => b[1].receivedAt - a[1].receivedAt)
  document.deliveries = Object.fromEntries(receipts.slice(0, MAX_DELIVERY_RECEIPTS))
  // Unlike ordinary typing, failure must reach the caller and prevent an ack.
  storage.setItem(draftStorageKey(), JSON.stringify(document satisfies StoredComposerDrafts))
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(COMPOSER_DRAFT_DELIVERED_EVENT, { detail: { sessionId } }))
  return { text: next, duplicate: false }
}

function draftStorageKey(): string {
  const sessionId = taskWindowSessionId()
  // Different detached tasks never read/modify the same serialized document.
  return sessionId ? `${TASK_WINDOW_STORAGE_KEY}:${sessionId}` : STORAGE_KEY
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

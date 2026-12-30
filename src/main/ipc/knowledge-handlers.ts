/**
 * IPC wiring for the knowledge base feature. Additive and isolated:
 *   - New file + one registration call in ipc.ts (registerKnowledgeIpc).
 *   - Authorizes from the window role like task-source-handlers.
 *   - Synthesizes through the EXISTING, validated sessionManager.send() path,
 *     so the augmented question is routed to the session's already-selected
 *     model by the normal router. This module never imports the engine.
 */
import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { sessionManager } from '../sessionManager'
import { desktopWindowRole } from '../desktop-window-registry'
import { taskSessionForWindow } from '../task-window'
import {
  chunkDocument,
  buildCorpusStats,
  retrieve,
  buildAnswerFromHits,
  rerankQuery,
  type KnowledgeDoc
} from '../../shared/knowledge-corpus'
import { mergeKnowledgeDocs, countUniqueNewDocs } from '../../shared/knowledge-merge'
import { type KnowledgeAnswerOptions } from '../knowledge/knowledge-qa'
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Prompt prefix for the augmented question. Kept local: this IPC path builds
 *  its own structured prompt, distinct from synthesizeKnowledgeAnswer's body. */
const KNOWLEDGE_SYSTEM_PROMPT =
  '你是 EastGenesis 的知识库助手。仅根据【参考资料】内容回答用户问题。若资料中未包含答案,请明确说明资料里找不到,不要编造。引用处使用资料里的编号标签[1]、[2]。'

const KNOWLEDGE_DIR = 'knowledge-index'
const MAX_DOCS = 200
const MAX_QUERY_CHARS = 512

function storeDir(): string { return join(app.getPath('userData'), KNOWLEDGE_DIR) }
function storePath(sessionId: string): string { return join(storeDir(), `${sanitize(sessionId)}.json`) }
function sanitize(id: string): string { return id.replace(/[^A-Za-z0-9._:-]/g, '') }

function authorize(event: IpcMainInvokeEvent, sessionId: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(sessionId)) throw new Error('会话身份无效。')
  const win = BrowserWindow.fromWebContents(event.sender)
  const role = win && desktopWindowRole(win)
  if (!win || win.isDestroyed() || !['main', 'task'].includes(role ?? '')) throw new Error('知识问答只能从主窗口或任务窗口发起。')
  if (role === 'task' && taskSessionForWindow(win) !== sessionId) throw new Error('无法访问其他任务的资料。')
}

function authorizeActiveSession(event: IpcMainInvokeEvent, sessionId: string): void {
  authorize(event, sessionId)
  const session = sessionManager.get(sessionId)
  if (!session || session.meta.status === 'closed') throw new Error('会话不存在或已关闭。')
}

function validateDoc(doc: unknown, index: number): KnowledgeDoc {
  if (!doc || typeof doc !== 'object') throw new Error(`文档 #${index} 格式无效。`)
  const d = doc as Record<string, unknown>
  if (typeof d.id !== 'string' || d.id.length === 0) throw new Error(`文档 #${index} 缺 id。`)
  if (typeof d.content !== 'string' || d.content.length === 0) throw new Error(`文档 #${index} 缺内容。`)
  const out: KnowledgeDoc = { id: d.id, content: d.content }
  if (typeof d.title === 'string') out.title = d.title
  if (typeof d.source === 'string') out.source = d.source
  return out
}

/** Preserve call order across stores, reads and clears in the same session.
 * Authorization must still hold after initialization and any queued operation.
 * A failed call releases its place without poisoning subsequent requests. */
const storeLocks = new Map<string, Promise<void>>()
async function withIndex<T>(event: IpcMainInvokeEvent, sessionId: string, task: () => T): Promise<T> {
  authorize(event, sessionId)
  const previous = storeLocks.get(sessionId) ?? Promise.resolve()
  const next = previous.then(async () => {
    await sessionManager.whenInitialized()
    authorizeActiveSession(event, sessionId)
    return task()
  })
  const settled = next.then(() => undefined, () => undefined)
  storeLocks.set(sessionId, settled)
  try {
    return await next
  } finally {
    if (storeLocks.get(sessionId) === settled) storeLocks.delete(sessionId)
  }
}

/** Merge stored and incoming documents keyed by stable document id. An incoming
 *  document with an id already present replaces it; new ids are appended. The
 *  merged count is capped at MAX_DOCS so a batch cannot exceed the store limit. */
export function mergeDocs(existing: KnowledgeDoc[], incoming: KnowledgeDoc[]): KnowledgeDoc[] {
  return mergeKnowledgeDocs(existing, incoming, MAX_DOCS)
}

/** Atomic replace: write to a temp file in the same directory, then rename over
 *  the target. A failure before rename leaves the previous version readable, so
 *  a partial or interrupted write can never corrupt the known-good index. */
function atomicWrite(path: string, payload: string): void {
  const dir = storeDir()
  const name = path.split(/[/\\]/).pop()!
  const temp = join(dir, `.${sanitize(name)}.${process.pid}.${Date.now()}.tmp`)
  writeFileSync(temp, payload, 'utf8')
  renameSync(temp, path)
}

function loadDocs(sessionId: string): KnowledgeDoc[] {
  const path = storePath(sessionId)
  if (!existsSync(path)) return []
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as KnowledgeDoc[]
  } catch {
    throw new Error('知识库索引文件损坏。')
  }
}

function distinctSources(hits: ReturnType<typeof retrieve>): Array<{ docId: string; title?: string; source?: string }> {
  const seen = new Set<string>()
  const out: Array<{ docId: string; title?: string; source?: string }> = []
  for (const hit of hits) {
    if (seen.has(hit.docId)) continue
    seen.add(hit.docId)
    out.push({ docId: hit.docId, title: hit.docTitle, source: hit.source })
  }
  return out
}

/** Begin dispatch in order, then release the index while the session responds. */
function beginQuestion(sessionId: string, query: string, opts: KnowledgeAnswerOptions) {
  if (typeof query !== 'string' || query.trim().length === 0) throw new Error('查询不能为空。')
  if (query.length > MAX_QUERY_CHARS) throw new Error(`查询长度不得超过 ${MAX_QUERY_CHARS} 字符。`)

  const stored = loadDocs(sessionId)
  if (stored.length === 0) return { accepted: false, citations: [], sources: [], hitCount: 0 }

  const chunks = stored.flatMap((doc) => chunkDocument(doc))
  const corpus = { chunks, stats: buildCorpusStats(chunks) }
  const limit = Math.max(1, Math.min(opts?.limit ?? 3, MAX_DOCS))
  const hits = rerankQuery(query, chunks, retrieve(query, chunks, corpus.stats, { limit }))
  if (hits.length === 0) return { accepted: false, citations: [], sources: [], hitCount: 0 }

  const skeleton = buildAnswerFromHits(hits)
  const augmentedPrompt = `${KNOWLEDGE_SYSTEM_PROMPT}\n\n【参考资料】\n${skeleton.answer}\n\n用户问题:${query}`
  const accepted = sessionManager.send(sessionId, { text: augmentedPrompt })
  return {
    accepted,
    citations: skeleton.citations,
    sources: distinctSources(hits),
    citationSources: hits.map(({ docId, docTitle, source }) => ({ docId, title: docTitle, source })),
    hitCount: skeleton.hitCount
  }
}

export function registerKnowledgeIpc(): void {
  ipcMain.handle('knowledge:store', (event, sessionId: string, docs: unknown[]) => withIndex(event, sessionId, () => {
    if (!Array.isArray(docs)) throw new Error('文档列表格式无效。')
    if (docs.length === 0) throw new Error('至少需要一份文档。')
    // A batch is rejected only when its distinct document set exceeds the store
    // limit; duplicate ids inside the batch do not inflate the raw length.
    const validated = docs.map(validateDoc)
    if (new Set(validated.map((doc) => doc.id)).size > MAX_DOCS) {
      throw new Error(`文档数量不得超过 ${MAX_DOCS}。`)
    }
    mkdirSync(storeDir(), { recursive: true })
    const existing = loadDocs(sessionId)
    const merged = mergeDocs(existing, validated)
    const { uniqueNew, allowed } = countUniqueNewDocs(existing, validated, MAX_DOCS)
    if (!allowed) {
      throw new Error(`文档数量不得超过 ${MAX_DOCS}。已存在 ${existing.length} 份，本次新增唯一文档 ${uniqueNew} 份。`)
    }
    atomicWrite(storePath(sessionId), JSON.stringify(merged))
    return { stored: merged.length }
  }))

  ipcMain.handle('knowledge:ask', async (event, sessionId: string, query: string, opts: KnowledgeAnswerOptions) => {
    const result = await withIndex(event, sessionId, () => beginQuestion(sessionId, query, opts))
    const accepted = await result.accepted
    authorizeActiveSession(event, sessionId)
    return { ...result, accepted }
  })

  ipcMain.handle('knowledge:clear', (event, sessionId: string) => withIndex(event, sessionId, () => {
    const path = storePath(sessionId)
    if (existsSync(path)) rmSync(path)
    return { cleared: true }
  }))
}

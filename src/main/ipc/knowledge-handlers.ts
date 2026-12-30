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
import { closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { withDataLifecycleMutation } from '../data-lifecycle/data-lifecycle-mutation-lock'
import { assertPreparationSessionNotDeleted } from '../permission/preparation-permission-lifecycle'
import { writeDurableFileSync } from '../durable-file'
import {
  assertKnowledgeFileCurrent, knowledgeBinding, KNOWLEDGE_DIRECTORY,
  MAX_SESSION_DOCUMENTS as MAX_DOCS, readSessionDocuments, sessionKnowledgeFiles
} from '../knowledge/session-documents'

/** Prompt prefix for the augmented question. Kept local: this IPC path builds
 *  its own structured prompt, distinct from synthesizeKnowledgeAnswer's body. */
const KNOWLEDGE_SYSTEM_PROMPT =
  '你是 EastGenesis 的知识库助手。仅根据【参考资料】内容回答用户问题。若资料中未包含答案,请明确说明资料里找不到,不要编造。引用处使用资料里的编号标签[1]、[2]。'

const MAX_QUERY_CHARS = 512

function authorize(event: IpcMainInvokeEvent, sessionId: string): void {
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(sessionId)) throw new Error('会话身份无效。')
  const win = BrowserWindow.fromWebContents(event.sender)
  const role = win && desktopWindowRole(win)
  if (!win || win.isDestroyed() || !['main', 'task'].includes(role ?? '')) throw new Error('知识问答只能从主窗口或任务窗口发起。')
  if (role === 'task' && taskSessionForWindow(win) !== sessionId) throw new Error('无法访问其他任务的资料。')
}

function authorizeActiveSession(event: IpcMainInvokeEvent, sessionId: string) {
  authorize(event, sessionId)
  const session = sessionManager.get(sessionId)
  if (!session || session.meta.status === 'closed') throw new Error('会话不存在或已关闭。')
  if (session.meta.id !== undefined && session.meta.id !== sessionId) throw new Error('当前会话身份不一致。')
  return { ...session.meta, id: sessionId }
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
interface IndexScope {
  root: string
  binding: ReturnType<typeof knowledgeBinding>
  verify: () => void
}
async function withIndex<T>(event: IpcMainInvokeEvent, sessionId: string, task: (scope: IndexScope) => Promise<T>): Promise<T> {
  authorize(event, sessionId)
  const root = app.getPath('userData')
  const initial = sessionManager.get(sessionId)?.meta
  if (initial?.id !== undefined && initial.id !== sessionId) throw new Error('当前会话身份不一致。')
  const previousBinding = initial && knowledgeBinding({ ...initial, id: sessionId })
  const previous = storeLocks.get(sessionId) ?? Promise.resolve()
  const next = previous.then(async () => {
    await sessionManager.whenInitialized()
    const binding = previousBinding ?? knowledgeBinding(authorizeActiveSession(event, sessionId))
    const verify = () => {
      const current = authorizeActiveSession(event, sessionId)
      if (app.getPath('userData') !== root || JSON.stringify(knowledgeBinding(current)) !== JSON.stringify(binding)) {
        throw new Error('任务归属已变化，请重新打开当前任务。')
      }
      assertPreparationSessionNotDeleted(root, current)
    }
    return task({ root, binding, verify })
  })
  const settled = next.then(() => undefined, () => undefined)
  storeLocks.set(sessionId, settled)
  try {
    return await next
  } finally {
    if (storeLocks.get(sessionId) === settled) storeLocks.delete(sessionId)
  }
}

function withLockedIndex<T>(event: IpcMainInvokeEvent, sessionId: string, task: (scope: IndexScope) => T): Promise<T> {
  return withIndex(event, sessionId, scope => withDataLifecycleMutation(scope.root, async () => {
    scope.verify()
    return task(scope)
  }))
}

/** Merge stored and incoming documents keyed by stable document id. An incoming
 *  document with an id already present replaces it; new ids are appended. The
 *  merged count is capped at MAX_DOCS so a batch cannot exceed the store limit. */
export function mergeDocs(existing: KnowledgeDoc[], incoming: KnowledgeDoc[]): KnowledgeDoc[] {
  return mergeKnowledgeDocs(existing, incoming, MAX_DOCS)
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
function beginQuestion(sessionId: string, query: string, opts: KnowledgeAnswerOptions, stored: KnowledgeDoc[]) {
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
  ipcMain.handle('knowledge:store', (event, sessionId: string, docs: unknown[]) =>
    withLockedIndex(event, sessionId, ({ root, binding, verify }) => {
      if (!Array.isArray(docs)) throw new Error('文档列表格式无效。')
      if (docs.length === 0) throw new Error('至少需要一份文档。')
      // A batch is rejected only when its distinct document set exceeds the store
      // limit; duplicate ids inside the batch do not inflate the raw length.
      const validated = docs.map(validateDoc)
      if (new Set(validated.map((doc) => doc.id)).size > MAX_DOCS) {
        throw new Error(`文档数量不得超过 ${MAX_DOCS}。`)
      }
      const directory = join(root, KNOWLEDGE_DIRECTORY)
      if (!lstatSync(directory, { throwIfNoEntry: false })) mkdirSync(directory, { mode: 0o700 })
      const index = readSessionDocuments(root, binding)
      const existing = index.docs
      const merged = mergeDocs(existing, validated)
      const { uniqueNew, allowed } = countUniqueNewDocs(existing, validated, MAX_DOCS)
      if (!allowed) {
        throw new Error(`文档数量不得超过 ${MAX_DOCS}。已存在 ${existing.length} 份，本次新增唯一文档 ${uniqueNew} 份。`)
      }
      const { raw, metadata } = index.encode(merged)
      writeDurableFileSync(index.infoPath, metadata, {
        replace: index.bound,
        beforePublish() { verify(); index.assertCurrent() }
      })
      const assertPrepared = index.prepared(metadata)
      writeDurableFileSync(index.path, raw, {
        replace: index.exists,
        beforePublish() { verify(); assertPrepared() }
      })
      return { stored: merged.length }
    }))

  ipcMain.handle('knowledge:ask', async (event, sessionId: string, query: string, opts: KnowledgeAnswerOptions) => {
    const { recheck, ...result } = await withIndex(event, sessionId, async ({ root, binding, verify }) => {
      const index = await withDataLifecycleMutation(root, async () => {
        verify()
        if (typeof query !== 'string' || query.trim().length === 0) throw new Error('查询不能为空。')
        if (query.length > MAX_QUERY_CHARS) throw new Error(`查询长度不得超过 ${MAX_QUERY_CHARS} 字符。`)
        return readSessionDocuments(root, binding)
      })
      // Keep the model dispatch outside the lifecycle lock and its async context.
      const recheck = () => { verify(); if (index.exists) index.assertCurrent(false) }
      recheck()
      return { ...beginQuestion(sessionId, query, opts, index.docs), recheck }
    })
    const accepted = await result.accepted
    recheck()
    return { ...result, accepted }
  })

  ipcMain.handle('knowledge:clear', (event, sessionId: string) =>
    withLockedIndex(event, sessionId, ({ root, binding, verify }) => {
      const files = sessionKnowledgeFiles(root, [sessionId], undefined, binding)
      for (const file of files) {
        verify()
        assertKnowledgeFileCurrent(file)
        unlinkSync(file.path)
      }
      if (files.length && process.platform !== 'win32') {
        const directory = openSync(join(root, KNOWLEDGE_DIRECTORY), constants.O_RDONLY)
        try { fsyncSync(directory) } finally { closeSync(directory) }
      }
      return { cleared: true }
    }))
}

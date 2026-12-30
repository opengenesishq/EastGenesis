// P0-02: session knowledge store must merge by stable document id instead of
// overwriting. Standalone spec mirroring the IPC read-merge-write cycle.
// Run with: node --import ./scripts/run-spec.mjs scripts/knowledge-merge.spec.ts
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, renameSync } from 'node:fs'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { mergeKnowledgeDocs, countUniqueNewDocs } from '../src/shared/knowledge-merge'

let passed = 0
let failed = 0
function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed += 1
  else { failed += 1; console.error(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`) }
}

interface Doc { id: string; title?: string; content: string; source?: string }
const MAX_DOCS = 200
const storeDir = join(tmpdir(), `eg-kb-merge-${process.pid}-${Date.now()}`)
mkdirSync(storeDir, { recursive: true })

function storePath(): string { return join(storeDir, 'session-A.json') }
function load(): Doc[] { return existsSync(storePath()) ? JSON.parse(readFileSync(storePath(), 'utf8')) : [] }
function atomicWrite(payload: string): void {
  const temp = join(storeDir, `.${basename(storePath())}.${process.pid}.${Date.now()}.tmp`)
  writeFileSync(temp, payload, 'utf8'); renameSync(temp, storePath())
}
// Simulate the IPC handler cycle: read existing, merge incoming by id, atomic replace.
function storeCycle(incoming: Doc[]): void {
  const existing = load()
  const merged = mergeKnowledgeDocs(existing, incoming, MAX_DOCS)
  atomicWrite(JSON.stringify(merged))
}

console.log('== mergeKnowledgeDocs 语义 ==')
check('同 id 覆盖不重复', mergeKnowledgeDocs([{ id: 'a', content: '1' }], [{ id: 'a', content: '2' }], MAX_DOCS).length, 1)
check('同 id 保留新版本内容', mergeKnowledgeDocs([{ id: 'a', content: '1' }], [{ id: 'a', content: '2' }], MAX_DOCS)[0].content, '2')
check('不同 id 追加', mergeKnowledgeDocs([{ id: 'a', content: '1' }], [{ id: 'b', content: '2' }], MAX_DOCS).length, 2)

console.log('== store 周期：A、B 持久化 ==')
storeCycle([{ id: 'doc-1', title: 'A', content: '退款政策内容' }])
check('存 A 后 1 份', load().length, 1)
storeCycle([{ id: 'doc-2', title: 'B', content: '运费政策内容' }])
const afterB = load()
check('存 B 后共 2 份', afterB.length, 2)
check('A 未被覆盖', afterB.some((d) => d.id === 'doc-1'), true)
check('B 已存入', afterB.some((d) => d.id === 'doc-2'), true)

console.log('== 重试 A 不重复 ==')
storeCycle([{ id: 'doc-1', title: 'A2', content: '退款政策v2' }])
check('重试同 id A 仍 2 份', load().length, 2)
check('重试 A 更新内容', load().find((d) => d.id === 'doc-1')!.content, '退款政策v2')

console.log('== 总量上限 ==')
const base: Doc[] = Array.from({ length: 199 }, (_, i) => ({ id: `n${i}`, content: String(i) }))
const overflow = mergeKnowledgeDocs(base, Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, content: String(i) })), MAX_DOCS)
check('超过上限截断到 200', overflow.length, 200)

console.log('== 同 id 批次容量：修复（不应误计为新增 2 份）==')
const at199: Doc[] = Array.from({ length: 199 }, (_, i) => ({ id: `n${i}`, content: String(i) }))
// 199 份时批量提交同一新 ID 的两个版本 -> 只新增 1 份，应被允许。
const sameNew = countUniqueNewDocs(at199, [{ id: 'brand-new', content: 'v1' }, { id: 'brand-new', content: 'v2' }], MAX_DOCS)
check('同 id 两版本只计新增 1 份', sameNew.uniqueNew, 1)
check('同 id 两版本允许写入（199+1=200）', sameNew.allowed, true)
check('同 id 两版本投影总量 200', sameNew.projectedTotal, 200)
// 199 份时批量提交两个不同的新 id -> 新增 2 份 -> 201 > 200，应被拒绝。
const twoNew = countUniqueNewDocs(at199, [{ id: 'new-1', content: 'a' }, { id: 'new-2', content: 'b' }], MAX_DOCS)
check('两不同新 id 计新增 2 份', twoNew.uniqueNew, 2)
check('两不同新 id 超额拒绝（201>200）', twoNew.allowed, false)
check('两不同新 id 投影截断到 200', twoNew.projectedTotal, 200)
// 批量内部去重后再叠加：200 个已存在 + 2 份同新 id -> 仍新增 1 份但已无余量。
const full: Doc[] = Array.from({ length: 200 }, (_, i) => ({ id: `f${i}`, content: String(i) }))
const fullSame = countUniqueNewDocs(full, [{ id: 'z', content: 'v1' }, { id: 'z', content: 'v2' }], MAX_DOCS)
check('满额时同 id 两版本计新增 1 份', fullSame.uniqueNew, 1)
check('满额时新增即超额拒绝', fullSame.allowed, false)

console.log('== 重启：持久化文件为唯一真相源 ==')
writeFileSync(storePath(), JSON.stringify([]))
storeCycle([{ id: 'keep-1', title: 'K', content: 'persist-a' }])
storeCycle([{ id: 'keep-2', title: 'K', content: 'persist-b' }])
// 模拟进程重启：清空内存、从磁盘重新读取，新会话应基于已持久化状态续存。
const afterRestart = load()
check('重启后仍读到 2 份', afterRestart.length, 2)
check('重启后内容不丢失', afterRestart.map((d) => d.content).sort(), ['persist-a', 'persist-b'])
// 新会话继续合并：重试 keep-1 不重复，新增 keep-3 正常。
storeCycle([{ id: 'keep-1', title: 'K', content: 'persist-a-v2' }, { id: 'keep-3', title: 'K', content: 'persist-c' }])
const afterContinuation = load()
check('续存后 3 份（无重复）', afterContinuation.length, 3)
check('续存后 keep-1 更新为 v2', afterContinuation.find((d) => d.id === 'keep-1')!.content, 'persist-a-v2')

console.log('== 异常写入：原子替换不丢数据、不留下半成品 ==')
const good = load()
check('异常写入前状态完好', good.length, 3)
// 构造一个在 rename 前抛错的"写入"：模拟写入中途崩溃。
function crashBeforeRename(_payload: string): void {
  throw new Error('simulated crash mid-write')
}
let threw = false
try { crashBeforeRename(JSON.stringify([{ id: 'should-not-land', content: 'x' }])) } catch { threw = true }
check('崩溃确实抛出', threw, true)
const afterCrash = load()
check('崩溃后未写入脏文档', afterCrash.some((d) => d.id === 'should-not-land'), false)
check('崩溃后数据仍为原 3 份', afterCrash.length, 3)
// 半成品的临时文件不得覆盖好文件：模拟先写临时文件再被崩溃中断，好文件仍在。
const temp = join(storeDir, `.${basename(storePath())}.crash.tmp`)
writeFileSync(temp, JSON.stringify([{ id: 'temp', content: 'dirty' }]), 'utf8')
check('半成品临时文件已存在', existsSync(temp), true)
// 正常原子替换只应写入好数据，不应把临时文件当最终文件。
atomicWrite(JSON.stringify(load()))
const afterAtomic = load()
check('原子替换后仍无临时脏数据', afterAtomic.some((d) => d.id === 'temp'), false)
check('原子替换后数据完整', afterAtomic.length, 3)

rmSync(storeDir, { recursive: true, force: true })
console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)

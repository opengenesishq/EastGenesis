// Standalone test for the lexical reranker added on top of BM25 retrieval.
// Run with: node --import ./scripts/run-spec.mjs scripts/knowledge-rerank.spec.ts
import {
  buildCorpusStats,
  rerankQuery,
  rerankSignal,
  buildAnswerSkeleton,
  type KnowledgeChunk,
  type RetrievalHit
} from '../src/shared/knowledge-corpus'

let passed = 0
let failed = 0

function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`)
  }
}

const CHUNK = (id: string, docId: string, title: string, text: string): KnowledgeChunk => ({
  id, docId, docTitle: title, text, index: 0, startOffset: 0
})

console.log('== rerankSignal ==')
// Query "智能模型路由" -> 6 distinct CJK tokens.
const phraseChunk = CHUNK('p', 'dp', '路由指南', '智能模型路由最优选择，覆盖能力与质量。')
const scatteredChunk = CHUNK('s', 'ds', '路由讨论', '智能系统对模型的路由路径做六维打分。')
const partialChunk = CHUNK('pt', 'dpt', '部分', '模型路由自动选择。')

check('空查询返回 base', rerankSignal('', phraseChunk, 3.0), 3.0)
check('未知块返回 base', rerankSignal('智能', undefined, 2.0), 2.0)
check('精确短语 lexical=1 -> base*2', rerankSignal('智能模型路由', phraseChunk, 2.0), 4.0)
check('分散命中 lexical=0.65 -> base*1.65', rerankSignal('智能模型路由', scatteredChunk, 2.0), 3.3)
check('部分覆盖', rerankSignal('智能模型路由', partialChunk, 1.0), 1.5333)
check('leverage 衰减boost', rerankSignal('智能模型路由', phraseChunk, 2.0, 0.5), 3.0)

console.log('== rerankQuery ==')
const rerankChunks = [scatteredChunk, phraseChunk, CHUNK('c', 'dc', '外部', '今日上证综指上涨1.2%')]
const rerankHits: RetrievalHit[] = [
  { chunkId: 's', docId: 'ds', score: 3.3, snippet: '' }, // high BM25, scattered
  { chunkId: 'p', docId: 'dp', score: 3.0, snippet: '' }, // lower BM25, exact phrase
  { chunkId: 'c', docId: 'dc', score: 2.9, snippet: '' } // unrelated
]
const reranked = rerankQuery('智能模型路由', rerankChunks, rerankHits)
check('重排把精确短语块提到首位', reranked.map((h) => h.docId), ['dp', 'ds', 'dc'])
check('重排不丢块(集合不变)', [...new Set(reranked.map((h) => h.chunkId))].sort(), ['c', 'p', 's'])
check('重排保留命中数', reranked.length, 3)
// Single hit passes through unchanged (same reference).
check('单命中原样返回', rerankQuery('智能模型路由', rerankChunks, rerankHits.slice(0, 1)), rerankHits.slice(0, 1))

// Stability: equal lexical score keeps input order.
const sameA = CHUNK('a', 'da', 'A', '智能模型路由智能模型路由')
const sameB = CHUNK('b', 'db', 'B', '智能模型路由智能模型路由')
const stableHits: RetrievalHit[] = [
  { chunkId: 'b', docId: 'db', score: 2.0, snippet: '' },
  { chunkId: 'a', docId: 'da', score: 2.0, snippet: '' }
]
const stable = rerankQuery('智能模型路由', [sameA, sameB], stableHits)
check('等分稳定排序保持输入序', stable.map((h) => h.docId), ['db', 'da'])

console.log('== integration: buildAnswerSkeleton wires reranker ==')
// Manual chunks (no chunkDocument splitting) using known-retrieving text, so
// buildAnswerSkeleton's rerank wiring is exercised end to end.
const ip = CHUNK('p', 'dp', '路由指南', '智能模型路由最优选择覆盖能力与质量')
const isc = CHUNK('s', 'ds', '路由讨论', '智能系统对模型的路由路径做六维打分')
const manualCorpus = { chunks: [ip, isc], stats: buildCorpusStats([ip, isc]) }
const skeleton = buildAnswerSkeleton('智能模型路由', manualCorpus, { limit: 5 })
check('骨架命中2个文档', skeleton.hitCount, 2)
check('精确短语块(dp)排首位', skeleton.citations[0].includes('路由指南'), true)
check('正文带引用编号', skeleton.citations[0].startsWith('[1]'), true)
check('正文含关键词', skeleton.answer.includes('路由'), true)

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)

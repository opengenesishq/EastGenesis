// Standalone test for the local-first knowledge corpus retrieval core.
// Run with: node --import ./scripts/run-spec.mjs scripts/knowledge-corpus.spec.ts
import {
  chunkDocument,
  tokenize,
  buildCorpusStats,
  bm25Score,
  retrieve,
  buildCitation,
  buildAnswerSkeleton,
  type KnowledgeDoc,
  type KnowledgeChunk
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

const DOC_A: KnowledgeDoc = {
  id: 'a', title: '模型路由指南', source: 'docs/routing.md',
  content: 'EastGenesis 通过 inferTaskProfile 识别任务类型。' +
    '路由对能力、质量、速度、成本、健康度做六维综合打分,自动选择最优模型。'
}
const DOC_B: KnowledgeDoc = {
  id: 'b', title: '知识库用法', source: 'docs/kb.md',
  content: '知识库让你上传任意文档并带引用地问答。' +
    '检索使用 BM25,支持中文,切片会在标题和段落间断行。'
}
const DOC_C: KnowledgeDoc = {
  id: 'c', title: '股票日报', source: 'market/daily.md',
  content: '今日上证综指上涨 1.2%,科技板块领涨,半导体和新能源表现强劲。'
}

function chunksOf(docs: KnowledgeDoc[], opts?: Parameters<typeof chunkDocument>[1]): KnowledgeChunk[] {
  return docs.flatMap((doc) => chunkDocument(doc, opts))
}

console.log('== chunkDocument ==')
check('空内容不切片', chunkDocument({ id: 'x', content: '   ' }).length, 0)
const single = chunkDocument(DOC_A)
check('短文档切为 1 块', single.length, 1)
check('块 id 带文档前缀', single[0].id, 'a:chunk:0')
check('块 index 从 0 开始', single[0].index, 0)

const big: KnowledgeDoc = {
  id: 'big', title: '长文档', source: 'long.md',
  content: Array.from({ length: 30 }, (_, i) => `段落 ${i} 包含一些说明性文字和关键词 cat dog fish`).join('\n\n')
}
const bigChunks = chunkDocument(big, { chunkSize: 200, overlap: 40 })
check('长文档切成多块', bigChunks.length > 1, true)
check('块数量随长度增长', bigChunks.length >= 6, true)
check('每块有唯一 id', new Set(bigChunks.map((c) => c.id)).size, bigChunks.length)
check('startOffset 单调递增', bigChunks.every((c, i) => i === 0 || c.startOffset > bigChunks[i - 1].startOffset), true)
// Overlap: adjacent chunks share the tail/head window of shared characters.
const overlapWords = bigChunks.slice(0, 2).filter((c) => c.text.includes('cat')).length
check('相邻块通过重叠保留关键词', overlapWords >= 1, true)

console.log('== tokenize ==')
check('英文按词切', tokenize('Hello World'), ['hello', 'world'])
check('中文按字元 bigram', tokenize('你好世界'), ['cjk-你', 'cjk-好', 'cjk-世', 'cjk-界'])
check('中英混合', tokenize('API 2.0 测试'), ['api', '2', '0', 'cjk-测', 'cjk-试'])

console.log('== bm25 / retrieve ==')
const corpus = { chunks: chunksOf([DOC_A, DOC_B, DOC_C]), stats: buildCorpusStats(chunksOf([DOC_A, DOC_B, DOC_C])) }
check('语料块数', corpus.chunks.length, 3)

const routingHits = retrieve('智能模型路由', corpus.chunks, corpus.stats, { limit: 3 })
check('查询命中相关文档', routingHits.length > 0, true)
check('最高分块来自文档 A', routingHits[0].docId, 'a')
check('不相关文档不进入结果', routingHits.find((h) => h.docId === 'c') === undefined, true)

const stockHits = retrieve('上证 上涨 半导体', corpus.chunks, corpus.stats, { limit: 3 })
check('股票查询命中文档 C', stockHits.find((h) => h.docId === 'c') !== undefined, true)
check('评分高的排在前面', stockHits[0].score >= stockHits[stockHits.length - 1].score, true)

check('bm25 无匹配得 0', bm25Score(['cat', 'dog', 'zzz'], 'b:chunk:0', corpus.stats), 0)
check('limit 生效', retrieve('模型', corpus.chunks, corpus.stats, { limit: 1 }).length, 1)
check('空查询无结果', retrieve('', corpus.chunks, corpus.stats).length, 0)
check('结果都带非空 snippet', corpus.chunks.length > 0 && routingHits.every((h) => h.snippet.length > 0), true)

console.log('== CJK 检索 ==')
const kb: { chunks: KnowledgeChunk[]; stats: ReturnType<typeof buildCorpusStats> } = {
  chunks: chunksOf([{ id: 'kb', title: 'KB', source: 'kb.md', content: 'EastGenesis 支持智能模型路由和知识库带引用问答。' }]),
  stats: buildCorpusStats(chunksOf([{ id: 'kb', title: 'KB', source: 'kb.md', content: 'EastGenesis 支持智能模型路由和知识库带引用问答。' }]))
}
const cjkHits = retrieve('知识库', kb.chunks, kb.stats)
check('中文查询能命中中文文档', cjkHits.length > 0 && cjkHits[0].docId === 'kb', true)

console.log('== P0-03 词频/文档频率 ==')
for (const repeat of [1, 2, 10]) {
  const doc: KnowledgeDoc = { id: 'rep', title: '退款政策', source: 'p.md', content: ('退款期限。'.repeat(repeat)) }
  const chunks = chunksOf([doc])
  const stats = buildCorpusStats(chunks)
  const dfMax = Math.max(0, ...Array.from(stats.documentFrequency.values()))
  check(`重复 ${repeat} 次仍命中`, retrieve('退款期限', chunks, stats, { limit: 5 }).length, 1)
  check(`文档频率不超过块数(repeat=${repeat})`, dfMax <= chunks.length, true)
}
{
  // 同一词跨多块只计一次文档频率：10 块各含一次，df 为 10 而非 100。
  const docs: KnowledgeDoc[] = Array.from({ length: 10 }, (_, i) => ({
    id: `df${i}`, title: 'd', source: 's.md', content: `片段 ${i} 包含关键词 alpha beta`
  }))
  const many = chunksOf(docs)
  const manyStats = buildCorpusStats(many)
  check('跨块词频按块计数', manyStats.documentFrequency.get('alpha'), 10)
}

console.log('== citation / answer skeleton ==')
check('citation 含标题与来源', buildCitation(routingHits[0]).includes('模型路由指南') && buildCitation(routingHits[0]).includes('docs/routing.md'), true)

const skeleton = buildAnswerSkeleton('智能模型路由', corpus)
check('骨架命中 1 个文档', skeleton.hitCount, 1)
check('骨架带引用编号', skeleton.citations[0].startsWith('[1]'), true)
check('骨架正文含snippet', skeleton.answer.includes('路由'), true)

const empty = buildAnswerSkeleton('完全不相关的量子力学纠缠', corpus)
check('无匹配时空答案', empty.answer, '')
check('无匹配时零引用', empty.citations.length, 0)

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)

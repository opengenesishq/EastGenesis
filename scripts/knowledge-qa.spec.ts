// Standalone test for the knowledge base Q&A handler.
// Run with: node --import ./scripts/run-spec.mjs scripts/knowledge-qa.spec.ts
import {
  buildKnowledgeIndex,
  synthesizeKnowledgeAnswer,
  buildContextFromHits,
  type KnowledgeAnswerClient
} from '../src/main/knowledge/knowledge-qa'
import { retrieve, type KnowledgeDoc } from '../src/shared/knowledge-corpus'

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

const DOC_A: KnowledgeDoc = { id: 'a', title: '模型路由指南', source: 'docs/routing.md', content: 'EastGenesis 通过 inferTaskProfile 识别任务类型并智能路由到最优模型。' }
const DOC_B: KnowledgeDoc = { id: 'b', title: '知识库用法', source: 'docs/kb.md', content: '知识库带引用问答让你上传任意文档并检索回答。' }

const index = buildKnowledgeIndex([DOC_A, DOC_B])

// Fake client: records everything it is asked to generate, returns a canned reply.
const captured: { messages: Parameters<KnowledgeAnswerClient['send']>[0] } = { messages: [] }
const fakeClient: KnowledgeAnswerClient = {
  send: async (messages) => { captured.messages = messages; return 'EastGenesis 支持智能模型路由。' }
}

// --- happy path ---
const res = await synthesizeKnowledgeAnswer('智能模型路由', index, fakeClient, { limit: 3 })
check('命中 1 个文档', res.hitCount, 1)
check('返回模型文本', res.answer, 'EastGenesis 支持智能模型路由。')
check('带 1 条引用', res.citations.length, 1)
check('sources 去重', res.sources.length, 1)
check('source 带标题', res.sources[0].title, '模型路由指南')
check('非空', res.empty, false)

// The chat client must have received a citation-backed generation request.
check('system 消息在前', captured.messages[0].role, 'system')
check('system 含参考资料提示', captured.messages[0].content.includes('参考资料'), true)
check('system 含相关 snippet', captured.messages[0].content.includes('最优模型'), true)
check('user 消息=原始查询', captured.messages[1].role, 'user')
check('user 内容即查询', captured.messages[1].content, '智能模型路由')

// --- custom system prompt override ---
const overrideCaptured: { messages: Parameters<KnowledgeAnswerClient['send']>[0] } = { messages: [] }
const overrideClient: KnowledgeAnswerClient = { send: async (m) => { overrideCaptured.messages = m; return 'ok' } }
await synthesizeKnowledgeAnswer('q', index, overrideClient, { systemPrompt: '自定义提示词' })
check('自定义 system 提示词生效', overrideCaptured.messages[0].content, '自定义提示词')

// --- no-match path ---
const emptyCaptured: { messages: Parameters<KnowledgeAnswerClient['send']>[0] } = { messages: [] }
const emptyClient: KnowledgeAnswerClient = { send: async (m) => { emptyCaptured.messages = m; return '' } }
const empty = await synthesizeKnowledgeAnswer('完全不相关的量子纠缠', index, emptyClient)
check('无匹配零命中', empty.hitCount, 0)
check('无匹配答案为空', empty.answer, '')
check('无匹配标记 empty', empty.empty, true)
// Even with no hits, the model still gets the user query.
check('无匹配仍传查询', emptyCaptured.messages[1].content, '完全不相关的量子纠缠')

// --- buildContextFromHits helper ---
const idx2 = buildKnowledgeIndex([DOC_A, DOC_B])
const h = retrieve('知识库', idx2.chunks, idx2.stats, { limit: 5 })
check('context 由 snippet 拼成', buildContextFromHits(idx2.chunks, h).includes('检索'), true)

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)

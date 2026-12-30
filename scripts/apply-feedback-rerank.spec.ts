// Standalone test for feedback-aware lexical reranking.
//
// Covers T1's online upgrade path: the static `rerankSignal` becomes an
// additive, feedback-driven layer (click / accept / skip → per-chunk boost)
// without importing knowledge-corpus.ts and without touching core retrieval.
// Run with: node --import ./scripts/run-spec.mjs scripts/apply-feedback-rerank.spec.ts
import {
  rerankQueryWithFeedback,
  rerankSignalWithFeedback,
  lexicalRelevance,
  tokenize,
  accumulateFeedback,
  type KnowledgeChunk,
  type RetrievalHit,
  type FeedbackMap
} from '../src/shared/apply-feedback-rerank'
import { rerankSignal } from '../src/shared/knowledge-corpus'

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
function checkTrue(label: string, cond: boolean): void {
  if (cond) passed += 1
  else {
    failed += 1
    console.error(`  ✗ ${label} (expected true)`)
  }
}

// ---- tokenization parity with knowledge-corpus.ts ----
check('tokenize word run', tokenize('hello world').join(','), 'hello,world')
check('tokenize CJK char bigram', tokenize('机').join(','), 'cjk-机')
check('tokenize drops punctuation', tokenize('a,b c!').join(','), 'a,b,c')

// ---- lexical relevance ----
check('lexical relevance exact phrase = 1.0', lexicalRelevance('cat on mat', 'cat on mat'), 1)
check('lexical relevance unrelated = 0', lexicalRelevance('cat', 'quantum chromodynamics'), 0)
check('lexical relevance partial coverage = 0.65', lexicalRelevance('cat mat', 'cat sits on mat'), 0.65)

// ---- DoD2 cross-check: identical lexical math to rerankSignal ----
const lexChunks: KnowledgeChunk[] = [
  { id: 'a', text: 'cat on the mat' },
  { id: 'b', text: 'sky and clouds' },
  { id: 'c', text: 'the cat and the mat together' }
]
for (const c of lexChunks) {
  const base = 0.4
  check(`rerankSignal == rerankSignalWithFeedback(fb=0) [${c.id}]`, rerankSignalWithFeedback('cat', c, base, 1, 0), rerankSignal('cat', c, base, 1))
}
check('no chunk returns base untouched', rerankSignalWithFeedback('cat', undefined, 0.7, 1, 3), 0.7)

// ---- scenario: no feedback baseline (b floats above a by base) ----
const fbChunks: KnowledgeChunk[] = [
  { id: 'a', text: 'cat on the mat' }, // lexical 1
  { id: 'b', text: 'sky and clouds' }  // lexical 0
]
const fbHits: RetrievalHit[] = [
  { chunkId: 'a', score: 0.4 }, // base lower
  { chunkId: 'b', score: 0.9 }  // base higher
]
const baseline = rerankQueryWithFeedback('cat', fbChunks, fbHits, {})
check('no-feedback baseline order', baseline.map((h) => h.chunkId), ['b', 'a'])
check('no-feedback baseline scores', baseline.map((h) => h.score), [0.9, 0.8])
checkTrue('feedback preserves input set (no drop)', baseline.length === 2)

// ---- DoD1: a click promotes the clicked doc to the top ----
const clicked = rerankQueryWithFeedback('cat', fbChunks, fbHits, { feedback: new Map([['a', 1]]) })
check('click a promotes it to first', clicked[0].chunkId, 'a')
check('click a score = base*factor*(1+1)', clicked[0].score, 1.6)
check('click keeps the other doc present', clicked.map((h) => h.chunkId), ['a', 'b'])

// ---- DoD1: a skip demotes the skipped doc to the bottom (zeroed, kept) ----
const skipped = rerankQueryWithFeedback('cat', fbChunks, fbHits, { feedback: new Map([['b', -1]]) })
check('skip b zeroes its score', skipped.find((h) => h.chunkId === 'b')!.score, 0)
check('skip b demotes it to last', skipped[skipped.length - 1].chunkId, 'b')
check('skip keeps a present', skipped.find((h) => h.chunkId === 'a')!.score, 0.8)

// ---- feedbackCap bounds the multiplicative factor ----
const capped = rerankSignalWithFeedback('cat', fbChunks[0], 1, 1, 5, 2) // factor 2, cap 2 -> *2
const uncapped = rerankSignalWithFeedback('cat', fbChunks[0], 1, 1, 5) // factor 2, (1+5)=6 -> *6
check('feedbackCap caps the (1+boost) factor', capped, 4)
check('uncapped uses full boost', uncapped, 12)

// ---- stability: equal scores keep input order ----
const tieHits: RetrievalHit[] = [
  { chunkId: 'a', score: 0.5 },
  { chunkId: 'b', score: 0.5 }
]
const tieChunk: KnowledgeChunk[] = [
  { id: 'a', text: 'same here' },
  { id: 'b', text: 'same here' }
]
check('equal scores keep input order', rerankQueryWithFeedback('same', tieChunk, tieHits, {}).map((h) => h.chunkId), ['a', 'b'])

// ---- DoD2: pure / no input mutation ----
const snapHits = JSON.parse(JSON.stringify(fbHits)) as RetrievalHit[]
const snapChunks = JSON.parse(JSON.stringify(fbChunks)) as KnowledgeChunk[]
rerankQueryWithFeedback('cat', fbChunks, fbHits, { feedback: new Map([['a', 2]]) })
check('input hits not mutated', JSON.stringify(fbHits), JSON.stringify(snapHits))
check('input chunks not mutated', JSON.stringify(fbChunks), JSON.stringify(snapChunks))

// ---- edge cases ----
check('empty hits returns empty', rerankQueryWithFeedback('cat', fbChunks, [], {}), [])
check('single hit re-scored by lexical relevance', rerankQueryWithFeedback('cat', fbChunks, fbHits.slice(0, 1), {}), [{ chunkId: 'a', score: 0.8 }])
check('feedback for unknown chunkId is neutral',
  rerankQueryWithFeedback('cat', fbChunks, fbHits, { feedback: new Map([['nope', 5]]) }).map((h) => h.chunkId),
  ['b', 'a'])

// ---- Chinese query + chunk (CJK bigram path) ----
const zhChunks: KnowledgeChunk[] = [{ id: 'z', text: '机器学习的原理与应用' }]
check('Chinese query relevance > 0', lexicalRelevance('机器学习', zhChunks[0].text) > 0, true)
const zh = rerankQueryWithFeedback('机器学习', zhChunks, [{ chunkId: 'z', score: 0.3 }], { feedback: new Map([['z', 1]]) })
check('Chinese feedback promotes zh doc', zh[0].chunkId, 'z')

// ---- accumulateFeedback: exponential decay + additive new signal ----
const accIn: FeedbackMap = new Map([['x', 1], ['y', 1]])
const accNext = new Map([['x', 2], ['y', 0], ['w', 1]])
const accResult = accumulateFeedback(accIn, accNext, 0.5)
check('accumulate decays prior and adds new (x)', accResult.get('x'), 2.5) // 1*0.5 + 2
check('accumulate drops prior when update is 0 (y)', accResult.get('y'), 0.5) // 1*0.5
check('accumulate adds brand-new (w)', accResult.get('w'), 1)

const accSecond = accumulateFeedback(accResult, new Map([['x', 0]]), 0.5)
check('accumulate one more round decays x', accSecond.get('x'), 1.25) // 2.5*0.5
check('accumulate drops w when no longer re-applied', accSecond.get('w'), 0.5) // 1*0.5

// ---- accumulateFeedback does not mutate its arguments ----
const beforeX = new Map(accIn)
accumulateFeedback(accIn, accNext, 0.5)
check('accumulateFeedback keeps its input map', JSON.stringify([...accIn]), JSON.stringify([...beforeX]))

console.log(`== RESULT: ${passed} passed, ${failed} failed ==`)
process.exit(failed === 0 ? 0 : 1)

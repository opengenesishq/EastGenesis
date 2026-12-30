import {buildCorpusStats,chunkDocument,retrieve,buildAnswerSkeleton} from '../../src/shared/knowledge-corpus'
import {writeFileSync} from 'node:fs'
const query='退款期限'
function evaluate(content:string) {
  const chunks=chunkDocument({id:'qa1',title:'退货说明',content})
  const corpus={chunks,stats:buildCorpusStats(chunks)}
  const hits=retrieve(query,chunks,corpus.stats,{limit:3})
  const result=buildAnswerSkeleton(query,corpus,{limit:3})
  return {chars:content.length, chunks:chunks.map(c=>({length:c.text.length, offset:c.startOffset})), distinctSources:new Set(hits.map(h=>h.docId)).size, citations:result.citations, hits:result.hitCount, maxDF:Math.max(...corpus.stats.documentFrequency.values())}
}
const samples=[1,2,10].map(n=>evaluate('退款期限是七天。'.repeat(n)))
const sample2=evaluate('退款期限是七天。'+'这里是其他说明。'.repeat(245)+'退款期限以签收日起算。')
const paragraphs=evaluate("退款期限是七天。"+"其他文字。".repeat(98)+"\n\n"+"说明文字。".repeat(96)+"退款期限从签收日算起。")
const report={samples,sample2,paragraphs}
console.log(report)
writeFileSync('test-results/p0-review-20261216/retrieval.json',JSON.stringify(report,null,2))

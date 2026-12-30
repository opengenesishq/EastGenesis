'use strict'
// The R1 exploratory set now serves as a fixed regression in R2 and R3. The exit code
// describes whether observations were collected. Report non-matches separately.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),{createHash}=require('node:crypto')
const digest=file=>createHash('sha256').update(fs.readFileSync(path.resolve(__dirname,file))).digest('hex')
const read=file=>JSON.parse(fs.readFileSync(path.resolve(__dirname,file),'utf8'))
assert.equal(digest('untuned-cases.json'),'9f77c7f91509553d1a61a2317a424b40bfd30e4d0bc85ae9cb42af0bb054945d')
const cases=read('untuned-cases.json')
const candidate=read('release/manifest.json')
const {historyQuoteSuffix}=require('../../src/main/agent/context-source-quotes.ts')
const {sessionSourceReview}=require('../../src/main/agent/context-source-review.ts')
for(const file of ['src/main/agent/context-source-quotes.ts','src/main/agent/context-source-review.ts','src/main/agent/context-revisions.ts'])assert.equal(digest('../../'+file),candidate.files[file])
const original=['context-review-boundaries-required.cjs','context-source-revisions-required.cjs','context-fidelity-loopback-required.cjs'].map(f=>fs.readFileSync(path.join(__dirname,'../../scripts',f),'utf8')).join('\n').replace(/\\n/g,'\n')
const results=cases.map(([id,subject,expected,text,needle])=>{
 assert(!original.includes(text),id)
 const entries=[{seq:1,event:{kind:'user-message',text,messageId:'synthetic-'+id}}]
 const quote=historyQuoteSuffix(entries,[{role:'user',content:text}])??''
 const notes=sessionSourceReview(entries).notes
 const emitted=quote.includes('"messageId"')&&quote.includes('synthetic-'+id)
 const target=expected==='irrelevant'?null:quote.includes(needle)&&emitted
 const tagged=target===null?null:notes.some(n=>n.text.includes(needle)&&n.topics.includes(expected))
 const matched=target===null?!emitted&&!notes.length:target&&tagged
 return {id,subject,expected,text,needle,emitted,target,tagged,matched,quote,notes}
})
const summary={}
for(const lang of ['Z','E','N']){
 const group=results.filter(x=>x.id.startsWith(lang))
 summary[lang]={cases:group.length,emitted:group.filter(x=>x.emitted).length,targets:group.filter(x=>x.target).length,tagged:group.filter(x=>x.tagged).length,matched:group.filter(x=>x.matched).length}
}
const report={scope:'Fixed regression originally designed after R1 freeze. One synthetic user turn per case, no LLM, no transport, no tool use. Literal retention and suggested topic are separate. Not an estimate of field accuracy.',inputDigest:candidate.inputGroupDigest,sampleSha256:digest('untuned-cases.json'),summary,results}
fs.writeFileSync(path.resolve(__dirname,'evidence/untuned.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(summary))
console.log('did not meet case expectation',results.filter(x=>!x.matched).map(x=>x.id))

'use strict'
// Run against an extracted, independently pinned build. Source-level synthetic
// cases. Electron's app directory is mocked so ledger writes are isolated.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { Module } = require('node:module')
const assert = require('node:assert/strict')
const sha = data => require('node:crypto').createHash('sha256').update(data).digest('hex')
const root = path.resolve(process.argv[2] || path.join(os.tmpdir(),'eg4-r402-build'))
const cases = fs.readFileSync(path.join(__dirname,'r402/blind-cases.json'))
const fixture = JSON.parse(cases)
assert.equal(sha(cases),'2229aa057095906a2a41eafad368f8848fd5bfd8373811eb6ecbc8d910485c85')
const manifest = JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'))
assert.equal(manifest.inputGroupDigest,fixture.input)
assert.equal(manifest.outputGroupDigest,fixture.output)
assert.equal(manifest.files['src/main/agent/context-id-status.ts'],fixture.source)
assert.equal(new Set(fixture.cases.map(c=>c.id)).size,32)
assert.equal(fixture.cases.filter(c=>c.expected!==null).length,8)
const base = fs.mkdtempSync(path.join(os.tmpdir(),'eg-context-holdout-'))
const load = file => require(path.join(root,'src/main',file+'.ts'))
require('tsx/cjs')
const original = Module._load
Module._load = function (name,...args) {
  return name==='electron'?{app:{isPackaged:false,getPath:()=>base}}:original.call(this,name,...args)
}
const {TranscriptWriter} = load('transcript')
const {historyQuoteSuffix,sourceSentences} = load('agent/context-source-quotes')
const {summaryMessage} = load('openai-text-history')
const {reviewQuotedStatus} = load('agent/context-id-status')
Module._load=original
const entries = Object.keys(require.cache).map(p=>path.relative(root,p).replaceAll('\\','/'))
  .filter(p=>p.startsWith('src/')&&p.endsWith('.ts')).sort()
assert.ok(entries.includes('src/main/agent/context-id-status.ts'))
for(const p of entries)assert.equal(sha(fs.readFileSync(path.join(root,p))),manifest.files[p],p)
const user=content=>({role:'user',content})
function run(c,index) {
  const log = new TranscriptWriter('sample-'+(index+1))
  const message = (text,messageId) => ({kind:'user-message',text,messageId,attachments:[]})
  log.next({...message(c.source,'first'),...(c.sourceLocal?{localOnly:true}:{})})
  if (c.later) log.next(message(c.later,'later'))
  log.next(message(c.request,'active'))
  const ledger=log.readAll()
  const prefix=ledger.slice(0,1)
  const suffix=c.hideSource?'':historyQuoteSuffix(prefix,[user(c.source)])
  const history=[summaryMessage('Synthetic record'+suffix)]
  if (c.later&&!c.hidden)history.push(user(c.later))
  const snapshot=JSON.stringify({history,ledger})
  const got=reviewQuotedStatus(c.answer,c.request,history,ledger,'active')
  const preserved=snapshot===JSON.stringify({history,ledger})
  const swapped=got!==undefined
  const required=c.expected!==null
  let detail=null
  if(required&&swapped) {
    const m=/^#(\d+) \[(\d+), (\d+)\] (\{.*\})$/.exec(got.detail)
    const quoted=sourceSentences(c.source)
    const old=JSON.parse(c.answer), next=JSON.parse(c.expected)
    const ids=m?Object.keys(JSON.parse(m[4])):[]
    detail=Boolean(m&&ids.length===2&&Number(m[1])===prefix[0].seq&&ids.every((k,n)=>{
      const source=quoted[Number(m[2+n])-1]
      return JSON.parse(m[4])[k]===old[k]&&next[k]===old[ids[1-n]]&&
        source?.text.includes(next[k])&&source.topics.includes(n===0?'completed':'pending')
    }))
  }
  const pass=preserved&&(required?got?.text===c.expected&&detail===true:!swapped)
  return {id:c.id,required,swapped,detail,preserved,pass}
}
const rows=fixture.cases.map(run)
const score=flag=>({total:rows.filter(r=>r.required===flag).length,passed:rows.filter(r=>r.required===flag&&r.pass).length})
console.log(JSON.stringify({scope:fixture.scope,input:fixture.input,output:fixture.output,source:fixture.source,
  casesSha256:sha(cases),harnessSha256:sha(fs.readFileSync(__filename)),loadedSourceFiles:entries.length,
  correct:score(true),abstain:score(false),failures:rows.filter(r=>!r.pass).map(r=>r.id),rows},null,2))
if (rows.some(r=>!r.pass))process.exitCode=1

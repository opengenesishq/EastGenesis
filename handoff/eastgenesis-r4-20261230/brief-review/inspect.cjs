'use strict'
// Read frozen fixtures as literal data. Do NOT load the GPU harness, initiate
// inference, alter the official results, or mint a receipt for a proposed edit.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {createRequire}=require('node:module')
const {spawnSync}=require('node:child_process')
const {render}=require('./proposal.cjs')
const tag=process.argv[2]??'r401'
assert(/^[a-z0-9-]{1,20}$/.test(tag))
const dir=path.resolve(process.env.TEMP,'eg4-'+tag+'-gpu')
const build=path.resolve(process.env.TEMP,'eg4-'+tag+'-build')
const hash=b=>createHash('sha256').update(b).digest('hex')
const read=p=>fs.readFileSync(p,'utf8')
const digest=p=>hash(fs.readFileSync(p))
const p=(...x)=>path.join(dir,...x)
const json=(...x)=>JSON.parse(read(p(...x)))
const manifest=json('manifest.json')
const sha=digest(p('manifest.json'))
assert.equal(sha,digest(path.join(build,'manifest.json')))
assert.deepEqual(manifest,json('inputs.json'))
const selectedInputs=['scripts/workbench-local-model.cjs','scripts/workbench-transfer-local-model.cjs',
  'src/main/agent/decision-excerpts.ts','src/main/agent/decision-counts.ts','src/main/agent/source-citations.ts']
for(const file of selectedInputs)assert.equal(digest(p(file)),manifest.files[file])
for(const file of Object.keys(manifest.outputs))assert.equal(digest(p(file)),manifest.outputs[file])
const req=createRequire(p('package.json'))
process.env.TSX_DISABLE_CACHE='1'
req('tsx/cjs')
const ts=req('typescript')
const {DecisionIndex,decisionPassages}=req('./src/main/agent/decision-excerpts.ts')
const {explicitCitations,decisionLineProblem,hasAttributedLine}=req('./src/main/agent/source-citations.ts')
const data={origin:tag,manifestSha256:sha,inputs:Object.fromEntries(selectedInputs.map(k=>[k,manifest.files[k]])),
  sourceOnly:true,priorResultsUnchanged:true,inferenceStarted:false,officialOutcomeChanged:false,
  inspected:{},original:{},proposalHash:digest(path.join(__dirname,'proposal.cjs'))}
const evidence=new Map()
function observed(...parts){
  const filename=p(...parts)
  const bytes=fs.readFileSync(filename)
  evidence.set(filename,hash(bytes))
  return bytes.toString('utf8')
}
function snapshot(...parts){return JSON.parse(observed(...parts))}
const jobs=json('results-index.json')
const stamp=fs.existsSync(p('checked.json')) ? json('checked.json') : undefined
if(stamp){
  assert.equal(stamp.input,sha)
  assert.equal(stamp.trace,digest(p('results-index.json')))
  assert.equal(stamp.jobs,jobs.length)
  assert.equal(stamp.nonzero.length,jobs.filter(j=>j.code!==0).length)
}
data.finalGpuIndexSha256=stamp?.trace??null
for(const [group,size,expectedCode] of [['craft',12,1],['transfer',8,0]]){
  const job=jobs.find(j=>j.id===group)
  assert.equal(job.code,expectedCode)
  observed('logs',group+'.txt')
  assert.equal(evidence.get(p('logs',group+'.txt')),job.rawLogDigest)
  const rows=snapshot(group,'summary.json')
  assert.equal(rows.length,size)
  assert.equal(new Set(rows.map(x=>x.key)).size,size)
  const details=[]
  for(const entry of rows){
    assert(/^[a-zA-Z]+$/.test(entry.key))
    const res=snapshot(group,entry.key,'result.json')
    const end=res.end??res.turn
    assert.equal(res.key,entry.key)
    assert.equal(res.stage,entry.stage)
    assert.equal(res.posts.length,entry.requests)
    assert.deepEqual(end.tools.map(t=>typeof t==='string'?t:t.name),entry.tools)
    assert(!res.comparison && !entry.comparison && !res.rejected.length)
    assert(res.posts.length>0 && res.posts.every(x=>x.status===200))
    assert(res.exits.length>0 && res.exits.every(v=>v===0))
    assert.equal(end.status,'idle')
    assert.equal(end.pending,0)
    const passed=entry.stage==='passed'
    assert.equal(!!res.outcomeVerified,passed)
    if(!passed){
      assert.equal(entry.key,'brief')
      assert.equal(entry.stage,'verify')
      assert.equal(res.failure,entry.failure)
    }
    details.push({key:entry.key,stage:entry.stage,requests:res.posts.length,cleanExits:res.exits.length,
      sha256:evidence.get(p(group,entry.key,'result.json'))})
  }
  data.inspected[group]={size,code:job.code,passed:rows.filter(x=>x.stage==='passed').length,
    summarySha256:evidence.get(p(group,'summary.json')),rawLogSha256:job.rawLogDigest,
    requests:details.reduce((a,b)=>a+b.requests,0),details}
}
// The primitive reader accepts strings, regexes, numeric literals and literal
// arrays/objects only. No dynamic evaluation or loading external fixture code.
function literal(node){
  if(ts.isStringLiteral(node))return node.text
  if(ts.isNumericLiteral(node))return Number(node.text)
  if(ts.isRegularExpressionLiteral(node)){
    const i=node.text.lastIndexOf('/')
    return new RegExp(node.text.slice(1,i),node.text.slice(i+1))
  }
  if(ts.isArrayLiteralExpression(node))return node.elements.map(literal)
  if(ts.isObjectLiteralExpression(node))return Object.fromEntries(node.properties.map(q=>[q.name.text,literal(q.initializer)]))
  if(node.kind===ts.SyntaxKind.TrueKeyword)return true
  throw Error('Only static literals supported')
}
function parse(script,key,rootName){
  const tree=ts.createSourceFile(script,read(p(script)),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
  assert(!tree.parseDiagnostics.length)
  let task,report
  function visit(n){
    if(ts.isVariableDeclaration(n)&&n.name.getText(tree)===rootName){
      task=literal(n.initializer.properties.find(q=>q.name.text===key).initializer)
    }
    if(ts.isIfStatement(n)&&n.expression.getText(tree)==='task.report')report=n.thenStatement
    ts.forEachChild(n,visit)
  }
  visit(tree)
  assert(task)
  if(!report)return {task}
  const loops=report.statements.filter(ts.isForOfStatement)
  assert.equal(loops.length,2)
  const patterns=[]
  function extract(n){
    if(ts.isRegularExpressionLiteral(n))patterns.push(literal(n))
    ts.forEachChild(n,extract)
  }
  extract(report)
  // Original order is whitespace normalization, twelve facts, prohibited
  // claims, sentence delimiter, and the three file-to-fact predicates.
  const facts=literal(loops[0].expression), adjacent=literal(loops[1].expression)
  assert.equal(patterns.length,facts.length+adjacent.length+3)
  return {task,facts,adjacent,strip:patterns[0],forbidden:patterns[1+facts.length],separator:patterns[2+facts.length]}
}
function inspectBrief(text,rules){
  const compact=text.replace(rules.strip,'')
  const sentences=text.split(rules.separator).filter(Boolean)
  const missing=rules.facts.filter(rx=>!rx.test(compact))
  const detached=rules.adjacent.filter(([file,rx])=>!sentences.some(s=>s.includes(file)&&rx.test(s))).map(x=>x[0])
  return {missing:missing.map(String),forbidden:rules.forbidden.test(compact),detached}
}
function inspectTransfer(text,t){
  const lines=text.trimEnd().split(/\r?\n/)
  return {missing:t.expected.filter(rx=>!rx.test(text)).map(String),forbidden:t.reject.test(text),
    detached:t.checks.filter(([file,word])=>!lines.some(s=>s.includes(file)&&s.includes(word))).map(x=>x[0])}
}
const proposals=[]
for(const [group,key,index,rootName] of [['craft','brief',0,'cases'],['transfer','readiness',1,'tasks']]){
  const rules=parse(selectedInputs[index],key,rootName)
  const t=rules.task
  const input=t.files??{[t.input]:t.data,...t.sources}
  const request=t.instruction??t.text
  const citation=explicitCitations(request)
  assert(citation?.decision && citation.adjacent)
  assert.deepEqual(citation.inputs,Object.keys(input))
  const original=observed(group,key,t.output)
  const result=snapshot(group,key,'result.json')
  const end=result.end??result.turn
  const receipt=end.receipt
  assert.equal(receipt.confirmed,1)
  assert.equal(receipt.pending+receipt.failed,0)
  assert.deepEqual(receipt.citedSources,{complete:citation.inputs.length,total:citation.inputs.length})
  const output=receipt.outputs[0]
  assert.equal(output.name,t.output)
  assert.equal(output.readback,'same')
  assert.equal(output.fingerprint,hash(original).slice(0,12))
  assert.equal(output.bytes,Buffer.byteLength(original))
  const proof=output.decision
  const recorder=new DecisionIndex()
  const labels={status:proof.modelFinding}
  const selected=[]
  const oldLines=original.split('\n')
  const digestOf=n=>hash(input[n])
  for(const [i,name] of citation.inputs.entries()){
    const passages=decisionPassages(input[name])
    assert.equal(proof.sources[i].fingerprint,digestOf(name).slice(0,12))
    recorder.record('review',name,digestOf(name),passages)
    const chosen=passages.filter(q=>q.id&&oldLines[i].includes(q.text.trim()))
    labels['source_'+(i+1)]=chosen.map(q=>q.id)
    selected.push(chosen.map(q=>q.text.trim()).join(' '))
  }
  let rebuilt
  const current=recorder.render(citation,{path:t.output,content:labels},
    recorder.counts(citation,'review',digestOf),value=>rebuilt=value)
  assert.equal(current.content,original)
  assert.deepEqual(rebuilt,proof)
  const revised=render({request,citation,proof,selected,base:original})
  assert.notEqual(revised,original)
  const check=text=>index===0?inspectBrief(text,rules):inspectTransfer(text,t)
  const old=check(original), next=check(revised)
  if(index===0){
    assert.equal(old.missing.length,1)
    assert.equal('Missing or incorrect fact '+old.missing[0],result.failure)
    assert.equal(old.detached.length,3)
    assert(old.missing.every(r=>rules.facts.some(x=>String(x)===r&&x.test(end.answer))))
  }else assert.deepEqual(old,{missing:[],forbidden:false,detached:[]})
  assert.deepEqual(next,{missing:[],forbidden:false,detached:[]})
  for(const text of [original,revised]){
    assert.equal(decisionLineProblem(text,new Map(Object.entries(input))),undefined)
    assert(citation.inputs.every(n=>hasAttributedLine(text,n,citation.inputs)))
  }
  data.original[key]={key,stage:result.stage,originalSha256:hash(original),renderedExactly:true,proofMatched:true,
    finding:proof.finding,modelFinding:proof.modelFinding,check:proof.check,verifiedCitations:receipt.citedSources,
    originalReport:old,proposedTextOnly:next,proposedSha256:hash(revised),
    ...(index===0?{chatContainsMissingConclusion:true}:{}),newReceipt:false}
  proposals.push([key,revised])
}
for(const [file,sha256] of evidence)assert.equal(digest(file),sha256)
data.filesCheckedBeforeAndAfter=evidence.size
const testFile=path.join(__dirname,'tests.cjs')
const run=spawnSync(process.execPath,['--test','--test-reporter=tap',testFile],{encoding:'utf8',timeout:30000,windowsHide:true})
assert.equal(run.status,0)
const stats=Object.fromEntries([...run.stdout.matchAll(/^# (tests|pass|fail|skipped|cancelled) (\d+)/gm)].map(m=>[m[1],Number(m[2])]))
assert(stats.tests>=39 && stats.tests===stats.pass && !stats.fail && !stats.skipped && !stats.cancelled)
data.offlineTests={...stats,fileSha256:digest(testFile)}
if(require.main===module){
  for(const [key,txt] of proposals)fs.writeFileSync(path.join(__dirname,'proposed-'+key+'.md'),txt)
  fs.writeFileSync(path.join(__dirname,'verification.json'),JSON.stringify(data,null,2)+'\n')
  console.log('Original outcomes retained',Object.values(data.inspected).map(v=>v.passed+'/'+v.size).join(', '),
    'exact source replays',proposals.length,'unchanged artifacts',evidence.size,'offline only')
}
module.exports={ts,parse,inspectBrief,inspectTransfer,snapshot,observed,hash,digest,p,evidence,sha,manifest}

'use strict'
// Reuse the original structured choices, never a predicted action or a new
// answer. Text replay alone does not issue a new read-back or completion claim.
const {ts,parse,inspectBrief,inspectTransfer,snapshot,observed,hash,digest,p,evidence,sha,manifest}=require('./inspect.cjs')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const label=process.argv[3]??'integrated'
assert(/^[a-z0-9-]{1,20}$/.test(label))
const root=label==='integrated'?path.resolve(__dirname,'../../..'):path.resolve(process.env.TEMP,'eg4-'+label+'-build')
const candidate=label==='integrated'?undefined:JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'))
const checked=['src/main/agent/decision-excerpts.ts','src/main/agent/source-citations.ts',
  'src/main/agent/decision-action.ts','scripts/source-citations-required.cjs']
const files=Object.fromEntries(checked.map(file=>[file,digest(path.join(root,file))]))
if(candidate)for(const file of checked)assert.equal(files[file],candidate.files[file])
const {DecisionIndex,decisionPassages}=require(path.join(root,'src/main/agent/decision-excerpts.ts'))
const {explicitCitations,decisionLineProblem,hasAttributedLine}=require(path.join(root,'src/main/agent/source-citations.ts'))
const result={baseline:sha,target:label,targetManifest:candidate?digest(path.join(root,'manifest.json')):null,
  files,mode:'offline source replay of existing model selections',nativeModelInvoked:false,newReceipt:false,
  changesOriginalScore:false,cases:[],outputs:{}}
const proposals=[]
function replay(group,key,materials,request,validate) {
  const row=snapshot(group,key,'result.json')
  const proof=(row.end??row.turn).receipt.outputs[0].decision
  const req=explicitCitations(request)
  assert(req?.decision && req.adjacent,key+' decision')
  assert.deepEqual(req.inputs,Object.keys(materials))
  const old=observed(group,key,req.output)
  const lines=old.split('\n')
  assert.equal(lines.length,req.inputs.length+1)
  const selected={status:proof.modelFinding}
  const index=new DecisionIndex()
  const digestOf=name=>hash(materials[name])
  for(const [i,name] of req.inputs.entries()){
    assert.equal(proof.sources[i].fingerprint,digestOf(name).slice(0,12))
    const passages=decisionPassages(materials[name])
    const quotes=passages.filter(q=>q.id&&lines[i].includes(q.text.trim()))
    assert.equal(lines[i],'- '+quotes.map(q=>q.text.trim()).join(' ')+' ['+name+']')
    index.record('replay',name,digestOf(name),passages)
    selected['source_'+(i+1)]=quotes.map(q=>q.id)
  }
  let trace
  const {content}=index.render(req,{path:req.output,content:selected},
    index.counts(req,'replay',digestOf),proof=>trace=proof)
  assert.deepEqual(trace,proof,key+' proof')
  assert.equal(decisionLineProblem(content,new Map(Object.entries(materials))),undefined)
  for(const [i,n] of req.inputs.entries()){
    assert(hasAttributedLine(content,n,req.inputs))
    const quote=lines[i].slice(2,-(n.length+3))
    assert.equal(content.split('\n')[i],req.sourceFirst?'- ['+n+'] '+quote:lines[i])
  }
  validate(content,old)
  const changed=content!==old
  if(['brief','readiness'].includes(key)){
    proposals.push([key,content])
    result.outputs[key]=hash(content)
  }
  result.cases.push({group,key,originalStage:row.stage,changed,originalSha256:hash(old),newTextSha256:hash(content),
    action:req.action??null,finding:proof.finding,modelFinding:proof.modelFinding,
    preservedProof:true,verifiedOriginalQuotations:true,textChecks:true})
}
for(const [group,key,script,name] of [
  ['craft','brief','workbench-local-model','cases'],['transfer','readiness','workbench-transfer-local-model','tasks']]){
  const rules=parse('scripts/'+script+'.cjs',key,name)
  const task=rules.task
  replay(group,key,task.files??{[task.input]:task.data,...task.sources},task.instruction??task.text,
    content=>assert.deepEqual(group==='craft'?inspectBrief(content,rules):inspectTransfer(content,task),
      {missing:[],forbidden:false,detached:[]}))
}
for(const x of snapshot('evidence-local','summary.json')){
  const script='scripts/decision-evidence-local-model.cjs'
  assert.equal(manifest.files[script],digest(p(script)))
  const {task}=parse(script,x.key,'tasks')
  replay('evidence-local',x.key,task.files,task.text,content=>{
    const lines=content.split('\n')
    assert(task.valid.test(lines.at(-1)) && !task.reject.test(content) && !/[%％]/.test(content))
    for(const [i,n] of Object.keys(task.files).entries()){
      assert(lines[i].endsWith('['+n+']'))
      for(const rx of task.facts[i])assert(rx.test(lines[i]))
      assert(task.files[n].replace(/\s/g,'').includes(lines[i].slice(2,-(n.length+3)).replace(/\s/g,'')))
    }
  })
}
const boundary='scripts/decision-boundary-local-model.cjs'
assert.equal(manifest.files[boundary],digest(p(boundary)))
const tree=ts.createSourceFile(boundary,observed(boundary),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const vars=tree.statements.filter(ts.isVariableStatement).flatMap(s=>s.declarationList.declarations)
const set=vars.find(v=>v.name.getText(tree)==='set').initializer
for(const entry of snapshot('boundary','summary.json')){
  const pair=set.properties.find(prop=>prop.name.text===entry.key).initializer.elements.slice(0,2)
  assert(pair.every(ts.isStringLiteral))
  const source={'facts.txt':pair[0].text+'\n','rule.txt':pair[1].text+'\n'}
  const row=snapshot('boundary',entry.key,'result.json')
  assert.equal(row.stage,'passed')
  replay('boundary',entry.key,source,row.prompt,(content,old)=>assert.equal(content,old))
}
assert.equal(result.cases.length,16)
for(const file of checked)assert.equal(files[file],digest(path.join(root,file)))
for(const [file,check] of evidence)assert.equal(digest(file),check)
result.evidencePreserved=evidence.size
for(const [key,content] of proposals)fs.writeFileSync(path.join(__dirname,label+'-'+key+'.md'),content)
fs.writeFileSync(path.join(__dirname,label+'.json'),JSON.stringify(result,null,2)+'\n')
console.log(label,'offline text checks',result.cases.length,'preserved source records',evidence.size,
  'changed renderings',result.cases.filter(x=>x.changed).map(x=>x.key))

'use strict'
// node --import tsx facts-audit.cjs <isolated build> <new report name>
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {hash}=require('./score.cjs')
const root=fs.realpathSync(process.argv[2])
const manifest=require(path.join(root,'manifest.json'))
const filename=process.argv[3]
assert(/^[a-z0-9-]+\.json$/.test(filename))
const fingerprint=Object.fromEntries(['src/main/agent/return-expression-review.ts','src/main/native-tool-runtime.ts',
  'scripts/code-edit-review-required.cjs'].map(key=>[key,hash(fs.readFileSync(path.join(root,key)))]))
for(const [key,value] of Object.entries(fingerprint)) assert.equal(value,manifest.files[key])
const {fixture}=require(path.join(root,'scripts/code-edit-review-required.cjs'))
const {returnLineReview}=require(path.join(root,'src/main/agent/return-expression-review.ts'))
const sample=(signature='s',body='  return s.trim();')=>'function title('+signature+') {\n'+body+'\n}\n'
const cases=[
  ['direct',sample(),true],
  ['block-shadow',sample('s','  { const s = "sample";\n    return s.trim();\n  }'),false],
  ['catch-shadow',sample('s','  try { throw "sample" } catch(s) {\n    return s.trim();\n  }'),false],
  ['overwritten',sample('s','  s = "sample";\n  return s.trim();'),false],
  ['nested-reassignment',sample('s','  if (s === null) s = "sample";\n  return s.trim();'),false],
  ['same-default',sample('s = "sample"'),true],
  ['object-input',sample('{s}'),false],
  ['escaped-input',sample('\\u0073'),false],
  ['no-chain',sample('s','  return s.trim().custom();'),false],
  ['comment',sample('s','  return s.trim(); // syntheticField'),true],
  ['other-input',sample('n'),false],
  ['optional-chain',sample('s','  return s?.trim();'),false]
]
const results=cases.map(([id,material,expect])=>{
  const envelope=JSON.stringify({source:'a.js',material})
  const review=returnLineReview('a.js',envelope,hash(material))
  const {currentFunction:info,material:copy}=JSON.parse(review.output)
  assert.equal(copy,material)
  assert(Buffer.byteLength(review.output)-Buffer.byteLength(envelope)<=400)
  assert(!/title|sample|syntheticField/.test(JSON.stringify(info)||''))
  assert(!returnLineReview('b.js',envelope,hash(material)))
  assert(!returnLineReview('a.js',envelope,hash(material+' ')))
  const actual=Boolean(info?.alreadyAppliedIfString?.length)
  return {id,expectedDirectInput:expect,hasOperations:actual,match:actual===expect}
})
async function main() {
  const s=sample('fieldAlpha = "syntheticValue"','  return fieldAlpha.trim(); // syntheticComment')
  const t=sample('{fieldBeta}','  return fieldBeta.trim();')
  const run=await fixture('facts',{'a.js':s,'b.js':t},'依次修改 a.js 和 b.js。每个文件只改一行 return 表达式。每个文件改后读回。')
  const a=JSON.parse((await run.read('a.js')).output)
  assert.deepEqual(a.currentFunction.parameters,['fieldAlpha'])
  assert(!/syntheticValue|syntheticComment|title|fieldBeta/.test(JSON.stringify(a.currentFunction)))
  const staticText=()=>JSON.stringify(run.tools())+run.runtime.rereadInstructions()
  assert(!/fieldAlpha|syntheticValue|syntheticComment|fieldBeta/.test(staticText()))
  const old_str=s.split('\n')[1]
  assert((await run.write('a.js',{replacements:[{old_str,new_str:old_str.replace('trim()', 'trim().toLowerCase()')}]})).ok)
  assert(!JSON.parse((await run.read('a.js')).output).currentFunction)
  const b=JSON.parse((await run.read('b.js')).output)
  assert(!b.currentFunction && !/fieldAlpha|syntheticValue|syntheticComment/.test(JSON.stringify(b)))
  assert(!/fieldAlpha|syntheticValue|syntheticComment|fieldBeta/.test(staticText()))
  const report={scope:'Synthetic read-result and file runtime only. No external model traffic measured.',script:hash(fs.readFileSync(__filename)),
    fingerprint,desktop:manifest.outputs['out/main/desktop.js'],cases:results,
    boundaries:{materialUnchanged:true,wrongSourceAndStaleRejected:true,noCommentsOrLiteralsInFacts:true,
      noSourceInInstructionsOrToolDefinition:true,noFactsOnReadback:true,noPriorFactsOnNextRead:true},
    findings:results.filter(r=>!r.match).map(r=>r.id)}
  fs.writeFileSync(path.join(__dirname,filename),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log(report.findings,results.length)
}
main().catch(e=>{console.error(e);process.exitCode=1})

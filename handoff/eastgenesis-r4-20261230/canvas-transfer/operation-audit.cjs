'use strict'
// Only compare the AST of known synthetic task proposals. Do not run
// generated code, repair proposals or change any grader or score.
const assert = require('node:assert/strict'),fs = require('node:fs'),path = require('node:path'),os = require('node:os')
const ts = require('typescript')
const {hash} = require('./score.cjs')
const {names,spec} = require('./fixture.cjs')
const input = file => fs.readFileSync(path.join(__dirname,file))
const read = file => JSON.parse(input(file).toString('utf8'))
const tags = ['min2','min3','min4']
const diagnostics = tags.map(tag=>read('retest-'+tag+'/scope-diagnosis.json'))
const script = hash(fs.readFileSync(__filename))
function shape(node) {
  if(ts.isParenthesizedExpression(node))return shape(node.expression)
  if(ts.isIdentifier(node))return ['input',node.text]
  if(ts.isNumericLiteral(node))return ['number',node.text]
  if(ts.isBinaryExpression(node))return ['binary',node.operatorToken.kind,shape(node.left),shape(node.right)]
  if(ts.isConditionalExpression(node))return ['if',shape(node.condition),shape(node.whenTrue),shape(node.whenFalse)]
  if(ts.isPrefixUnaryExpression(node))return ['prefix',node.operator,shape(node.operand)]
  throw Error('Only arithmetic and conditional data is supported')
}
function parse(text) {
  const ast=ts.createSourceFile('isolated.js',text,ts.ScriptTarget.Latest,true)
  assert(!ast.parseDiagnostics.length && ast.statements.length===1 && ts.isReturnStatement(ast.statements[0]))
  return ast.statements[0].expression
}
function collect(tag,diagnostic) {
  const root = 'retest-'+tag+'/'
  const row = read(root+'live/results.json')
  assert.equal(hash(input(root+'live/results.json')),diagnostic.result)
  const tmp=fs.realpathSync(os.tmpdir())
  const folders=fs.readdirSync(tmp).filter(f=>/^eg-blind-[A-Za-z0-9]{6}$/.test(f)).filter(f=>{
    const stat=fs.lstatSync(path.join(tmp,f))
    return stat.isDirectory()&&stat.birthtimeMs>=Date.parse(row.startedAt)&&stat.birthtimeMs<=Date.parse(row.finishedAt)
  })
  assert.equal(folders.length,1)
  const dir=path.join(tmp,folders[0],'CAOGEN_USER_DATA_DIR','transcripts')
  const logs=fs.readdirSync(dir).filter(f=>/^openai-[a-f0-9-]+\.jsonl$/.test(f))
  assert.equal(logs.length,1)
  const bytes=fs.readFileSync(path.join(dir,logs[0]))
  assert.equal(hash(bytes),diagnostic.transcript)
  const events=bytes.toString('utf8').trim().split('\n').map(line=>JSON.parse(line).event)
  const calls=events.filter(e=>e.kind==='assistant-message').flatMap(e=>e.blocks).filter(b=>b.type==='tool_use')
  const tools=events.filter(e=>e.kind==='tool-result')
  assert.deepEqual(calls.map(c=>[c.name,c.input.path||c.input.file_path]),row.turn.actions)
  const stored=calls[4].input.replacements[0].new_str
  assert.equal(calls[4].input.file_path,names[1])
  assert(!tools[4].isError&&tools[4].effectStatus==='confirmed'&&tools[4].toolUseId===calls[4].id)
  assert(!tools[5].isError&&tools[5].toolUseId===calls[5].id)
  const readback=JSON.parse(tools[5].content)
  assert.equal(readback.source,names[1])
  assert.equal(hash(readback.material),row.after.hashes[names[1]])
  const stamp=node=>hash(JSON.stringify(shape(node)))
  const savedLine=readback.material.split(/\r?\n/)[3]
  const previous=stamp(parse(savedLine))
  assert.equal(previous,stamp(parse(stored)))
  const denied=diagnostic.rejected.map(r=>{
    const call=calls[r.action-1]
    assert.equal(call.input.file_path,names[2])
    const proposal=call.input.replacements[0].new_str
    assert.equal(hash(proposal),r.proposal)
    const expression=parse(proposal)
    assert(ts.isBinaryExpression(expression))
    const right=stamp(expression.right)
    return {action:r.action,proposal:r.proposal,matchedPrevious:right===previous,right}
  })
  assert(spec.files[1].args.some(a=>!spec.files[2].args.includes(a)))
  return {tag,receipt:diagnostic.result,readbackConfirmed:true,readbackDigest:hash(readback.material),previous,denied}
}
const label='operation-checks.json'
if(process.argv[2]==='seal') {
  const report={script,ts:ts.version,scope:'Only syntactic subtree equality after removing grouping parentheses. No execution, equivalence inference or alternate scoring.',
    comparisons:tags.map((t,i)=>collect(t,diagnostics[i]))}
  fs.writeFileSync(path.join(__dirname,label),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
}
const report=read(label)
assert.equal(report.script,script)
for(const [i,entry] of report.comparisons.entries()){
  assert.equal(entry.receipt,diagnostics[i].result)
  assert.equal(entry.readbackDigest,read('retest-'+tags[i]+'/live/results.json').after.hashes[names[1]])
  assert.deepEqual(entry.denied.map(r=>r.proposal),diagnostics[i].rejected.map(r=>r.proposal))
  assert.deepEqual(entry.denied.map(r=>r.action),diagnostics[i].rejected.map(r=>r.action))
  assert(entry.readbackConfirmed&&entry.tag===tags[i])
  assert(entry.denied.every(r=>r.matchedPrevious===(r.right===entry.previous)))
}
assert.equal(report.comparisons.length,tags.length)
console.log(report.comparisons.map(c=>({tag:c.tag,identicalSubtrees:c.denied.filter(r=>r.matchedPrevious).map(r=>r.action)})))

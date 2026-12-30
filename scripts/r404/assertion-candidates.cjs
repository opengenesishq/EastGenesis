'use strict'

// Experiment only. Inputs are two confirmed return lines and compact
// position metadata, plus one authorized yes/no probe per alternate. No
// project path, example data, test output, domain identifier or answer key.
const ts=require('typescript')
function direct(line) {
  if (typeof line!=='string' || line.length>4096 || /[\n\r\u2028\u2029]/.test(line)) return
  const head='function scope() {\n'
  const file=ts.createSourceFile('trial.ts',head+line+'\n}',ts.ScriptTarget.Latest,true)
  const body=file.statements[0]?.body
  if (file.parseDiagnostics.length || file.statements.length!==1 || !body || body.statements?.length!==1) return
  const statement=body.statements[0]
  if (!ts.isReturnStatement(statement) || !statement.expression) return
  const call=statement.expression
  if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.questionDotToken || call.typeArguments ||
      call.arguments.length>12 || call.arguments.some(ts.isSpreadElement)) return
  const args=call.arguments.map(arg=>{
    const text=arg.getText(file)
    let root=arg
    while(ts.isPropertyAccessExpression(root) && !root.questionDotToken) root=root.expression
    return {start:arg.getStart(file)-head.length,end:arg.end-head.length,text,
      simple:ts.isIdentifier(root) && /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){0,4}$/.test(text)}
  })
  return {callee:call.expression.getText(file),args}
}
function permutations(values) {
  if (!values.length) return [[]]
  return values.flatMap((next,i)=>permutations(values.filter((_,j)=>i!==j)).map(row=>[next,...row]))
}

function alternatives({from,to,moves}) {
  const original=direct(from),current=direct(to)
  if (!original || !current || original.callee!==current.callee || original.args.length!==current.args.length ||
      !Array.isArray(moves) || !moves.length || moves.length>3) return
  const changed=new Set()
  const slots=new Set()
  for (const move of moves) {
    if (!Array.isArray(move?.target) || !Array.isArray(move?.source) ||
        move.target.length!==1 || move.source.length!==1 ||
        ![...move.target,...move.source].every(x=>Number.isSafeInteger(x) && x>0 && x<=original.args.length)) return
    const i=move.target[0]-1,j=move.source[0]-1
    if (i===j || changed.has(i) || current.args[i].text!==original.args[j].text) return
    changed.add(i)
    slots.add(i)
    slots.add(j)
  }
  if (slots.size<2 || slots.size>3) return
  const indices=[...slots].sort((a,b)=>a-b)
  if (indices.some(i=>!original.args[i].simple || !current.args[i].simple ||
    (!changed.has(i) && original.args[i].text!==current.args[i].text))) return
  const references=indices.map(i=>original.args[i].text)
  if(new Set(references).size!==indices.length) return
  const candidates=new Set()
  for (const order of permutations(references)) {
    let result=to
    for (let i=indices.length-1;i>=0;i--) {
      const {start,end}=current.args[indices[i]]
      result=result.slice(0,start)+order[i]+result.slice(end)
    }
    if (result!==to) candidates.add(result)
  }
  return candidates.size && candidates.size<=5 ? [...candidates] : undefined
}

function compare(edit,probe) {
  const options=alternatives(edit)
  if (!options) return {kind:'unsupported',probes:0}
  const passed=[]
  let probes=0
  for (const candidate of options) {
    probes++
    let result
    try {result=probe(candidate)} catch {return {kind:'unknown',probes}}
    if (typeof result!=='boolean') return {kind:'unknown',probes}
    if (result) passed.push(candidate)
  }
  return {kind:passed.length===0?'none':passed.length===1?'unique':'ambiguous',
    probes,passed:passed.length,...(passed.length===1?{candidate:passed[0]}:{})}
}

module.exports={compare}

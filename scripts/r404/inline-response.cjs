'use strict'

// Deterministic in-memory responder. It sees a user message and the real
// read payload, never the project ID, generator, evaluator or hidden inputs.
// It initially uses declaration order. Only after an actual counterexample
// in the read does it fit direct references to all USER-VISIBLE assertions.
function infer(request,path,fields) {
  const rows=request.split('\n')
  const aliases=rows.map(s=>/^import \{ \w+ as (\w+) \} from '\.\/([^']+)';$/.exec(s))
    .filter(m=>m && m[2]===path)
  if(aliases.length!==1) return
  const tests=rows.map(s=>/^\w+\.(?:deepStrictEqual|strictEqual)\((\w+)\(([^()]*)\), (.+)\);$/.exec(s))
    .filter(m=>m && m[1]===aliases[0][1]).map(m=>({args:JSON.parse('['+m[2]+']'),expected:JSON.parse(m[3])}))
  if(!tests.length)return
  const slots=fields.map(key=>tests[0].args.map((_,position)=>position).filter(i=>
    tests.every(row=>Object.is(row.args[i],key===null?row.expected:row.expected[key]))))
  return slots.every(match=>match.length===1)?slots.map(m=>m[0]):undefined
}

function proposal(page,request,round=1) {
  const text=page.material
  const names=/export function \w+\(([^)]+)\)/.exec(text)[1].split(',').map(p=>p.trim().split(':')[0])
  const old=text.split('\n').find(row=>/^\s+return /.test(row))
  const object=old.includes('{')
  const array=old.includes('[')
  const fields=object?[...old.matchAll(/(\w+)\s*:/g)].map(m=>m[1]):array?names.map((_,i)=>i):[null]
  const advice=page.assertionReview
  const inferred=advice?.phase==='before' && advice.kind==='mismatch' ? infer(request,page.source,fields) : undefined
  const next=fields.map((_,i)=>names[inferred?inferred[i]:i])
  const expr=object?'{ '+fields.map((k,i)=>k+': '+next[i]).join(', ')+' }':array?'['+next.join(', ')+']':next[0]
  return {old_str:old,new_str:'  return '+'('.repeat(round)+expr+')'.repeat(round)+';'}
}
module.exports={proposal}

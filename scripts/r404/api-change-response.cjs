'use strict'
// Deterministic offline responder. No file, network, project, fixture or
// scoring access. Receives one model-visible read plus the requested edit.
function decode(text) {
  let page
  try{page=JSON.parse(text)}catch{}
  if(typeof page?.material==='string')return page
  return {material:text}
}
function declaration(text,requested) {
  const {material}=decode(text)
  const first=material.split('\n')[0]
  if(!first.startsWith('export function ')||!requested.startsWith('export function '))throw Error('signature')
  return {old_str:first,new_str:requested}
}
function caller(text,[oldName,newName]) {
  const {material,callReview}=decode(text)
  if(![oldName,newName].every(name=>/^[A-Za-z_]\w*$/.test(name)))throw Error('alias')
  const lines=material.split('\n')
  let applied=false
  if(callReview?.kind==='parameterOrder') {
    const {line,priorSlots}=callReview
    const match=lines[line-1]?.match(/^(\s*return\s+)([A-Za-z_]\w*)\(([^()]+)\);$/)
    const args=match?.[3].split(',').map(s=>s.trim())
    if(match?.[2]===oldName&&args.every(arg=>/^[A-Za-z_]\w*$/.test(arg))&&
       Array.isArray(priorSlots)&&priorSlots.length===args.length&&new Set(priorSlots).size===args.length&&
       priorSlots.every(n=>Number.isInteger(n)&&n>=1&&n<=args.length)) {
      lines[line-1]=match[1]+oldName+'('+priorSlots.map(n=>args[n-1]).join(', ')+');'
      applied=true
    }
  }
  const changed=lines.join('\n').replace(new RegExp('\\b'+oldName+'\\b','g'),newName)
  return {pair:{old_str:material.trimEnd(),new_str:changed.trimEnd()},applied}
}
module.exports={declaration,caller,decode}

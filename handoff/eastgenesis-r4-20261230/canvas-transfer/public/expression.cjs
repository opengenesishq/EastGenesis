'use strict'
// Interpret the return expression only. Never import candidate JS or execute its text.
const assert=require('node:assert/strict')
function compile(text,params){
  assert(text.length>0&&text.length<300)
  const atoms=text.match(/===|\b[a-zA-Z_]\w*\b|\b(?:0|[1-9]\d*)\b|[+*?:()-]|\s+/g)
  assert(atoms && atoms.join('')===text && !/(\+\+|--|\/\*|\*\/)/.test(text),'Unsupported expression')
  assert(atoms.every(t=>!/^[a-zA-Z_]/.test(t)||params.includes(t)),'Unknown parameter')
  const tokens=atoms.filter(t=>t.trim())
  assert(tokens.length<=100)
  let cursor=0
  const take=t=>tokens[cursor]===t&&++cursor
  function atom(){
    const token=tokens[cursor++]
    let fn
    if(token==='('){
      fn=expr()
      assert(take(')'))
    }else if(token==='-'||token==='+'){
      const operand=atom()
      fn=v=>token==='-'?-operand(v):+operand(v)
    }else if(params.includes(token))fn=v=>v[params.indexOf(token)]
    else if(/^[0-9]+$/.test(token))fn=()=>Number(token)
    else throw Error('Unexpected token')
    return fn
  }
  const operators={
    '*':[3,(a,b)=>a*b],'+':[2,(a,b)=>a+b],'-':[2,(a,b)=>a-b],
    '===':[1,(a,b)=>a===b]
  }
  function expr(min=0){
    let fn=atom()
    while(Object.hasOwn(operators,tokens[cursor])&&operators[tokens[cursor]][0]>=min){
      const [priority,op]=operators[tokens[cursor++]]
      const left=fn,right=expr(priority+1)
      fn=v=>op(left(v),right(v))
    }
    if(min===0&&take('?')){
      const condition=fn,yes=expr()
      assert(take(':'))
      const no=expr()
      fn=v=>condition(v)?yes(v):no(v)
    }
    return fn
  }
  const run=expr()
  assert.equal(cursor,tokens.length)
  return (...values)=>run(values)
}
module.exports=compile

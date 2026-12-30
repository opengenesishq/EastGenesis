'use strict'
// Restricted expression data interpreter. Identifiers can only refer to the
// named inputs. There are no calls, dynamic lookups, property reads or writes.
const assert = require('node:assert/strict')
module.exports = function compile(text, parameters) {
  assert(typeof text==='string' && text.length>0 && text.length<=320,'Expression length limit')
  const raw = text.match(/!==|===|&&|\|\||\?\?|""|''|[A-Za-z_$][\w$]*|0|[!?:()]|[ \t]+/g)
  assert(raw && raw.join('')===text,'Unsupported expression')
  const tokens = raw.filter(t=>t.trim())
  assert(tokens.length<=100,'Expression too large')
  let cursor = 0
  const take = t => tokens[cursor]===t && ++cursor
  const literal = new Map([['true',true],['false',false],['null',null],['""',''],["''",''],['0',0]])
  function primary() {
    if(take('!')) {
      const child=primary()
      return input=>!child(input)
    }
    if(take('(')) {
      const value=expression()
      assert(take(')'),'Missing parenthesis')
      return value
    }
    const token=tokens[cursor++]
    if(literal.has(token)) return ()=>literal.get(token)
    const index=parameters.indexOf(token)
    assert(index>=0,'Unexpected identifier')
    return input=>input[index]
  }
  function equality() {
    let value=primary()
    while(tokens[cursor]==='==='||tokens[cursor]==='!==') {
      const equality=tokens[cursor++]==='===',left=value,right=primary()
      value=input=>(left(input)===right(input))===equality
    }
    return value
  }
  function and(value) {
    while(take('&&')) {
      const left=value,right=equality()
      value=input=>left(input)&&right(input)
    }
    return value
  }
  function expression() {
    let value=equality()
    if(tokens[cursor]==='??') {
      do {
        cursor++
        const left=value,right=equality()
        value=input=>left(input)??right(input)
      }while(tokens[cursor]==='??')
    }else{
      value=and(value)
      while(take('||')) {
        const left=value,right=and(equality())
        value=input=>left(input)||right(input)
      }
    }
    if(take('?')) {
      const test=value,yes=expression()
      assert(take(':'),'Missing branch')
      const no=expression()
      value=input=>test(input)?yes(input):no(input)
    }
    return value
  }
  const evaluate=expression()
  assert(cursor===tokens.length,'Unexpected token or mixed nullish/logical operators')
  return (...values)=>evaluate(values)
}

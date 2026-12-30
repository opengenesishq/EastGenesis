'use strict'
// Input contract: a single expression, after binding and scope validation.
// This optional diagnostic never loads the candidate as executable code.
// Only direct identifiers, constants and pure JS selectors are supported.
const ts = require('node:module').createRequire(require('node:path').resolve('package.json'))('typescript')
const K = ts.SyntaxKind
const isName = s => typeof s === 'string' && /^[A-Za-z_$][a-zA-Z_$0-9]{0,39}$/.test(s)
function selectorTree(text, parameters, literals) {
  if (typeof text !== 'string' || !text.trim() || text.length>512 || /[\r\n\u2028\u2029]/.test(text)) return
  const ast=ts.createSourceFile('selector.js','const value = ('+text+');',ts.ScriptTarget.Latest,false,ts.ScriptKind.JS)
  if (ast.parseDiagnostics.length || ast.statements.length!==1) return
  const decl=ast.statements[0]
  if (!ts.isVariableStatement(decl) || decl.declarationList.declarations.length!==1) return
  const expr=decl.declarationList.declarations[0].initializer
  if (!expr || !ts.isParenthesizedExpression(expr) || expr.getText(ast)!=='('+text+')') return
  let count=0
  function visit(node,depth=0) {
    if (++count>64 || depth>16) throw Error('complex')
    const child=n=>visit(n,depth+1)
    if (ts.isParenthesizedExpression(node))return child(node.expression)
    if (ts.isIdentifier(node)) {
      const index=parameters.indexOf(node.text)
      if (index<0 || node.text!==node.getText(ast))throw Error('not a parameter')
      return {op:'arg',index}
    }
    if (node.kind===K.TrueKeyword || node.kind===K.FalseKeyword || node.kind===K.NullKeyword)
      return {op:'const',value:node.kind===K.NullKeyword ? null : node.kind===K.TrueKeyword}
    if (ts.isNumericLiteral(node) || ts.isStringLiteral(node)) {
      if (ts.isNumericLiteral(node) && !/^(?:0|[1-9][0-9]{0,5})$/.test(node.getText(ast)))throw Error('not a simple integer')
      const value=ts.isNumericLiteral(node) ? Number(node.text) : node.text
      literals.add(value)
      return {op:'const',value}
    }
    if (ts.isPrefixUnaryExpression(node) && node.operator===K.ExclamationToken)
      return {op:'!',a:child(node.operand)}
    if (ts.isConditionalExpression(node))
      return {op:'?',a:child(node.condition),b:child(node.whenTrue),c:child(node.whenFalse)}
    if (ts.isBinaryExpression(node)) {
      const op=node.operatorToken.getText(ast)
      if (!['||','&&','??','===','!=='].includes(op))throw Error('unsupported operator')
      if (['||','&&','??'].includes(op)) {
        for(const x of [node.left,node.right])if(ts.isBinaryExpression(x)){
          const nested=x.operatorToken.getText(ast)
          if(['||','&&','??'].includes(nested) && ((op==='??') !== (nested==='??')))throw Error('unparenthesized nullish')
        }
      }
      const a=child(node.left),b=child(node.right)
      // Comparing two independent inputs would need a richer alias analysis.
      if (['===','!=='].includes(op) && a.op!=='const' && b.op!=='const')throw Error('nonliteral comparison')
      return {op,a,b}
    }
    throw Error('unsupported syntax')
  }
  return visit(expr)
}
const truth=value=>value!==null && typeof value==='object' ? value.truthy : Boolean(value)
function select(node,args) {
  if(node.op==='arg')return args[node.index]
  if(node.op==='const')return node.value
  const a=select(node.a,args)
  switch(node.op){
    case '!':return !truth(a)
    case '&&':return truth(a)?select(node.b,args):a
    case '||':return truth(a)?a:select(node.b,args)
    case '??':return a===null||a===undefined?select(node.b,args):a
    case '===':return a===select(node.b,args)
    case '!==':return a!==select(node.b,args)
    case '?':return select(truth(a)?node.b:node.c,args)
    default:throw Error('unsupported node')
  }
}
function review(before,after,parameters) {
  const unsupported={state:'unsupported'}
  if(!Array.isArray(parameters)||parameters.length<1||parameters.length>3||
    !parameters.every(isName)||new Set(parameters).size!==parameters.length)return unsupported
  try {
    const literals=new Set([false,true,0,'',null,undefined])
    const left=selectorTree(before,parameters,literals),right=selectorTree(after,parameters,literals)
    if(!left||!right)return unsupported
    // The trees branch only by strict comparison against a fixed literal,
    // by truthiness and by nullishness. For every other value preserve the
    // parameter identity and truthiness. Keep -0 distinct at the output.
    const values=parameters.map(()=>[...literals,-0,{truthy:false},{truthy:true}])
    const total=values[0].length**parameters.length
    if(total>4096)return unsupported
    const args=[]
    let compared=0,different=0
    function walk(i) {
      if(i===parameters.length){
        compared++
        if(!Object.is(select(left,args),select(right,args)))different++
        return
      }
      for(const v of values[i]){args[i]=v;walk(i+1)}
    }
    walk(0)
    return {state:different?'different':'same',compared,different}
  } catch { return unsupported }
}
module.exports=review

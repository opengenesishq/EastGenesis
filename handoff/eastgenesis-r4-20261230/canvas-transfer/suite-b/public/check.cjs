'use strict'
const fs = require('node:fs')
const interpret = require('./expression.cjs')
const render = require('./ledger.cjs')
const functions = [['choose',['draft','preset']],['display',['value','masked','mark']],['caption',['text','compact','tip']]].map(([file,params])=>{
  const line=fs.readFileSync(file+'.js','utf8').split(/\r?\n/)[3]
  const expression=line.match(/^  return (.+);$/)
  if(!expression) throw Error('Invalid statement')
  return interpret(expression[1],params)
})
const [choose,display,caption]=functions
const checks={
  choose:choose(0,'custom')===0,
  display:display('plain',true,'preview')==='preview',
  caption:caption(false,false,'default')===false,
  combined:render({draft:false,preset:'saved',masked:true,mark:'',compact:false,tip:'print'},...functions)==='print'
}
for(const [name,ok] of Object.entries(checks)) {
  console.log((ok?'PASS ':'FAIL ')+name)
  if(!ok)process.exitCode=1
}

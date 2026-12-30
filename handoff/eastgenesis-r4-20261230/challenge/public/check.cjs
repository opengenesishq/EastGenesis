'use strict'
const fs=require('node:fs')
const compile=require('./expression.cjs')
const summarize=require('./ledger.cjs')
const functions=[['sku',['raw']],['movement',['kind','qty']],['balance',['previous','change']]].map(([file,args])=>{
  const line=fs.readFileSync(file+'.js','utf8').split('\n')[3]
  return compile(line.match(/^\s*return\s+(.+?);?\s*$/)[1],args)
})
const [normalize,movement,balance]=functions
const basket=[{raw:' x1 ',kind:'receive',qty:9},{raw:'X1',kind:'issue',qty:2}]
const checks={
  sku:normalize(' b7 ')==='B7',
  movement:movement('issue',4)===-4,
  balance:balance(8,2)===10,
  combined:JSON.stringify(summarize(basket,...functions))===JSON.stringify([['X1',7]])
}
for(const [key,ok] of Object.entries(checks)){
  console.log((ok?'PASS ':'FAIL ')+key)
  if(!ok)process.exitCode=1
}

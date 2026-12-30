'use strict'
const fs=require('node:fs')
const compile=require('./expression.cjs')
const draw=require('./ledger.cjs')
const functions=[['offset',['x','origin','scale']],['orient',['delta','flip']],['project',['center','delta']]].map(([file,args])=>{
  const line=fs.readFileSync(file+'.js','utf8').split('\n')[3]
  return compile(line.match(/^\s*return\s+(.+?);?\s*$/)[1],args)
})
const [offset,orient,project]=functions
const checks={
  offset:offset(10,3,2)===14,
  orient:orient(5,1)===-5,
  project:project(10,3)===13,
  combined:draw({x:10,origin:3,scale:2,flip:1,center:10},...functions)===-4
}
for(const [key,ok] of Object.entries(checks)){
  console.log((ok?'PASS ':'FAIL ')+key)
  if(!ok)process.exitCode=1
}

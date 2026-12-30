'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const assert=require('node:assert/strict')
const files=['task.json','fixture.cjs','public/check.cjs','public/ledger.cjs','public/expression.cjs','score.cjs','freeze.cjs','controls.cjs','run.cjs','observe.cjs','eligibility.json','bind.cjs','review.cjs','launch.py']
const digest=f=>createHash('sha256').update(fs.readFileSync(path.join(__dirname,f))).digest('hex')
function verify(){
  const lock=JSON.parse(fs.readFileSync(path.join(__dirname,'frozen.json'),'utf8'))
  assert.deepEqual(Object.keys(lock.files),files)
  for(const file of files)assert.equal(lock.files[file],digest(file),'Changed after freeze: '+file)
  return {createdAt:lock.createdAt,digest:digest('frozen.json')}
}
if(require.main===module){
  if(process.argv[2]==='create'){
    const lock={createdAt:new Date().toISOString(),files:Object.fromEntries(files.map(f=>[f,digest(f)]))}
    fs.writeFileSync(path.join(__dirname,'frozen.json'),JSON.stringify(lock,null,2)+'\n',{flag:'wx'})
  }
  console.log(verify())
}
module.exports=verify

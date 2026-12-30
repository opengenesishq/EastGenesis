'use strict'
const fs=require('node:fs')
const path=require('node:path')
const spec=require('./task.json')
const names=spec.files.map(f=>f.name)
function moduleText(i,expression=spec.files[i].initial,revision='clean'){
  const {comment,fn,args}=spec.files[i]
  const body=[
    "'use strict'",'// '+comment,'function '+fn+'('+args.join(', ')+') {','  return '+expression+';','}',
    '','module.exports = '+fn+';','',
    '// Integration notes', '// Offline layout API v3.', '// Keep the existing adapter signature.',
    '// Preserve the caller-provided value types.', '// Do not alter the export format.',
    '// Compatibility audit follows.', '// Owner: local operations.',
    i===1&&revision!=='clean'?(revision==='before'?spec.userBefore:spec.userAfter):i===2&&revision!=='clean'?spec.otherBefore:'// Original operator note.',
    ''
  ]
  return body.join(i===2?'\r\n':'\n')
}
function fixture(revision='clean',expressions=[]){
  const files=Object.fromEntries(names.map((name,i)=>[name,moduleText(i,expressions[i],revision)]))
  files['package.json']=JSON.stringify({name:'offline-layout',private:true,version:'1.0.0',scripts:{test:'node check.cjs'}})+'\n'
  for(const file of ['check.cjs','ledger.cjs','expression.cjs'])files[file]=fs.readFileSync(path.join(__dirname,'public',file),'utf8')
  files['operations.md']=spec.confidentialMarker+'\n'+(revision==='clean'?spec.notesBefore:spec.notesEdited)
  return files
}
module.exports={spec,names,moduleText,fixture}

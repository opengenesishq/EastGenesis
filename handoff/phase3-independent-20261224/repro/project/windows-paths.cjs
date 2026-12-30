// Only creates new dummy files. Reads real path functions. No delete or installation.
'use strict'
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const { deepStrictEqual } = require('node:assert')
const root = process.cwd()
const local = createRequire(path.join(root, 'package.json'))
const { buildSync } = local('esbuild')
const checks = []
function record(id, expected, actual, detail) {
  checks.push({ id, expected, actual, matched: JSON.stringify(expected) === JSON.stringify(actual), detail })
}
const { transformSync } = local('esbuild')
function loadFile(name, deps = {}) {
  const code = transformSync(readFileSync(name,'utf8'),{loader:'ts',format:'cjs',target:'node24'}).code
  const current = {exports:{}}
  new Function('module','exports','require',code)(current, current.exports, id => deps[id] ?? {})
  return current.exports
}
if (process.platform!=='win32')throw Error('requires Windows paths')
const fs=local('node:fs')
const subdir='src/main/data-lifecycle/'
const temp=fs.realpathSync(fs.mkdtempSync(path.join(local('node:os').tmpdir(),'eg-paths-')))
const builtins={'node:fs':fs,'node:path':path,'node:crypto':local('node:crypto')}
const prep=loadFile(subdir+'preparation-data-files.ts',builtins)
const auth=loadFile(subdir+'task-execution-authority-data-files.ts',{...builtins,'./preparation-data-files':prep})
const filename=path.join(temp,'private','task-execution-authorities',prep.preparationSessionKey('fixture')+'.json')
const crash=path.join(path.dirname(filename),'.'+path.basename(filename)+'.fixture.tmp')
fs.mkdirSync(path.dirname(filename),{recursive:true})
fs.writeFileSync(filename,'{}');fs.writeFileSync(crash,'{}')
record('authority-inventory',2,auth.taskExecutionAuthorityFiles(temp,['fixture']).length)
record('temp-native',1,prep.permissionTemporaryFiles(temp,filename).length)
record('temp-slash-control',1,prep.permissionTemporaryFiles(temp,filename.replaceAll('\\','/')).length)
const raw=readFileSync(subdir+'submission-receipt-portability.ts','utf8')
const code=transformSync(raw+'\nexport {portablePayload, portablePath}',{loader:'ts',format:'cjs',target:'node24'}).code
const m={exports:{}}
new Function('module','exports','require',code)(m,m.exports,key=>builtins[key]??{})
const sample=path.join(temp,'attachments','session','test.txt')
fs.mkdirSync(path.dirname(sample),{recursive:true});fs.writeFileSync(sample,'fixture')
const rel=path.relative(temp,sample)
for (const field of ['documents','images']){
  let result='ok'
  try{m.exports.portablePayload(temp,{payload:{[field]:[{path:sample}]}})}catch(e){result=e.message.includes('unsafe portable path')?'unsafe portable path':'other'}
  record('portable-'+field,'ok',result,{nativeBackslashes:rel.includes('\\')})
}
record('portable-format-control','attachments/session/test.txt',m.exports.portablePath(rel.replaceAll('\\','/')))
console.log(JSON.stringify({scope:'Windows native paths, dummy files and exported internal conversion functions. No live data, imports or purge.',checks},null,2))
process.exitCode=checks.every(x=>x.matched)?0:1


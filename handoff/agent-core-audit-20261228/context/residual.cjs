'use strict'
// From project root: node <path>/residual.cjs [new output path]
// Creates one synthetic pack under a new temporary directory, then reads the
// standalone session residual inventory. Does not perform any delete operation.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const req=require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const runner=req('tsx/cjs/api')
const files=['src/main/agent/context-pack-persistence.ts','src/main/data-lifecycle/project-session-purge.ts']
const hashes=Object.fromEntries(files.map(p=>[p,crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')]))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'eg-ctx-dummy-'))
process.env.CAOGEN_USER_DATA_DIR=root
const [{persistContextPack,restoreContextPack,contextPackPath},{scanStandaloneSessionResiduals}]=files.map(p=>runner.require(path.resolve(p),__filename))
const id='synthetic-context-only',sdk='synthetic-sdk'
const before=scanStandaloneSessionResiduals(root,id,sdk)
const saved=persistContextPack(root,id,{summary:'offline-test',sourceMessageCount:3,boundarySeq:5,recent:[{role:'user',content:'test text'}]})
const restored=restoreContextPack(root,id)
assert.equal(restored.digest,saved.digest)
const after=scanStandaloneSessionResiduals(root,id,sdk)
const result={scope:'Synthetic context pack persisted and scanned for residuals in an isolated empty directory. No deletion performed.',hashes,before,after,foundOnDisk:fs.existsSync(contextPackPath(root,id)),restored:restored.digest===saved.digest,sum:Object.values(after).reduce((a,b)=>a+b,0)}
console.log(JSON.stringify(result,null,2))
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(result,null,2)+'\n',{flag:'wx'})


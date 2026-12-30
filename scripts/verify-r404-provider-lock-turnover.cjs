'use strict'
// node --import tsx scripts/verify-r404-provider-lock-turnover.cjs
// A second call after a failed release must revalidate the exact old owner.
// All directories and all test owners are created in a new local sandbox.
const fs = require('node:fs')
const path = require('node:path')
const { syncBuiltinESMExports } = require('node:module')
const { providerStoreMutationLockPaths: paths, withProviderStoreMutationLock: lock } =
  require('../src/main/provider/providerStoreMutationLock.ts')
const base = path.resolve(__dirname,'../tmp/r404')
fs.mkdirSync(base,{recursive:true})
const home = fs.mkdtempSync(path.join(base,'provider-turnover-'))
const fresh = name => {
  const folder=path.join(home,name)
  fs.mkdirSync(folder,{mode:0o700})
  return folder
}
const capture = run => { try { run() } catch(error) { return error } }
const raw=fs.renameSync
const platform=Object.getOwnPropertyDescriptor(process,'platform')
const failed=[]
let checked=0
try {
  if(process.platform!=='win32')Object.defineProperty(process,'platform',{value:'win32',configurable:true})
  const other=fresh('other')
  const replacement=lock(other,()=>fs.readFileSync(paths(other).ownerFile))
  for(const variant of ['intact','moved','replaced','corrupt','still busy','replace during retry']) {
    checked++
    const root=fresh(variant)
    const f=paths(root)
    const row={variant,commits:0,unrelated:0,retries:0,after:0}
    const original=()=>row.commits++
    const follow=()=>row.after++
    const expect=(test,reason)=>{if(!test && !row.reason)row.reason=reason}
    let stage='initial'
    try {
      fs.renameSync=(from,to)=>{
        if(from===f.lockDirectory && to.startsWith(f.lockDirectory+'.released-')){
          if(stage==='next'){
            row.retries++
            if(variant==='replace during retry'&&row.retries===1){
              fs.writeFileSync(f.ownerFile,replacement,{mode:0o600})
              throw Object.assign(Error('sharing'),{code:'EPERM'})
            }
          }
          if(stage==='initial'||(variant==='still busy'&&stage==='next'))throw Object.assign(Error('busy'),{code:'EBUSY'})
        }
        return raw(from,to)
      }
      syncBuiltinESMExports()
      const first=capture(()=>lock(root,original))
      expect(first?.code==='LOCK_IO' && row.commits===1,'initial result')
      const prior=fs.readFileSync(f.ownerFile)
      stage='next'
      lock(other,()=>row.unrelated++)
      expect(fs.readFileSync(f.ownerFile).equals(prior),'cross-profile cleanup')
      if(variant==='moved')raw(f.lockDirectory,path.join(home,'retired'))
      if(variant==='replaced')fs.writeFileSync(f.ownerFile,replacement,{mode:0o600})
      if(variant==='corrupt')fs.writeFileSync(f.ownerFile,'damaged',{mode:0o600})
      const second=capture(()=>lock(root,follow))
      if(variant==='intact'||variant==='moved'){
        expect(!second && row.after===1 && !fs.existsSync(f.lockDirectory),'fresh operation')
        expect(row.retries===(variant==='moved'?1:2),'release count')
      } else if(variant==='still busy'){
        expect(second?.code==='LOCK_IO' && !row.after && row.retries<=5 && fs.readFileSync(f.ownerFile).equals(prior),'persistent conflict')
        stage='clear'
        lock(root,follow)
        expect(row.after===1 && !fs.existsSync(f.lockDirectory),'post-conflict recovery')
      } else if(variant==='corrupt'){
        expect(second?.code==='LOCK_CORRUPT' && !row.after && !row.retries &&
          fs.readFileSync(f.ownerFile,'utf8')==='damaged','invalid owner')
      } else {
        expect(second && !row.after && fs.readFileSync(f.ownerFile).equals(replacement),'replacement removed')
        expect(row.retries===(variant==='replaced'?0:1),'retry after identity change')
      }
      expect(row.commits===1 && row.unrelated===1,'callback replay')
    } catch { row.reason='capture error' }
    finally { fs.renameSync=raw;syncBuiltinESMExports() }
    if(row.reason)failed.push(row)
  }
} finally { Object.defineProperty(process,'platform',platform) }
console.log(JSON.stringify({suite:'r404-provider-lock-turnover',checked,passed:checked-failed.length,failed}))
if(failed.length||checked!==6)process.exitCode=1

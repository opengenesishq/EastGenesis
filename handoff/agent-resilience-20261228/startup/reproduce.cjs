'use strict'
// Run from the project root. Uses only listed build/script files from the frozen input.
// Each reproduction creates a new copy under %TEMP%, never an existing profile.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),os=require('node:os')
const {spawnSync}=require('node:child_process'),{randomBytes,createHash}=require('node:crypto')
const hash=n=>createHash('sha256').update(fs.readFileSync(n)).digest('hex')
const {source,sha256}=require('./frozen.json')
assert.equal(process.platform,'win32')
const original=fs.realpathSync(process.argv[2]||path.join(os.tmpdir(),source))
const suffix=randomBytes(8).toString('hex')
const dst=path.resolve(os.tmpdir(),'eg-model-resume-1228-'+suffix)
const modules=fs.realpathSync(path.join(process.cwd(),'node_modules'))
assert.equal(modules,fs.realpathSync(path.join(original,'node_modules')))
for(const [relative,sha] of Object.entries(sha256)){
  const f=path.resolve(original,relative)
  assert(f.startsWith(original+path.sep)&&fs.realpathSync(f)===f)
  assert.equal(hash(f),sha,relative)
}
fs.mkdirSync(dst)
for(const relative of Object.keys(sha256)){
  const target=path.join(dst,relative)
  fs.mkdirSync(path.dirname(target),{recursive:true})
  fs.copyFileSync(path.join(original,relative),target,fs.constants.COPYFILE_EXCL)
}
fs.symlinkSync(modules,path.join(dst,'node_modules'),'junction')
for(const p of ['drive','drive/home','drive/roam','drive/local','drive/temp','drive/cache'])fs.mkdirSync(path.join(dst,p))
for(const step of ['prepare-copy','observe-local-probes','execute']){
  const child=spawnSync(process.execPath,[path.join(__dirname,step+'.cjs'),dst,'run-'+suffix],{stdio:'inherit',windowsHide:true})
  assert.equal(child.status,0,step)
}
console.log('Results saved under','run-'+suffix)

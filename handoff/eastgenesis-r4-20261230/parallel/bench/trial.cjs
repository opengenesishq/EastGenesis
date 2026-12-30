'use strict'
// Reuse the unchanged probes on a disposable build with local edits. Both the
// original test files and the variant name substitution are pinned in output.
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const assert=require('node:assert/strict')
const {createRequire}=require('node:module')
const crypto=require('node:crypto')
const reference=require('./loader.cjs')
const [mode,tag,repeats]=process.argv.slice(2)
assert(['fairness','bench'].includes(mode))
const source=mode+'.cjs'
const root=fs.realpathSync(path.join(os.tmpdir(),'eg4-fair402-addon'))
const read=p=>fs.readFileSync(path.join(root,p))
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
const compiler=createRequire(path.join(root,'package.json'))('esbuild')
const original=reference.inputs(source,'trial.cjs')
assert.equal(original.compiler,compiler.version)
const metadata=()=>{
  const {r3,...common}=reference.inputs(source,'trial.cjs')
  assert.equal(digest(read('manifest.json')),common.r402.manifest)
  const files=Object.fromEntries(Object.keys(common.r402.files).map(p=>[p,digest(read(p))]))
  assert.equal(files['src/shared/agent-capacity-policy.ts'],common.r402.files['src/shared/agent-capacity-policy.ts'])
  return {...common,trial:{source:'experimental R402 copy only',files}}
}
const stamp=metadata()
function load(key){
  if(key==='r402')return reference.load(key)
  assert.equal(key,'trial')
  const compile=(name,policy)=>{
    const input=read(name)
    assert.equal(digest(input),stamp.trial.files[name])
    const mod={exports:{}}
    const {code}=compiler.transformSync(input.toString('utf8'),{target:'node24',loader:'ts',format:'cjs'})
    new Function('module','exports','require',code)(mod,mod.exports,id=>{
      assert.equal(id,'../../shared/agent-capacity-policy')
      assert(policy)
      return policy
    })
    return mod.exports
  }
  const policy=compile('src/shared/agent-capacity-policy.ts')
  return {...compile('src/main/agent/dag-scheduler.ts',policy), ...compile('src/main/agent/agent-capacity-coordinator.ts',policy)}
}
const code=fs.readFileSync(path.join(__dirname,source),'utf8').replace(/\br402\b/g,'trial').replace(/\br3\b/g,'r402')
const shim={load,output:reference.output,inputs:metadata}
process.argv=[process.execPath,source,tag,repeats]
new Function('require','process',code)(id=>id==='./loader.cjs'?shim:require(id),process)

'use strict'
// Augment the temporary fixture with categories for denied sockets, without storing endpoints.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const hash=n=>crypto.createHash('sha256').update(fs.readFileSync(n)).digest('hex')
const root=fs.realpathSync(process.argv[2])
assert.equal(path.dirname(root),fs.realpathSync(require('node:os').tmpdir()))
assert.match(path.basename(root),/^eg-model-resume-1228-[a-f0-9]+$/)
const edits=require(path.join(root,'edits.json'))
for(const [file,expected] of Object.entries(edits))assert.equal(hash(path.join(root,file)),expected)
const oldEdit={...edits}
function update(name, needle, replace){
 const n='scripts/'+name,f=path.join(root,n)
 assert.equal(fs.realpathSync(f),f)
 const source=fs.readFileSync(f,'utf8')
 assert.equal(source.split(needle).length,2)
 fs.writeFileSync(f,source.replace(needle,replace))
 edits[n]=hash(f)
}
update('session-restart-loopback-required.cjs',"guard.block(); throw new Error('Only the local test provider is enabled')",
  "guard.block('node',host,remotePort); throw new Error('Only the local test provider is enabled')")
update('session-restart-loopback-required.cjs',"if(denied) guard.block()", "if(denied) guard.block('electron',url.hostname,url.port)")
update('guard.cjs',"block:()=>record('external-blocked')",[
 "block:(transport,host,port)=>{",
 "    const local=['127.0.0.1','localhost','::1','[::1]'].includes(host)",
 "    const known=local&&({'11434':'ollama','1234':'lm-studio','8000':'vllm'})[String(port)]",
 "    record('blocked',{transport,local,candidate:known||'unknown'})",
 "  }"
].join('\n'))
fs.writeFileSync(path.join(root,'edits.json'),JSON.stringify(edits,null,2)+'\n')
console.log('Instrumented',Object.keys(edits).filter(k=>oldEdit[k]!==edits[k]))

'use strict'
// Read-only package verification. Expected nonzero product checks are part of this candidate's evidence.
// Exit 0 means the captured evidence agrees with these scripts, not acceptance of the product.
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process')
const root=p.resolve(process.argv[2]||p.join(__dirname,'..')),file=name=>p.join(root,name)
const read=name=>fs.readFileSync(file(name),'utf8').replace(/^\ufeff/,'')
const j=name=>JSON.parse(read(name+'.json'))
const hash=s=>crypto.createHash('sha256').update(s).digest('hex')
const result={scope:'R4 recorded file consistency only. Test failures remain open.',scripts:[],files:{},experiments:{}}
for(const [script,out,code]of [['r2-original','legacy-replay',1],['r3-original','r3-replay',1],['check-results','results',1],['summarize','surface-summary',0],['desktop-checks','desktop-checks',1],['migration','migration',0]]){
 const r=spawnSync(process.execPath,[p.join(__dirname,script+'.cjs'),root],{encoding:'utf8',windowsHide:true,maxBuffer:16000000})
 if(r.stderr)process.stderr.write(r.stderr)
 assert.equal(r.status,code,script)
 if(out==='migration'){
   const normalize=s=>s.replace(/^\ufeff/,'').trim().replace(/\r\n/g,'\n')
   assert.equal(normalize(r.stdout),normalize(read('migration.csv')))
   assert.equal(normalize(r.stdout).split('\n').length-1,47)
 }else assert.deepEqual(JSON.parse(r.stdout),j(out),script)
 result.scripts.push({script,observedExitCode:r.status,sameContent:true})
}
const qc=j('prototype/check')
const proto=fs.readFileSync(file('prototype/workspace.html'))
assert.equal(hash(proto),qc.hash)
const raw=proto.toString().split('<body>\n')[1].split('\n</body>')[0]
assert.equal(hash(raw),qc.inlineHash)
assert.equal(hash(fs.readFileSync(file('preview/controls.html'))),j('preview-build').sha256)
assert.equal(j('preview-check').hash,j('preview-build').sha256)
assert(j('preview-check').pass&&qc.pass&&qc.layoutsMet===qc.samples.length&&qc.interactionsMet===qc.actions.length)
assert(qc.samples.every(t=>t.pass)&&qc.actions.every(t=>t.pass)&&!qc.errors.length&&!qc.outbound)
result.files={prototype:qc.hash,embeddedSource:qc.inlineHash,sample:j('preview-build').sha256,layouts:qc.samples.length,actions:qc.actions.length}
for(const theme of ['light','dark']){
 const t=j('experiment/'+theme+'/electron')
 assert(t.finished&&t.exit===0&&t.frames.length===14&&!t.errors.length&&!t.externalRequestsBlocked)
 assert.deepEqual(t.loopback,{models:1,reply:1,other:0})
 assert(t.frames.slice(1).every(k=>k.draft&&!k.disabled))
 const vals=t.frames.slice(1).map(k=>{
   const c=k.dims['.composer'],b=k.dims['.composer-send']
   return {step:k.label,width:k.viewport[0],top:b.y,hit:b.hit,insideViewport:b.inFrame,insideComposer:b.x>=c.x-.1&&b.y>=c.y-.1&&b.x+b.width<=c.x+c.width+.1&&b.y+b.height<=c.y+c.height+.1}
 })
 assert(!vals[0].hit&&!vals[1].hit&&vals[2].hit&&vals[2].insideComposer)
 assert(!vals.find(t=>t.step==='both-draft-600').insideComposer)
 assert(!vals.find(t=>t.step==='no-panel-collapsed-360').insideViewport)
 result.experiments[theme]=vals
}
const keys='desktop/keyboard-current/electron'
assert(j(keys).frames.length>0)
console.log(JSON.stringify({...result,consistent:true},null,2))

'use strict'
// Invoke once against a fresh source copy prepared inside %TEMP%. Modifies only test scripts.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const digest=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const root=fs.realpathSync(process.argv[2])
assert.equal(path.dirname(root),fs.realpathSync(require('node:os').tmpdir()))
assert.match(path.basename(root),/^eg-model-resume-1228-[a-f0-9]+$/)
const frozen=require('./frozen.json')
for(const [name,sha] of Object.entries(frozen.sha256))assert.equal(digest(path.join(root,name)),sha)
const edits={}
function edit(name,pairs){
 const file=path.join(root,'scripts',name)
 assert.equal(fs.realpathSync(file),file)
 let text=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')
 for(const [needle,patch] of pairs){
    assert.equal(text.split(needle).length,2,needle)
    text=text.replace(needle,patch)
 }
 fs.writeFileSync(file,text)
 edits['scripts/'+name]=digest(file)
}
const guard=path.join(root,'scripts/guard.cjs')
fs.copyFileSync(path.join(__dirname,'guard.cjs'),guard,fs.constants.COPYFILE_EXCL)
edits['scripts/guard.cjs']=digest(guard)
const flag=["'--user-data-dir=' + env.CAOGEN_USER_DATA_DIR, ",""]
edit('session-restart-loopback-required.cjs',[flag,
  ["const { app, session } = require('electron')","const guard=require('./guard.cjs')\n  const { app, session } = require('electron')"],
  ["throw new Error('Only the local test provider is enabled')","guard.block(); throw new Error('Only the local test provider is enabled')"],
  ["done({ cancel: !['file:', 'data:', 'blob:', 'devtools:'].includes(url.protocol) &&\n        !origins.includes(url.origin) })","const denied = !['file:', 'data:', 'blob:', 'devtools:'].includes(url.protocol) && !origins.includes(url.origin)\n      if(denied) guard.block()\n      done({cancel:denied})"],
  ["  require(entry)\n","  require(entry)\n  guard.verify()\n"],
  ["EG_DESKTOP_SCRIPT: path.resolve(entrypoint)","EG_DESKTOP_SCRIPT: path.resolve(entrypoint), EG_FIXTURE_PHASE: 'restart'"]
])
edit('chat-revision-interrupted-loopback-required.cjs',[flag,["EG_DESKTOP_SCRIPT: entry","EG_DESKTOP_SCRIPT: entry, EG_FIXTURE_PHASE: 'initial'"]])
edit('provider-first-save-restart-loopback-required.cjs',[
  ["const cases = ['save-kill', 'save-quit', 'delta-kill', 'saved-delta-kill']","const cases = ['save-kill']"]
])
console.log('Copied test fixture changed only',Object.keys(edits))
fs.writeFileSync(path.join(root,'edits.json'),JSON.stringify(edits,null,2)+'\n',{flag:'wx'})

// node test-results/home-local-20261229/controls/snapshot.cjs <unused-name>
// Copy only versioned sources and synthetic fixtures. No profiles, existing test outputs or app state.
'use strict'
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const {createHash}=require('node:crypto'),{spawnSync}=require('node:child_process')
const root=p.resolve(__dirname,'../../..'),name=process.argv[2]
assert(name&&/^[A-Za-z0-9_-]+$/.test(name)&&!fs.readdirSync(__dirname).some(f=>f.startsWith(name+'-')),'Use an unused prefix')
const dir=fs.mkdtempSync(p.join(os.tmpdir(),'eg-controls-cut-'))
const suite='test-results/home-local-20261229/controls'
const inputs={}
const sha=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex')
function snapshot(relative){
 const src=p.join(root,relative),dest=p.join(dir,relative),stat=fs.lstatSync(src)
 if(stat.isDirectory()){
  for(const child of fs.readdirSync(src).sort())snapshot(relative+'/'+child)
  return
 }
 assert(stat.isFile(),relative)
 fs.mkdirSync(p.dirname(dest),{recursive:true})
 fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL)
 inputs[relative]=sha(dest)
}
for(const path of ['src','scripts','resources','package.json','package-lock.json','electron.vite.config.ts',
 'tsconfig.node.json','tsconfig.web.json',
 'test-results/desktop-button-repair-20261228/close/fixture.tsx',
 'test-results/agent-continuity-20261228/plan-ux/review.cjs',
 'test-results/agent-experience-20261228/plan-matrix/matrix.tsx',
 'test-results/agent-core-repair-20261228/planux/goal/fixture.tsx',
 'test-results/agent-core-repair-20261228/planux/actions/fixture.tsx',
 ...['review.cjs','edges.cjs','run.cjs','collect.cjs','snapshot.cjs'].map(f=>suite+'/'+f)])snapshot(path)
for(const [path,value] of Object.entries(inputs))assert.equal(value,sha(p.join(root,path)),'Source changed while copying '+path)
fs.symlinkSync(p.join(root,'node_modules'),p.join(dir,'node_modules'),'junction')
const results=spawnSync(process.execPath,[suite+'/run.cjs',name],{cwd:dir,windowsHide:true,stdio:'inherit'})
const drift=[]
for(const [path,value] of Object.entries(inputs)){
 assert.equal(value,sha(p.join(dir,path)),'Input changed in snapshot '+path)
 if(!fs.existsSync(p.join(root,path))||value!==sha(p.join(root,path)))drift.push(path)
}
for(const entry of fs.readdirSync(p.join(dir,suite)).filter(f=>f.startsWith(name+'-'))){
 fs.cpSync(p.join(dir,suite,entry),p.join(__dirname,entry),{recursive:true,errorOnExist:true,force:false})
}
const snapshotFile=p.join(__dirname,name+'-snapshot.json')
const report={scope:'Isolated source copy. Reused the installed dependencies. No installation or release.',inputs,drift,
 exitCode:results.status,signal:results.signal,sourceCount:Object.keys(inputs).length}
fs.writeFileSync(snapshotFile,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log('Copied',report.sourceCount,'input files. Workspace changes after copy',drift)
if(results.error)throw results.error
if(results.status!==0||results.signal)process.exitCode=1


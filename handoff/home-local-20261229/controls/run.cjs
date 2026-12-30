// node test-results/home-local-20261229/controls/run.cjs <unused-name>
// Only local synthetic test harnesses. No real IPC, browser profile, account or model.
'use strict'
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict')
const {spawn}=require('node:child_process'), {createHash}=require('node:crypto')
const root=path.resolve(__dirname,'../../..')
const prefix=process.argv[2]
assert(prefix && /^[A-Za-z0-9_-]+$/.test(prefix))
const join=name=>path.join(__dirname,prefix+'-'+name)
assert(!fs.readdirSync(__dirname).some(n=>n.startsWith(prefix+'-')),'Use a new prefix')
const relative=name=>path.relative(root,name).replaceAll('\\','/')
const control=file=>relative(path.join(__dirname,file))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const scripts={
  title:['scripts/desktop-task-title-required.cjs', relative(join('title'))],
  collapse:['scripts/desktop-collapse-controls-required.mjs',relative(join('collapse'))],
  tabs:['scripts/desktop-view-tabs-required.mjs',relative(join('tabs'))],
  settings:['scripts/desktop-settings-sections-required.mjs',relative(join('settings'))],
  inventory:['scripts/desktop-control-inventory-required.mjs',relative(join('inventory.json'))],
  buttons:['scripts/desktop-button-controls-required.mjs',relative(join('buttons.json'))],
  review:[control('review.cjs'),prefix+'-review'],
  edges:[control('edges.cjs'),prefix+'-edges'],
  compact:['--import','tsx','test-results/agent-continuity-20261228/plan-ux/review.cjs','.',
    '../../home-local-20261229/controls/'+prefix+'-compact']
}
const files=[...new Set([relative(__filename),control('collect.cjs'),'package.json','package-lock.json',
 'test-results/desktop-button-repair-20261228/close/fixture.tsx',
 ...Object.values(scripts).flat().filter(n=>/\.(mjs|cjs)$/.test(n)),
 'scripts/fixtures/desktop-renderer.mjs','scripts/fixtures/desktop-panel-toggle.jsx',
 'scripts/fixtures/desktop-settings-sections.jsx','scripts/fixtures/desktop-view-tabs.jsx',
 'scripts/fixtures/desktop-control-exceptions.json'])].sort()
const fingerprint=()=>Object.fromEntries(files.map(n=>[n,sha(fs.readFileSync(path.join(root,n)))]))
const report={start:new Date().toISOString(),testSources:fingerprint(),commands:[]}
async function run(name){
 const args=scripts[name], started=Date.now()
 const result=await new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,args,{cwd:root,windowsHide:true,shell:false})
  let output=''
  const read=data=>output+=data
  child.stdout.setEncoding('utf8').on('data',read)
  child.stderr.setEncoding('utf8').on('data',read)
  child.on('error',reject)
  child.on('close',(code,signal)=>resolve({code,signal,output}))
 })
 const cleaned=result.output.replaceAll(root,'<workspace>').replace(/C:[\\/]+Users[\\/]+[^\\/\s"]+/gi,'<profile>')
 fs.writeFileSync(join(name+'.txt'),cleaned,{flag:'wx'})
 const item={name,command:'node '+args.join(' '),code:result.code,signal:result.signal,ms:Date.now()-started,logSHA256:sha(cleaned)}
 report.commands.push(item)
 console.log(name,result.code,item.ms)
}
async function main(){
 // Independent browser profiles and fresh output folders for every command.
 await Promise.all([['edges','inventory'],['review','title'],['compact','collapse','tabs','settings','buttons']].map(async lane=>{
  for(const name of lane)await run(name)
 }))
 report.end=new Date().toISOString()
 fs.writeFileSync(join('commands.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
 assert.deepEqual(fingerprint(),report.testSources)
 assert.ok(report.commands.every(c=>c.code===0&&c.signal===null),'See the per-test logs')
 require('./collect.cjs').collect(prefix)
}
main().catch(error=>{console.error(error);process.exitCode=1})


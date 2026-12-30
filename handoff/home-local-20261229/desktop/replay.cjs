'use strict'
// node replay.cjs <frozen build root containing ready-run.json and out/>
// Launch only a temporary copy. Never modify or invoke the evidence input in place.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const hashFile = file => sha(fs.readFileSync(file))

function listFiles(dir) {
  return fs.readdirSync(dir, { recursive: true }).map(p => p.split(path.sep).join('/'))
    .filter(p => fs.statSync(path.join(dir, p)).isFile()).sort()
}
function fingerprint(base) {
  const files = ['package.json', 'scripts/session-restart-loopback-required.cjs',
    'src/main/task/automatic-task-plan.ts','src/main/personal-task/personal-task-service.ts',
    'src/renderer/src/components/experience/welcome-personal-task.ts',
    'src/renderer/src/components/experience/TaskPlanReview.tsx',
    'src/renderer/src/components/composer/ComposerAction.tsx', 'src/renderer/src/components/welcome-simple.css',
    'src/renderer/src/components/WelcomeView.tsx',
    'src/renderer/src/components/studio/ProjectGoals.tsx', 'src/renderer/src/components/studio/GoalTaskStarter.tsx',
    'src/renderer/src/components/experience/welcome-session-projection.ts',
    ...listFiles(path.join(base, 'resources')).map(p => 'resources/' + p),
    ...listFiles(path.join(base, 'out')).map(p => 'out/' + p)]
  return Object.fromEntries(files.map(name => [name, hashFile(path.join(base, name))]))
}

function run() {
  assert(process.argv.length>=3, 'Supply the frozen build root')
  const source = fs.realpathSync(process.argv[2])
  const cases = process.argv.slice(3)
  const selections = ['button','enter','double','project','disconnected','recovered']
  const restrictions=['view','folder','both'].flatMap(name=>['guard-'+name,'guard-'+name+'-online'])
  const requested = cases.length===1&&cases[0]==='guard'?restrictions:cases.length ? cases : selections
  assert((requested.length===1&&['baseline','layout'].includes(requested[0]))||
    (requested.every(c=>[...selections,...restrictions].includes(c)) && new Set(requested).size===requested.length))
  const build = JSON.parse(fs.readFileSync(path.join(source,'ready-run.json'),'utf8')).find(r=>r.id==='npm_build')
  assert(build && build.command==='npm run build' && build.code===0)
  const original=fingerprint(source)
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'eg-local-plan-ui-'))
  const evidence=fs.mkdtempSync(path.join(__dirname,'run-'))
  console.log('Output:',path.basename(evidence))
  for(const name of [...Object.keys(original),'ready-run.json']){
    fs.mkdirSync(path.dirname(path.join(base,name)),{recursive:true})
    fs.copyFileSync(path.join(source,name),path.join(base,name),fs.constants.COPYFILE_EXCL)
  }
  assert.deepEqual(fingerprint(base),original)
  fs.symlinkSync(fs.realpathSync(path.join(source,'node_modules')),path.join(base,'node_modules'),'junction')
  fs.copyFileSync(path.join(__dirname,'desktop.cjs'),path.join(base,'desktop.cjs'),fs.constants.COPYFILE_EXCL)
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(systemroot|windir|comspec|processor_architecture|number_of_processors|systemdrive|os|lang|pathext)$/i.test(key)))
  for(const key of ['TEMP','TMP','USERPROFILE','HOME','APPDATA','LOCALAPPDATA']){
    env[key]=path.join(base,'harness',key)
    fs.mkdirSync(env[key],{recursive:true})
  }
  env.PATH=path.join(env.SystemRoot||env.SYSTEMROOT||'C:\\Windows','System32')
  const outcomes=[]
  for(const mode of requested){
    const profile=fs.mkdtempSync(path.join(base,'profile-'))
    const child=spawnSync(process.execPath,[path.join(base,'desktop.cjs'),mode,path.basename(profile)],{
      env,cwd:base,stdio:['ignore','pipe','pipe'],windowsHide:true,encoding:'utf8',timeout:165000})
    const summary=path.join(profile,'summary.json')
    if(!fs.existsSync(summary)){
      outcomes.push({mode,passed:false,stage:'harness',exit:child.status,signal:child.signal})
      console.log(mode,'harness failure',child.status,child.signal)
      continue
    }
    const report=JSON.parse(fs.readFileSync(summary,'utf8'))
    for(const file of report.screenshots){
      assert(/^[a-z0-9-]+\.png$/i.test(file))
      fs.copyFileSync(path.join(profile,file),path.join(evidence,file),fs.constants.COPYFILE_EXCL)
    }
    outcomes.push({...report,exit:child.status})
    console.log(mode,child.status,report.stage,report.assertions,report.failure??'')
  }
  const hashes={'desktop.cjs':hashFile(path.join(base,'desktop.cjs')),'replay.cjs':hashFile(__filename)}
  const summary={passed:outcomes.every(s=>s.passed&&s.exit===0),profiles:requested.length,
    checks:outcomes.reduce((n,s)=>n+(s.assertions?.total||0),0),passedChecks:outcomes.reduce((n,s)=>n+(s.assertions?.passed||0),0),
    launches:outcomes.reduce((n,s)=>n+(s.exits?.length||0),0),outcomes}
  fs.writeFileSync(path.join(evidence,'summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'})
  for(const file of listFiles(evidence))hashes[file]=hashFile(path.join(evidence,file))
  const dependencies=Object.fromEntries(['electron','puppeteer-core','sql.js'].map(name=>[name,JSON.parse(fs.readFileSync(path.join(base,'node_modules',name,'package.json'))).version]))
  const after=JSON.stringify(fingerprint(base))===JSON.stringify(original)
  const sourceSame=JSON.stringify(fingerprint(source))===JSON.stringify(original)
  const manifest={
    build:{id:build.id,command:build.command,code:build.code,ms:build.ms},platform:process.platform,arch:process.arch,node:process.version,dependencies,
    invocation:'node test-results/home-local-20261229/desktop/replay.cjs <frozen-build> '+requested.join(' '),
    allInputsSha256:sha(JSON.stringify(original)),inputs:Object.keys(original).length,inputHashes:original,
    copyMatchedBeforeRun:true,copyMatchedAfterRun:after,sourceMatchedAfterRun:sourceSame,hashes,
    scriptsMatched:hashes['desktop.cjs']===hashFile(path.join(__dirname,'desktop.cjs'))
  }
  fs.writeFileSync(path.join(evidence,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'})
  console.log(summary.passed,summary.passedChecks+'/'+summary.checks,summary.launches,'launches')
  if(!summary.passed||!after||!sourceSame||!manifest.scriptsMatched)process.exitCode=1
}
run()

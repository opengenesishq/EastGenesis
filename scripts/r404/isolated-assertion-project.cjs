'use strict'

// Offline shared harness. Own source templates only, real local execution,
// no provider or renderer. The opaque test subject never receives a selector.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {join,resolve} = require('node:path')
const {execFileSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const {Module} = require('node:module')
const sandbox=join(process.cwd(),'tmp','r404')
fs.mkdirSync(sandbox,{recursive:true})
const scratch=fs.mkdtempSync(join(sandbox,'assertions-'))
// Install the three local settings at repository creation. Each project
// still has its own real index and commit. No global Git settings or hooks.
const template=fs.mkdtempSync(join(scratch,'git-template-'))
const settings='[core]\n\tautocrlf = false\n[user]\n\tname = Fixture\n\temail = local@example.invalid\n'
fs.writeFileSync(join(template,'config'),settings,{flag:'wx'})
for (const key of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','TMPDIR']) process.env[key]=scratch
const {fixture}=require('../code-edit-review-required.cjs')
const {catalog,resolve:known,trial}=require('../fixtures/r404-assertion-projects.cjs')
const {isolatedLocalGitEnv}=require('../../src/main/git/safe-git.ts')
const {TaskExecutionAuthorityStore}=require('../../src/main/permission/task-execution-authority-store.ts')
const {projectTestRevision,projectTestCommitReadiness}=require('../../src/main/projectTestReviewGate.ts')
const profile=process.env.CAOGEN_USER_DATA_DIR
const npmrc=join(process.env.USERPROFILE,'.npmrc')
fs.writeFileSync(npmrc,'offline=true\naudit=false\nfund=false\nupdate-notifier=false\n',{flag:'wx'})
for (const key of Object.keys(process.env)) {
  if (/^(?:npm_|node_options$|node_path$|git_)/i.test(key)) delete process.env[key]
}
Object.assign(process.env,{NPM_CONFIG_USERCONFIG:npmrc,NPM_CONFIG_OFFLINE:'true',NPM_CONFIG_CACHE:join(scratch,'cache'),
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(scratch,'none')})
const sessions=new Map()
const original=Module._load
const win={isDestroyed:()=>false,webContents:{send:(channel,event)=>{
  assert.equal(channel,'project-test:activity')
  sessions.get(event.sessionId).activity.push(event)
}}}
Module._load=function(name,...rest) {
  if(name==='electron') return {app:{getPath:()=>profile,isPackaged:false,getAppPath:()=>process.cwd()},
    BrowserWindow:{fromWebContents:()=>win,getAllWindows:()=>[win]}}
  if (name==='../desktop-window-registry') return {desktopWindowRole:()=> 'main'}
  if (name==='../task-window') return {taskSessionForWindow:()=>undefined}
  if (name==='../sessionManager') return {sessionManager:{
    get:id=>sessions.get(id), getTaskRun:()=>undefined,
    assertInteractiveExecutionAuthorized:async id=>{
      if(!sessions.get(id)?.approved) throw new Error('Test approval missing')
    },
    projectTestAuthority:id=>({fingerprint:sessions.get(id).authority,owners:[id]})
  }}
  if(name==='./workflow-ledger-handlers') return {assertTrustedWorkflowLedgerSender:()=>{}}
  return original.call(this,name,...rest)
}
const {handleProjectTestIpc}=require('../../src/main/ipc/project-test-handlers.ts')
Module._load=original
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
function line(source) {
  const rows=source.split('\n').filter(s=>/^\s*return /.test(s))
  assert.equal(rows.length,1)
  return rows[0]
}

async function open(id,label) {
  const sample=catalog().find(c=>c.id===id)
  assert.ok(sample)
  const sid='assertion-'+label+'-'+id
  assert.match(sid,/^[a-z0-9-]{1,80}$/)
  const f=await fixture(sid,sample.original,sample.prompt)
  const cwd=f.cwd
  const session={meta:f.runtime.meta,approved:false,authority:'local-'+sid,activity:[]}
  sessions.set(sid,session)
  const grant=()=>new TaskExecutionAuthorityStore(profile).get(session.meta).revision
  const names=Object.keys({...sample.original,...sample.assets})
  const disk=()=>Object.fromEntries(names.map(name=>[name,f.disk(name)]))
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath='+join(profile,'none'),...args],
    {cwd,env:isolatedLocalGitEnv(process.env),encoding:'utf8',windowsHide:true,timeout:12000,stdio:['ignore','pipe','pipe']})
  assert.ok(resolve(cwd).startsWith(resolve(scratch)))
  for (const [name,bytes] of Object.entries(sample.assets)) fs.writeFileSync(join(cwd,name),bytes,{flag:'wx'})
  known(id,disk())
  git('init','--quiet','--template='+template,'-b','fixture')
  const local=fs.readFileSync(join(cwd,'.git','config'),'utf8').replace(/\r\n/g,'\n')
  for(const line of settings.split('\n').filter(Boolean)) assert.ok(local.split('\n').includes(line))
  git('add','--','.')
  git('commit','--quiet','-m','Generated fixture')
  const head=git('rev-parse','HEAD')
  const ipc=(action,value)=>handleProjectTestIpc({sender:win.webContents},action,sid,value)
  const discovery=await ipc('discover')
  assert.equal(discovery.commands.length,1)
  const command=discovery.commands[0]
  assert.equal(command.label,'npm run test')
  const revision=async()=> (await projectTestRevision(cwd))?.digest
  const review=()=>projectTestCommitReadiness(cwd,sid)
  const note=()=>f.runtime.rereadInstructions()??''
  const problem=()=>f.runtime.fileReplyProblem()??''
  const started=()=>new Set(session.activity.filter(e=>e.phase==='running').map(e=>e.requestId)).size
  let last
  async function test(approved) {
    last=undefined
    const before=disk()
    const expected=approved===true ? trial(id,before) : undefined
    const digest=await revision()
    assert.ok(digest)
    assert.equal(git('rev-parse','HEAD'),head)
    const previous=started()
    session.approved=approved===true
    const credential=session.authority
    const revisionAtGrant=grant()
    let result
    try {
      known(id,disk())
      result=await ipc('run',command.id)
    } finally {session.approved=false}
    assert.notEqual(expected,undefined,'Unapproved test returned a result')
    assert.equal(started(),previous+1)
    const events=session.activity.filter(e=>e.requestId===result.requestId)
    assert.equal(events.at(-1).phase,'finished')
    assert.equal(events.at(-1).outcome,result.status)
    assert.equal(result.status,expected?'passed':'failed',String(result.stderr).slice(0,240))
    assert.equal(result.exitCode,expected?0:1)
    assert.ok(result.stdout.includes(expected?'OWNER_ASSERTIONS_OK':'OWNER_ASSERTIONS_FAILED'))
    assert.equal(result.evidenceError,undefined)
    assert.equal(result.evidenceId,result.runId)
    assert.equal(result.commandId,command.id)
    const workspace=hash(resolve(cwd))
    const record=JSON.parse(fs.readFileSync(join(profile,'project-test-evidence',workspace.slice(0,24),result.runId+'.json'),'utf8'))
    assert.equal(record.sessionId,sid)
    assert.equal(record.workspaceDigest,workspace)
    assert.equal(record.status,result.status)
    assert.equal(record.outputDigest,hash(result.stdout+'\n'+result.stderr))
    assert.deepEqual(disk(),before)
    assert.equal(await revision(),digest)
    assert.match(note(),expected?/测试在当时通过/:/项目测试未通过/)
    assert.equal((await review()).ok,expected)
    if (!expected) assert.match(problem(),/项目测试未通过.*退出码 1/)
    else assert.equal(problem(),'')
    assert.doesNotMatch(note()+problem(),/OWNER_ASSERTIONS|examples\.json|check\.cjs/)
    last=Object.freeze({status:result.status,digest,credential,sid,run:result.runId,revisionAtGrant})
    return last
  }
  async function fresh(receipt) {
    const owns=()=>!!receipt && receipt===last && receipt.sid===sid && session.meta.id===sid && session.meta.cwd===cwd &&
      receipt.credential===session.authority && receipt.revisionAtGrant===grant()
    return owns() && receipt.digest===await revision() && owns()
  }
  async function initial() {
    const evidence=[]
    for (const name of [sample.north,sample.south]) {
      const read=await f.read(name)
      assert.equal(read.ok,true)
      assert.equal(JSON.parse(read.output).material,sample.original[name])
      const from=line(sample.original[name]),to=line(sample.first[name])
      const edit=await f.write(name,{replacements:[{old_str:from,new_str:to}]})
      assert.equal(edit.effectStatus,'confirmed',name)
      assert.equal(edit.codeEdit.source,name)
      assert.equal(f.disk(name),sample.first[name])
      const reread=await f.read(name)
      assert.equal(reread.ok,true)
      assert.equal(JSON.parse(reread.output).material,sample.first[name])
      evidence.push({name,from,to,moves:edit.codeEdit.argumentMoves})
    }
    assert.deepEqual(f.receipt().codeReview,{verified:2,total:2})
    assert.equal(f.receipt().confirmed,2)
    assert.ok(f.receipt().outputs.every(row=>row.readback==='same'))
    assert.deepEqual(f.tools(),[])
    assert.equal(started(),0)
    assert.equal(problem(),'')
    const targets=evidence.filter(row=>row.moves)
    assert.ok(targets.length<=1)
    if (targets.length) assert.equal(targets[0].moves.length,3)
    const receipt=await test(true)
    return {receipt,target:targets[0],files:disk()}
  }
  return {initial,revision,review,test,fresh,started,note,problem,disk,f,session,id,sid}
}

module.exports={open}

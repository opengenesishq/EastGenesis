'use strict'

// node --import tsx scripts/verify-r404-test-continuity.cjs [--baseline]
// Actual IPC, npm, evidence, Git review gate and turn feedback. Frozen
// temporary projects only. No browser, provider or real application profile.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {join,resolve}=require('node:path')
const {createHash}=require('node:crypto')
const {open}=require('./r404/isolated-assertion-project.cjs')
const {catalog}=require('./fixtures/r404-assertion-projects.cjs')
const {projectTestCommitReadiness:check}=require('../src/main/projectTestReviewGate.ts')
const {captureProjectTest}=require('../src/main/agent/project-test-feedback.ts')
const {updateSettings}=require('../src/main/settings.ts')
const baseline=process.argv.includes('--baseline')
const stale=/后续核对|Later verification/
const changed=/当前版本尚未核实|current revision is unverified/
const privateText=/examples\.json|check\.cjs|OWNER_ASSERTIONS|[A-Z]:\\/i
const green=[]
const counts={projects:0,failedPreserved:0,historical:0,stale:0,coverage:0,restored:0}

function mutation(p,first,i) {
  const workspace=createHash('sha256').update(resolve(p.f.cwd)).digest('hex').slice(0,24)
  const evidence=join(process.env.CAOGEN_USER_DATA_DIR,'project-test-evidence',workspace,first.receipt.run+'.json')
  const path=[join(p.f.cwd,'examples.json'),join(p.f.cwd,first.target.name),join(p.f.cwd,'package.json'),evidence][i]
  const original=fs.readFileSync(path,'utf8')
  fs.writeFileSync(path,i===2?'{"private":true}\n':original+' \n')
  return ()=>fs.writeFileSync(path,original)
}

async function main() {
  for(const {id} of catalog()) {
    const p=await open(id,'continuity')
    const first=await p.initial()
    counts.projects++
    if(first.receipt.status==='failed') {
      assert.match(p.problem(),/未通过.*退出码 1/)
      assert.doesNotMatch(p.note(),stale)
      counts.failedPreserved++
      continue
    }
    assert.equal(p.problem(),'')
    assert.match(p.note(),/测试在当时通过/)
    if(p.note().includes('覆盖范围')) counts.coverage++
    green.push({p,first})
  }
  const peer=green[1].p
  for(const [i,{p,first}] of green.entries()) {
    const initial=p.note()
    const invalidations=()=>p.session.activity.filter(event=>event.phase==='stale')
    assert.equal(invalidations().length,0)
    const other=green[(i+1)%green.length].p
    const separate=other.note()
    assert.equal((await check(other.f.cwd,p.sid)).ok,false)
    assert.equal(p.note(),initial)
    assert.equal(invalidations().length,0)
    const restore=mutation(p,first,i)
    assert.equal((await p.review()).ok,false)
    assert.equal(other.note(),separate)
    assert.match(p.note(),/测试在当时通过/)
    counts.historical++
    assert.doesNotMatch(p.note(),privateText)
    if (changed.test(p.problem()) && stale.test(p.note())) counts.stale++
    updateSettings({language:'en'})
    assert.match(p.note(),/passed at the time of testing/)
    if(!baseline) {
      assert.match(p.problem(),changed)
      assert.match(p.note(),stale)
      assert.match(p.note(),/coverage/)
      const prior=p.session.activity.find(event=>event.phase==='finished')
      assert.deepEqual(invalidations(),[{sessionId:p.sid,commandId:prior.commandId,requestId:prior.requestId,phase:'stale'}])
      assert.equal((await p.review()).ok,false)
      assert.equal(invalidations().length,1)
    }
    updateSettings({language:'zh'})
    assert.equal(p.started(),1)
    restore()
    const newer=await p.test(true)
    assert.notEqual(newer.run,first.receipt.run)
    assert.equal(p.problem(),'')
    assert.doesNotMatch(p.note(),stale)
    assert.equal(invalidations().length,baseline?0:1)
    counts.restored++
  }
  // A newer test can finish before an older asynchronous revision check.
  const otherNotice=peer.note()
  const active=green[0].p
  fs.appendFileSync(join(active.f.cwd,'examples.json'),' ')
  const late=active.review()
  const next=captureProjectTest(active.session.meta)
  next.start(); next.revision('matched'); next.finish('failed',9)
  assert.equal((await late).ok,false)
  assert.match(active.problem(),/退出码 9/)
  assert.doesNotMatch(active.note(),stale)
  assert.equal(peer.note(),otherNotice)
  // Newly loaded gate and feedback modules have no transferable authority.
  for(const path of ['../src/main/projectTestReviewGate.ts','../src/main/agent/project-test-feedback.ts']) {
    delete require.cache[require.resolve(path)]
    const reload=require(path)
    if(reload.captureProjectTest) assert.equal(reload.captureProjectTest(peer.session.meta),undefined)
    else assert.equal((await reload.projectTestCommitReadiness(peer.f.cwd,peer.sid)).ok,false)
  }
  peer.f.runtime.beginFileTurn('只解释历史情况。')
  assert.equal((await peer.review()).ok,true)
  assert.doesNotMatch(peer.note(),/本机记录/)
  console.log(JSON.stringify(counts))
  assert.deepEqual(counts,{projects:14,failedPreserved:10,historical:4,stale:baseline?0:4,coverage:baseline?0:4,restored:4})
}
main().catch(error=>{console.error(error);process.exitCode=1})

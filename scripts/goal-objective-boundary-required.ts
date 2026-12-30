import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { openProjectWorkspaceStore } from '../src/main/project-workspace/store'
import { createProjectGoalTask } from '../src/main/project-workspace/goal-task-service'
import { reviseGoalObjective } from '../src/main/project-workspace/goal-objective-revision'
import { ProjectWorkspacePersistence } from '../src/main/project-workspace/persistence'
import { createProjectWorkspaceReadService } from '../src/main/project-workspace/canonical-read-service'
import type { SessionGoalRevisionInput } from '../src/shared/session-goal-revision'

// The failure hook runs after a projected revision, before the atomic write.
// Preserve the entire isolated profile for postmortem comparison.
async function main() {
  const root = mkdtempSync(join(tmpdir(),'eg-goal-titles-'))
  const storage = new ProjectWorkspacePersistence(root)
  const workspace = await openProjectWorkspaceStore(root)
  const projectId = 'goal-boundary-project'
  await workspace.createWorkspace({id:projectId,name:'Local QA'})
  const {goal,workItem} = await createProjectGoalTask({projectId,requestId:'start',objective:'在本机核对库存，请勿外发。'},root)
  let count = 0
  const original = await storage.read()
  const cases = [
    ['boundary space','a'.repeat(71)+' keep full objective', 'a'.repeat(71)],
    ['surrogate at 72','页'.repeat(71)+'🗂剩余说明','页'.repeat(71)],
    ['surrogate fits','文'.repeat(70)+'🧩 仍按旧限制','文'.repeat(70)+'🧩'],
    ['space before split pair','c'.repeat(70)+'  🚚 with details','c'.repeat(70)],
    ['internal line break','逐项核对\n\n再  汇总，\t仅内部使用。','逐项核对 再 汇总， 仅内部使用。'],
    ['whole title','z'.repeat(72)+'尾部要求禁止外发','z'.repeat(72)]
  ]
  for (const [label,text,title] of cases) {
    const start = await storage.read()
    const prior = start.goals.find(g=>g.id===goal.id)!
    const item = start.workItems.find(w=>w.id===workItem.id)!
    const sessionId = 's1', requestId = 'revision-'+count
    const input:SessionGoalRevisionInput = {
      projectId,sessionId,requestId,messageId:'session-input:'+sessionId+':'+requestId,
      workItemId:item.id,text,payloadDigest:createHash('sha256').update(text).digest('hex'),
      intent:{schemaVersion:1,kind:'revise_goal_objective',expectedGoalRevision:prior.revision,expectedWorkItemRevision:item.revision}
    }
    const disk = readFileSync(storage.filePath)
    const run = () => reviseGoalObjective(storage,goal.id,input)
    await assert.rejects(storage.withBeforeCommit(async change => {
      assert.equal(change.after.goals[0].title,title)
      assert.equal(change.after.goals[0].objective,text)
      throw Error('synthetic commit failure')
    },run),/synthetic commit failure/)
    assert.deepEqual(readFileSync(storage.filePath),disk)
    assert.deepEqual(await storage.read(),start)
    const updated = await run()
    assert.equal(updated.revision,prior.revision+1)
    assert.equal(updated.title,title)
    assert.equal(updated.objective,text)
    assert.equal(updated.contract.objective,text)
    assert.equal(updated.acceptanceResult,undefined)
    assert.deepEqual(updated.contract.budget,goal.contract.budget)
    const canonical = createProjectWorkspaceReadService(root,'canonical')
    const saved = (await canonical.getGoal(goal.id))!
    const currentItem = (await canonical.getWorkItem(workItem.id))!
    assert.equal(saved.title,title)
    assert.equal(currentItem.title,title)
    assert.equal(currentItem.description,text)
    assert.equal(saved.objective,text)
    assert.equal(saved.revision,updated.revision)
    assert.equal(currentItem.revision,item.revision+1)
    assert.equal(currentItem.status,'ready')
    assert.equal(currentItem.acceptance,undefined)
    const retried = await run()
    assert.equal(retried.revision,updated.revision)
    const last = await storage.read()
    assert.equal(last.events.length,start.events.length+2)
    assert.equal(last.events.at(-1)?.payload.objective,text)
    await assert.rejects(reviseGoalObjective(storage,goal.id,{...input,text:'another',payloadDigest:'9'.repeat(64)}),/相同提交/)
    count++
    console.log('PASS',label,'| rollback, disk projection, revision, duplicate and collision')
  }
  assert.equal((await storage.read()).events.length,original.events.length+cases.length*2)
  console.log('goal-objective-boundary-required: '+count+'/'+cases.length+'; local workspace only')
}
main().catch(error=>{console.error(error);process.exitCode=1})

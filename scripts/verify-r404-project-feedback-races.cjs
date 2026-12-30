'use strict'
// node --import tsx scripts/verify-r404-project-feedback-races.cjs
// Deliberately reorder main-process callbacks with no process or transport.
// The actual IPC, Git revisions and cancellation use the companion script.
const assert = require('node:assert/strict')
const {fixture} = require('./code-edit-review-required.cjs')
const {captureProjectTest,beginCodeTestReview} = require('../src/main/agent/project-test-feedback.ts')
const {taskRuntimeRegistry} = require('../src/main/task/task-runtime-registry.ts')
const {updateSettings} = require('../src/main/settings.ts')
const {SCOPED_FILE_INSTRUCTIONS} = require('../src/main/agent/scoped-file-tools.ts')
const cases = []
const pass = label=>cases.push(label)
const text='依次修复 a.js 和 b.js。每个文件只改一行 return 表达式。仅使用当前函数的形参。改后读回。'
const source='function pick(value,another) {\n  return value;\n}\n'
const edit={replacements:[{old_str:'  return value;',new_str:'  return value + another;'}]}
function launch(meta) {
  const request=captureProjectTest(meta)
  assert(request)
  request.start()
  return request
}
async function run() {
  const f=await fixture('project-turn-races',source,text)
  const meta=f.runtime.meta
  const note=()=>f.runtime.rereadInstructions() ?? ''
  const begin=()=>f.runtime.beginFileTurn(text)
  const blank=note()
  assert.doesNotMatch(blank,/本机记录/)
  const before=captureProjectTest(meta)
  begin()
  before.start()
  before.finish('failed',1)
  assert.equal(note(),blank)
  pass('queued before turn replacement')
  const old=launch(meta)
  begin()
  old.finish('passed',0)
  assert.equal(note(),blank)
  pass('completed after turn replacement')
  const stale=launch(meta)
  const active=launch(meta)
  active.revision('matched')
  active.finish('failed',7)
  const red=note()
  assert.match(red,/退出码 7/)
  stale.finish('passed',0)
  active.finish('passed',0)
  active.revision('changed')
  assert.equal(note(),red)
  pass('old success and duplicate finish cannot replace a failure')
  const queued=captureProjectTest(meta)
  const fixed=launch(meta)
  fixed.revision('matched')
  fixed.finish('passed',0)
  const green=note()
  assert.match(green,/测试在当时通过/)
  assert.doesNotMatch(green,/未通过|退出码 7/)
  queued.start()
  queued.finish('cancelled')
  assert.equal(note(),green)
  pass('late activation or cancellation cannot replace newer verified success')
  const other={...meta}
  assert.equal(captureProjectTest(other),undefined)
  const otherReview=beginCodeTestReview(other,true)
  launch(other).finish('failed',3)
  assert.match(otherReview.notice(true).text,/退出码 3/)
  assert.equal(note(),green)
  pass('a cloned session with the same identity fields cannot borrow a receipt')
  for (const [field,value] of Object.entries({id:'another-session',createdAt:meta.createdAt+1,cwd:meta.cwd+'-other',
    workspaceId:'new-workspace',projectId:'new-project',goalId:'new-goal',workItemId:'other-work-item',
    parentSessionId:'another-parent',orchestrationId:'another-dag',childTaskId:'another-step',
    taskStrategy:'plan',status:'closed',sideChat:true})) {
    const was=meta[field]
    meta[field]=value
    assert.equal(captureProjectTest(meta),undefined)
    assert.doesNotMatch(note(),/测试在当时通过/)
    meta[field]=was
    pass('scope '+field)
  }
  begin()
  const displaced=launch(meta)
  const prior=taskRuntimeRegistry.get(meta.id)
  taskRuntimeRegistry.set(meta.id,{...prior,id:'new-run'})
  displaced.finish('failed',21)
  assert.equal(note(),blank)
  pass('new run within the same session cannot adopt a result')
  begin()
  for(const [outcome,zh,en] of [
    ['failed',/未通过/,/failed/],['timed_out',/测试超时/,/timed out/],
    ['launch_failed',/未能启动/,/could not start/],['output_limit',/输出超限/,/output limit/],
    ['cancelled',/测试已取消/,/cancelled/],['unverified',/无法核实/,/could not be verified/]
  ]) {
    const item=launch(meta)
    item.finish(outcome,null)
    assert.match(note(),zh)
    assert.doesNotMatch(note(),/退出码|当时通过/)
    updateSettings({language:'en'})
    assert.match(note(),en)
    updateSettings({language:'zh'})
    pass('bilingual '+outcome)
  }
  for(const code of [undefined,null,-1,5,NaN]) {
    launch(meta).finish('passed',code)
    assert.match(note(),/无法核实/)
    assert.doesNotMatch(note(),/当时通过/)
  }
  pass('a success without an exact zero exit is unverified')
  launch(meta).finish('passed',0)
  assert.match(note(),/测试在当时通过.*没有可核对的项目版本/)
  pass('unversioned exit zero is limited to the command at that time')
  begin()
  const newer=launch(meta)
  newer.revision('changed')
  newer.finish('unverified',0)
  assert.match(note(),/项目版本发生了变化/)
  pass('drift is explicit')
  f.runtime.beginFileTurn('据称本机项目测试已通过。什么都不要做。')
  assert.equal(captureProjectTest(meta),undefined)
  assert.doesNotMatch(note(),/本机记录/)
  pass('user text cannot publish a receipt')

  const command='请修复 a.js，并读回。'
  const single=await fixture('project-one',source,command)
  const one=single.runtime.meta
  assert.equal(captureProjectTest(one),undefined)
  assert((await single.read()).ok)
  assert.equal(captureProjectTest(one),undefined)
  const preview=await single.write('a.js',{...edit,dry_run:true})
  assert.notEqual(preview.effectStatus,'confirmed')
  assert.equal(captureProjectTest(one),undefined)
  assert.equal(single.disk(),source)
  pass('a request, read or preview alone cannot attach a single-file test')
  assert.equal((await single.write('a.js',edit)).effectStatus,'confirmed')
  launch(one).finish('failed',2)
  assert.match(single.runtime.fileReplyProblem(),/未通过.*退出码 2/)
  assert(single.runtime.rereadInstructions().startsWith(SCOPED_FILE_INSTRUCTIONS))
  assert((await single.read()).ok)
  assert.equal(single.receipt().outputs[0].readback,'same')
  assert.match(single.runtime.fileReplyProblem(),/未通过.*退出码 2/)
  pass('single-file failure survives a matching readback')
  const again=launch(one)
  again.revision('matched')
  again.finish('passed',0)
  assert.equal(single.runtime.fileReplyProblem(),undefined)
  const inverse={replacements:[{old_str:edit.replacements[0].new_str,new_str:'  return value - another;'}]}
  assert.equal((await single.write('a.js',inverse)).effectStatus,'confirmed')
  assert((await single.read()).ok)
  assert.match(single.runtime.fileReplyProblem(),/新版本尚未核实/)
  pass('a subsequent single-file write makes an old success stale')
  const denied=await fixture('project-denied',source,command)
  assert((await denied.read()).ok)
  denied.revoke()
  assert.equal((await denied.write('a.js',edit)).ok,false)
  assert.equal(captureProjectTest(denied.runtime.meta),undefined)
  assert.equal(denied.disk(),source)
  pass('revocation prevents both write and attachment')
  const doc=await fixture('project-non-code',{'a.md':source},'请修改 a.md 并读回。')
  assert((await doc.read('a.md')).ok)
  assert.equal((await doc.write('a.md',edit)).effectStatus,'confirmed')
  assert.equal(captureProjectTest(doc.runtime.meta),undefined)
  pass('unrelated document work has no project test requirement')
  console.log(JSON.stringify({suite:'r404-project-feedback-races',passed:cases.length,cases}))
}
run().catch(e=>{console.error('after '+cases.length+' passed checks',e);process.exitCode=1})

'use strict'
// Real temporary Git repository, Electron IPC, file tools and project test runner.
// The model can request two scoped replacements. Only allowlisted fixture bytes
// ever reach the test runner, including when using the optional offline model.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { profileEnvironment, withDesktop, listen, click, element, desktop } = require('./session-restart-loopback-required.cjs')
const { respond } = require('./workbench-followup-loopback-required.cjs')
const { step } = require('./workbench-continuity-local-model.cjs')
const { withInference } = require('./local-inference-lab.cjs')
const sha = text => createHash('sha256').update(text).digest('hex')
const names = ['admission.js', 'shipping.js']
const cases = [
  { fn:'eligible', a:'age', b:'minimum', old:'>', fixed:'>=', tests:[[15,16,false],[16,16,true],[17,16,true],[0,0,true]] },
  { fn:'fits', a:'weight', b:'capacity', old:'<=', fixed:'<', tests:[[2,3,true],[3,3,false],[4,3,false],[0,0,false]] }
]
const line = (i,valid) => {
  const c = cases[i]
  return '  return '+c.a+' '+(valid ? c.fixed : c.old)+' '+c.b+';'
}
const code = (i,valid) => {
  const {fn,a,b} = cases[i]
  return ['// Public API. Preserve this signature.', 'function '+fn+'('+a+', '+b+') {',line(i,valid),'}',
    '', 'module.exports = '+fn+';', '', '// Integration notes', '// Retain these lines.', '// End.', ''].join('\n')
}
const instruction = '依次修复 admission.js 和 shipping.js。第一个文件中，年龄达到最低值就符合条件。第二个文件中，重量必须严格小于容量才符合条件。只改各自 return 行的比较符，保留函数、空格、注释和其他代码。每个文件先读取，修改后读回核对，再处理下一个文件。不执行命令。'
const staticFiles = {
  'package.json': JSON.stringify({ name:'owned-project', private:true, version:'1.0.0', scripts:{test:'node check.cjs'} })+'\n',
  'check.cjs': [
    'const cases = '+JSON.stringify(cases.map(c=>c.tests)),
    'const files = '+JSON.stringify(names),
    'for (const [index, file] of files.entries()) {',
    '  const test = require("./"+file)',
    '  const errors = cases[index].filter(([a,b,c])=>test(a,b)!==c)',
    '  console.log((errors.length ? "FAIL " : "PASS ")+file+" "+(cases[index].length-errors.length)+"/"+cases[index].length)',
    '  if (errors.length) process.exitCode = 1',
    '}', ''
  ].join('\n'),
  'scope.md':'Fixture only. Two boundary changes.\n'
}
function repoFixture(env, dir) {
  const git=(...args)=>execFileSync('git',['-c','core.autocrlf=false','-c','core.hooksPath='+join(env.TEMP,'empty'),...args],
    {cwd:dir,env:{...env,GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'},encoding:'utf8',windowsHide:true}).trim()
  git('init','--quiet','-b','main')
  git('config','core.autocrlf','false')
  for (const [key,value] of Object.entries(staticFiles)) fs.writeFileSync(join(dir,key),value,{flag:'wx'})
  for (const [i,file] of names.entries()) fs.writeFileSync(join(dir,file),code(i,false),{flag:'wx'})
  git('add','--',...names,...Object.keys(staticFiles))
  git('-c','user.name=Local Fixture','-c','user.email=fixture@invalid.test','commit','--quiet','-m','Boundary sample')
  return git
}
function verifyDisk(cwd,expected) {
  const hashes={}
  for(const [file,source] of [...Object.entries(staticFiles),...names.map((n,i)=>[n,code(i,expected[i])])]){
    const path=join(cwd,file)
    assert(fs.lstatSync(path).isFile())
    hashes[file]=sha(fs.readFileSync(path))
    assert.equal(hashes[file],sha(source),'Unexpected bytes in '+file)
  }
  const runtime=join(cwd,'.caogen')
  if(fs.existsSync(runtime)){
    assert(fs.lstatSync(runtime).isDirectory())
    for(const path of fs.readdirSync(runtime,{recursive:true})) {
      const name=path.replaceAll('\\','/')
      const full=join(runtime,path)
      if(name==='tmp'||name==='tmp/backup'){assert(fs.lstatSync(full).isDirectory());continue}
      assert(fs.lstatSync(full).isFile())
      if(name==='audit.log')continue
      const i=names.findIndex(n=>name.startsWith('tmp/backup/') && name.endsWith('_'+n))
      assert(i>=0,'Unrecognized generated file')
      assert.equal(sha(fs.readFileSync(full)),sha(code(i,false)))
    }
  }
  assert.deepEqual(fs.readdirSync(cwd).filter(f=>f!=='.caogen').sort(),['.git',...names,...Object.keys(staticFiles)].sort())
  return hashes
}
async function create(page,dir,port,model,protocol,token) {
  const task=await page.evaluate(async({dir,port,model,names,protocol,token})=>{
    const api=window.agentDesk
    if ((await api.listProviders()).length || (await api.listSessions()).length) throw Error('Expected empty test profile')
    const provider=await api.createProvider({name:'Offline project',baseUrl:'http://127.0.0.1:'+port+'/v1',
      ...(token ? {engine:'anthropic',token}:{authMode:'none',engine:'openai',openaiProtocol:protocol}),models:[model],
      advancedConfig:{schemaVersion:1,runtime:{maxOutputTokens:1400},modelProfiles:[{model,contextWindow:16384,capabilities:['text','tools']}]}})
    if (!provider.ready || Boolean(provider.hasToken)!==Boolean(token)) throw Error('Unexpected provider state')
    const permissionRules=names.map((pathPattern,i)=>({id:'local-'+i,enabled:true,effect:'allow',toolPattern:'search_replace',
      pathPattern,commandPattern:'',networkHostPattern:'',guiApplicationPattern:'',guiWindowPattern:'',
      mcpToolPattern:'',mcpArgumentPointer:'',mcpArgumentPattern:'',requirePostcondition:false,riskOperator:'exact',capabilityScope:['workspaceWrite']}))
    await api.updateSettings({language:'zh',defaultProviderId:provider.id,defaultModel:model,permissionRules,
      notificationsEnabled:false,failoverEnabled:false,limitedFileExecutionEnabled:true,guiAutomationEnabled:false,
      permissionDenylist:'bash\nweb_search\nweb_fetch\nbrowser_*\nmcp_*\ntask_dispatch_dag\ngenesis_orchestrate'})
    const workspace=await api.createProjectWorkspace({id:'code-check',name:'代码验收'})
    const objective='修正两个边界条件，全部通过本地项目测试。'
    const req={projectId:workspace.id,requestId:'owned-project',objective}
    const {goal,workItem}=await api.createProjectGoalTask(req)
    const duplicate=await api.createProjectGoalTask(req)
    if (duplicate.goal.id!==goal.id || duplicate.workItem.id!==workItem.id) throw Error('Duplicate goal')
    const m=await api.createSession({cwd:dir,model,providerId:provider.id,engine:'openai',routingScope:'fixed',
      taskStrategy:'plan',workspaceId:workspace.id,goalId:goal.id,workItemId:workItem.id,title:'代码验收',businessLineId:'studio'})
    return {cwd:m.cwd,id:m.id,goal:goal.id,work:workItem.id,workspace:workspace.id,objective}
  },{dir,port,model,names,protocol,token})
  await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(m=>m.id===id&&m.status==='idle'),
    {polling:120,timeout:20000},task.id)
  const current=await page.evaluate(async({id,objective})=>{
    const api=window.agentDesk
    const {currentVersion:{version,digest}}=await api.generateTaskPlan(id,{objective})
    await api.approveTaskPlan(id,{version,digest})
    await api.setTaskStrategy(id,'execute')
    const m=(await api.listSessions()).find(m=>m.id===id)
    return {cwd:m.cwd,isolated:m.isolated,sdk:m.sdkSessionId,digest}
  },task)
  return {...task,...current}
}
async function checks(page,task,row,key,expected) {
  row.stage=key
  row.disk[key]=verifyDisk(task.cwd,expected)
  const result=await page.evaluate(async id=>{
    const api=window.agentDesk
    const {commands}=await api.discoverProjectTests(id)
    if (commands.length!==1 || commands[0].label!=='npm run test') throw Error('Unknown test')
    return api.runProjectTest(id,commands[0].id)
  },task.id)
  row.tests[key]={status:result.status,exit:result.exitCode,output:result.stdout.split(/\r?\n/).filter(s=>/^(PASS|FAIL) /.test(s)),
    evidence:result.evidenceId,artifact:result.workflowArtifactId,proof:result.workflowEvidenceId,acceptance:result.workflowAcceptanceId,
    problem:result.evidenceError,stderr:result.stderr.slice(-300)}
  assert.equal(result.status,expected.every(Boolean)?'passed':'failed')
  assert.equal(result.exitCode,expected.every(Boolean)?0:1)
  assert(result.evidenceId && !result.stdoutTruncated && !result.stderrTruncated)
  assert(result.workflowEvidenceId && result.workflowAcceptanceId && result.workflowArtifactId && !result.evidenceError,result.evidenceError)
  for (const [i,file] of names.entries()) assert(result.stdout.includes((expected[i]?'PASS ':'FAIL ')+file+' '),file+' did not run')
  return result
}
async function audit(page,task,row,phase) {
  row.stage='ledger '+phase
  const data=await page.evaluate(async projectId=>{
    const api=window.agentDesk
    const ledger=await api.verifyWorkflowLedger()
    const evidence=await api.verifyWorkflowEvidence()
    const graph=await api.verifyWorkflowArtifactGraph()
    const {artifacts,acceptances,evidenceLinks,runs}=await api.listWorkflowLedger({projectId,limit:100})
    return {verified:[ledger.valid,evidence.valid,graph.valid],counts:[ledger.runs,graph.artifacts,evidence.count,graph.edges],
      entries:artifacts.items.map(a=>{
        const link=evidenceLinks.items.find(l=>l.artifactId===a.id&&l.acceptanceId)
        const acceptance=acceptances.items.find(entry=>entry.id===link?.acceptanceId)
        return {file:a.title,id:a.id,prior:a.supersedesId,version:a.version,status:acceptance?.status,
          revision:acceptance?.revision,receipt:acceptance?.id,proof:link?.evidenceId,
          run:a.runId,runStatus:runs.items.find(run=>run.id===a.runId)?.status}
      })}
  },task.workspace)
  ;(row.ledger??={})[phase]=data
  assert.deepEqual(data.verified,[true,true,true])
  const item=id=>data.entries.find(e=>e.id===id)
  const old=item(row.tests.after.artifact)
  assert.equal(old?.receipt,row.tests.after.acceptance)
  assert.equal(old?.proof,row.tests.after.proof)
  assert.equal(old?.status,phase==='passed'?'passed':'pending')
  assert.equal(item(row.tests.before.artifact)?.status,'failed')
  assert.equal(data.entries.find(e=>e.file===names[0])?.status,'passed')
  const current=data.entries.filter(e=>e.file===names[1]).sort((a,b)=>a.version-b.version)
  assert.equal(current.length,phase==='passed'?1:2)
  assert.equal(current[0].status,phase==='passed'?'passed':'pending')
  if (phase!=='passed') {
    assert.equal(current[1].prior,current[0].id)
    assert.equal(current[1].version,2)
    assert.equal(current[1].status,'passed')
    assert.equal(current[1].run,'operation:'+row.undo.operationId)
  }
  if (row.tests.partial) {
    assert.equal(item(row.tests.partial.artifact)?.status,'failed')
    assert.equal(item(row.tests.partial.artifact)?.prior,row.ui?.report??old.id)
  }
  if (row.ui?.report) assert.equal(item(row.ui.report)?.status,'pending')
  if (phase==='restarted') assert.deepEqual(data.entries,row.ledger.partial.entries)
}
async function getDiff(page,id) {
  const diff=await page.evaluate(id=>window.agentDesk.getWorkspaceDiff(id),id)
  assert(diff.ok&&!diff.truncated)
  return diff.files.map(f=>({file:f.newPath==='/dev/null'?f.oldPath:f.newPath,patch:f.hunks[0].patch,count:f.hunks.length,version:f.reviewDigest}))
}
async function mutate(page,id,item,stage=false) {
  return page.evaluate(async ({id,item,stage})=>{
    try {
      return await window.agentDesk[stage?'applyWorkspaceHunk':'discardWorkspaceHunk'](id,item.file,item.patch,item.version)
    } catch (e) {return {ok:false,error:e.message}}
  },{id,item,stage})
}
async function openReviewWindow(browser,page,task) {
  await page.evaluate(id=>window.agentDesk.openTaskWindow(id),task.id)
  const target=await browser.waitForTarget(t=>t.type()==='page'&&t!==page.target()&&t.url().startsWith('file:'),{timeout:12000})
  return target.page()
}
async function captureReview(view,selector,folder,file) {
  // Expansion can move the last message while the chat follows the bottom.
  // Wait for a stable layout and verify hit targets on each row, not just
  // the outer rectangle. Fail on overlays or off-screen controls.
  const clip=await view.$eval(selector,async el=>{
    el.scrollIntoView({block:'center',behavior:'instant'})
    let last,stable=0
    for(let tick=0;tick<60&&stable<5;tick++){
      await new Promise(resolve=>requestAnimationFrame(resolve))
      const position=JSON.stringify(el.getBoundingClientRect())
      stable=position===last?stable+1:0
      last=position
    }
    if(stable<5)throw Error('Review still moving')
    const {x,y,width,height}=el.getBoundingClientRect()
    const screen=el.closest('.workspace-diff-scroll,.chat-scroll')?.getBoundingClientRect()
    if(x<0||y<0||x+width>innerWidth+1||y+height>innerHeight+1||screen&&
        (y<screen.top-1||y+height>screen.bottom+1))throw Error('Review clipped '+JSON.stringify({x,y,width,height,screen}))
    for(const node of el.querySelectorAll('summary,button:not(:disabled),[data-readback],bdi')){
      const rect=node.getBoundingClientRect()
      if(!node.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)))throw Error('Obscured review '+node.tagName)
    }
    return {x,y,width,height}
  })
  await view.screenshot({path:join(folder,file+'.png'),clip,captureBeyondViewport:false})
  const position=await view.$eval(selector,el=>{const {x,y,width,height}=el.getBoundingClientRect();return {x,y,width,height}})
  assert.deepEqual(position,clip,'Layout moved during capture')
}
async function reviewInWindow(browser,page,task,row,folder) {
  row.stage='open receipt'
  row.ui={}
  const view=await openReviewWindow(browser,page,task)
  const wait={polling:100,timeout:20000}
  const receipt='[data-file-receipt="record"]'
  const head='[data-review-hunk="shipping.js"]'
  const choose=head+' [data-hunk-revert]'
  const cancel=head+' [data-hunk-cancel]'
  const confirm=head+' [data-hunk-confirm]'
  const focus=selector=>view.waitForFunction(s=>document.activeElement===document.querySelector(s)&&Boolean(document.activeElement),wait,selector)
  const capture=(selector,file)=>captureReview(view,selector,folder,file)
  try {
    await element(view,receipt+' summary')
    await click(view,receipt+' summary')
    await element(view,'[data-review-current-diff]')
    row.ui.readbacks=await view.$$eval(receipt+' [data-readback="same"]',nodes=>nodes.length)
    assert.equal(row.ui.readbacks,2)
    await capture(receipt,'receipt')
    await click(view,'[data-review-current-diff]')
    row.stage='test in review'
    await element(view,choose)
    await element(view,'.git-review-toggle')
    if(!await view.$eval('.git-review-toggle',n=>n.getAttribute('aria-expanded')==='true'))await click(view,'.git-review-toggle')
    const run='.project-review-actions button:first-child'
    await element(view,run)
    await view.waitForFunction(s=>!document.querySelector(s)?.disabled,wait,run)
    verifyDisk(task.cwd,[true,true])
    await click(view,run)
    await element(view,'[data-project-review-state="passed"]')
    await capture('[data-project-review-state="passed"]','tests-passed')
    row.ui.report=await view.evaluate(async projectId=>{
      const result=await window.agentDesk.listWorkflowLedger({projectId,limit:100})
      return result.artifacts.items.findLast(a=>a.kind==='test_report')?.id
    },task.workspace)
    assert(row.ui.report && row.ui.report!==row.tests.after.artifact)
    await click(view,'.git-review-toggle')
    row.stage='cancel and escape'
    for(const action of ['escape','cancel','confirm']){
      await click(view,choose)
      await element(view,confirm)
      await focus(cancel)
      const text=await view.$eval('[data-hunk-confirmation]',e=>e.innerText)
      assert(text.includes('shipping.js')&&text.includes('其他改动保留')&&!text.includes('admission.js'))
      assert.equal(await view.$$eval('[data-hunk-confirmation]',nodes=>nodes.length),1)
      if(action==='confirm'){
        row.stage='revert in review'
        await view.$eval(confirm,node=>node.scrollIntoView({block:'center',behavior:'instant'}))
        await capture(head,'revert')
        await click(view,confirm)
        break
      }
      if(action==='escape')await view.keyboard.press('Escape')
      else await click(view,cancel)
      await view.waitForFunction(()=>!document.querySelector('[data-hunk-confirmation]'),wait)
      await focus(choose)
      verifyDisk(task.cwd,[true,true])
      row.ui[action]=true
    }
    await element(view,'.workspace-diff-notice[role=status]')
    row.ui.notice=await view.$eval('.workspace-diff-notice[role=status]',n=>n.innerText)
    assert(row.ui.notice.includes('已撤回')&&row.ui.notice.includes('重新测试'))
    assert.deepEqual(await view.$$eval('[data-review-hunk]',nodes=>nodes.map(n=>n.dataset.reviewHunk)),['admission.js'])
    await click(view,'.git-review-toggle')
    await element(view,'[data-project-review-state="stale"]')
    await capture('[data-project-review-state="stale"]','tests-stale')
    row.ui.stale=true
    const op=await view.evaluate(async projectId=>{
      const result=await window.agentDesk.listWorkflowLedger({projectId,limit:100})
      const output=result.artifacts.items.find(a=>a.title==='shipping.js'&&a.version===2)
      return result.runs.items.find(r=>r.id===output?.runId&&r.status==='completed')?.id
    },task.workspace)
    assert(op?.startsWith('operation:'))
    return {operationId:op.slice('operation:'.length),source:'renderer and verified ledger'}
  } catch(e) {
    row.ui.diagnostic=await view.evaluate(()=>({
      viewport:[innerWidth,innerHeight], actual:document.activeElement?.tagName,
      panel:document.querySelector('.workspace-diff')?.className,
      state:document.querySelector('[data-project-review-state]')?.dataset.projectReviewState,
      receipt:document.querySelector('[data-file-receipt]')?.outerHTML.slice(0,200),
      notice:document.querySelector('.workspace-diff-notice')?.innerText.slice(0,280)
    })).catch(()=>({}))
    throw e
  }
}
async function runScenario(row,port,model,protocol,token,folder) {
  const env=profileEnvironment(fs.mkdtempSync(join(tmpdir(),'eg-code-')),port)
  env.EG_SILENT_TEST='1'
  env.EG_DESK_RENDER='1'
  const dir=join(env.USERPROFILE,'Documents')
  const git=repoFixture(env,dir)
  let task,patch
  const errors=[]
  await withDesktop(env,row,async(browser,page)=>{
    row.stage='worktree'
    task=await create(page,dir,port,model,protocol,token)
    assert(task.isolated && task.cwd!==dir && task.sdk,'No isolated session')
    assert.equal(git('worktree','list','--porcelain').split('worktree ').length,3)
    const summary=await page.evaluate(id=>window.agentDesk.getWorktreeSummary(id),task.id)
    assert(summary.ok,summary.error)
    row.stage='attachments'
    row.attachments=await page.evaluate(async({id,outside,inside})=>{
      const api=window.agentDesk
      const original=await api.copyDocumentAttachment(id,outside)
      const current=await api.copyDocumentAttachment(id,inside)
      return {outside:original.ok,inside:current.ok,reason:original.error}
    },{id:task.id,outside:join(dir,'scope.md'),inside:join(task.cwd,'scope.md')})
    assert.equal(row.attachments.outside,false)
    assert.equal(row.attachments.inside,true)
    assert.equal(row.posts.length,0)
    await checks(page,task,row,'before',[false,false])
    row.stage='repair'
    row.turn=await step(page,task.id,instruction,0)
    assert.equal(row.turn.pending,0)
    assert.equal(row.turn.status,'idle',row.turn.error)
    assert.equal(row.turn.failures,0)
    assert.equal(row.turn.receipt?.confirmed,2)
    assert.equal(row.turn.receipt?.pending,0)
    const passed=await checks(page,task,row,'after',[true,true])
    assert(passed.workflowEvidenceId && passed.workflowAcceptanceId && passed.workflowArtifactId && !passed.evidenceError,passed.evidenceError)
    await audit(page,task,row,'passed')
    for (const [i,file] of names.entries()) {
      const output=row.turn.receipt.outputs.find(f=>f.name===file)
      assert.equal(output?.readback,'same',file)
      assert.equal(output?.fingerprint,row.disk.after[file].slice(0,12))
      assert.equal(row.turn.tools.filter(t=>t.name==='search_replace'&&t.path===file).length,1)
    }
    row.stage='diff'
    const diff=await getDiff(page,task.id)
    assert.deepEqual(diff.map(f=>f.file),names)
    assert(diff.every(f=>f.count===1 && f.patch))
    patch=diff[1]
    row.stage='changed since preview'
    fs.appendFileSync(join(task.cwd,names[1]),'// Outside edit beyond the visible hunk\n')
    const outside=sha(fs.readFileSync(join(task.cwd,names[1])))
    row.stale=await mutate(page,task.id,patch)
    assert.equal(row.stale.ok,false,'Discard accepted old preview')
    assert.equal(sha(fs.readFileSync(join(task.cwd,names[1]))),outside)
    fs.writeFileSync(join(task.cwd,names[1]),code(1,true))
    row.stage='partial undo'
    patch=(await getDiff(page,task.id))[1]
    if(row.key==='ui') row.undo=await reviewInWindow(browser,page,task,row,folder)
    else {
      row.undo=await mutate(page,task.id,patch)
      assert(row.undo.ok && row.undo.effectStatus==='confirmed' && row.undo.operationId,row.undo.error)
    }
    row.again=await mutate(page,task.id,patch)
    assert(!row.again.ok)
    assert.deepEqual((await getDiff(page,task.id)).map(f=>f.file),names.slice(0,1))
    await audit(page,task,row,'undone')
    await checks(page,task,row,'partial',[true,false])
    await audit(page,task,row,'partial')
    assert.equal(git('status','--porcelain'),'')
    verifyDisk(dir,[false,false])
    row.beforeRestart=row.posts.length
  },row.key==='ui'?__filename:undefined)
  row.stage='restart'
  await withDesktop(env,row,async(browser,page)=>{
    const card='[data-session-id="'+task.id+'"] .session-card-open'
    await element(page,card)
    await click(page,card)
    await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id&&s.status==='idle'),
      {polling:120,timeout:18000},task.id)
    const restored=await page.evaluate(async ({id,cwd,sdk,goal,work,digest,objective,instruction,planId})=>{
      const api=window.agentDesk
      const meta=(await api.listSessions()).find(s=>s.id===id)
      const ledger=(await api.getTranscript(id)).map(e=>e.event)
      const plan=await api.getTaskPlan(id)
      const output=ledger.findLast(e=>e.kind==='turn-result')?.fileReceipt
      const users=ledger.filter(e=>e.kind==='user-message')
      return {same:meta.cwd===cwd&&meta.sdkSessionId===sdk&&meta.goalId===goal&&meta.workItemId===work&&plan.approvedDigest===digest,
        confirmed:output?.confirmed,readbacks:output?.outputs.map(f=>f.readback),
        objective:users[0]?.text===objective && users[0]?.messageId===planId && !users[0]?.payloadDigest,
        instruction:users[1]?.text===instruction && Boolean(users[1]?.payloadDigest),users:users.length}
    },{...task,instruction,planId:'plan-objective-'+sha('caogen.plan-objective.v1\0'+task.id+'\0'+task.objective).slice(0,32)})
    row.restored=restored
    assert.deepEqual(restored,{same:true,confirmed:2,readbacks:['same','same'],objective:true,instruction:true,users:2})
    await audit(page,task,row,'restarted')
    assert.deepEqual((await getDiff(page,task.id)).map(f=>f.file),names.slice(0,1))
    assert(!(await mutate(page,task.id,patch)).ok)
    row.disk.restored=verifyDisk(task.cwd,[true,false])
    assert.deepEqual(row.disk.restored,row.disk.partial)
    if(row.key==='ui'){
      row.stage='review after restart'
      const view=await openReviewWindow(browser,page,task)
      const receipt='[data-file-receipt="record"]'
      await element(view,receipt+' summary')
      await click(view,receipt+' summary')
      await element(view,'[data-review-current-diff]')
      const history=await view.$eval(receipt,e=>({files:[...e.querySelectorAll('bdi')].map(n=>n.innerText),
        readbacks:e.querySelectorAll('[data-readback="same"]').length, historical:e.innerText.includes('仅记录本轮工具操作')}))
      assert.deepEqual(history,{files:names,readbacks:2,historical:true})
      await captureReview(view,receipt,folder,'history-after-restart')
      await click(view,'[data-review-current-diff]')
      await element(view,'[data-review-hunk="admission.js"]')
      const current=await view.$$eval('[data-review-hunk]',nodes=>nodes.map(n=>n.dataset.reviewHunk))
      assert.deepEqual(current,[names[0]])
      assert.equal(await view.$('[data-project-review-state="passed"]'),null)
      await captureReview(view,'.workspace-diff-file',folder,'current-after-restart')
      row.ui.restarted={history,current}
    }
    assert.equal(git('worktree','list','--porcelain').split('worktree ').length,3)
    assert.equal(git('status','--porcelain'),'')
    await pause(450)
    assert.equal(row.posts.length,row.beforeRestart)
  },row.key==='ui'?__filename:undefined)
  assert.deepEqual(row.exits,[0,0])
  assert.deepEqual(errors,[])
  assert(!row.unexpected)
  row.stage='passed'
}
async function loopback(row,protocol,folder) {
  const model='code-loopback'
  const token=protocol==='anthropic'?randomUUID():undefined
  const route={chat:'/v1/chat/completions',responses:'/v1/responses',anthropic:'/v1/messages'}[protocol]
  const actions=names.flatMap((path,i)=>[
    {name:'read_file',input:{path}},
    {name:'search_replace',input:{file_path:path,replacements:[{old_str:line(i,false),new_str:line(i,true)}]}},
    {name:'read_file',input:{path}}
  ]).concat({text:'两个文件均已修改并读回，尚未运行测试。'})
  const server=createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models') return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model}]}))
    const auth=req.headers.authorization??req.headers['x-api-key']
    const n=row.posts.length
    const chunks=[]
    for await(const chunk of req) chunks.push(chunk)
    const raw=Buffer.concat(chunks).toString('utf8')
    if(req.url!==route||req.method!=='POST'||(token?auth!==token&&auth!=='Bearer '+token:!!auth)||
        !actions[n]||raw.includes(staticFiles['scope.md'].trim())||raw.includes('Outside edit')) {
      row.unexpected++
      return res.writeHead(400).end()
    }
    const body=JSON.parse(raw)
    const tools=body.tools?.map(t=>t.function?.name??t.name)??[]
    row.posts.push({tools,action:actions[n].name??'answer'})
    respond(res,protocol,model,n,actions[n])
  })
  const port=await listen(server)
  try {await runScenario(row,port,model,protocol,token,folder)}
  finally {server.closeAllConnections();server.close()}
}
async function main() {
  const folder=resolve(process.argv[2]||join('test-results','workbench-project',String(Date.now())))
  assert(!fs.existsSync(folder),'Use a fresh output directory')
  fs.mkdirSync(folder,{recursive:true})
  const modes=process.argv.length>3?process.argv.slice(3):['chat','responses','anthropic']
  const rows=[]
  for (const key of modes) {
    const row={key,stage:'setup',posts:[],exits:[],unexpected:0,disk:{},tests:{}}
    rows.push(row)
    try {
      if(key==='live')await withInference(folder,async(model,proxy)=>proxy(row,
        port=>runScenario(row,port,model,'chat',undefined,folder)))
      else await loopback(row,key==='ui'?'chat':key,folder)
    } catch(e) {
      row.error=String(e.stack??e).split('\n').slice(0,4).join('\n')
      process.exitCode=1
    } finally {
      const result=JSON.stringify(rows,null,2).replaceAll(JSON.stringify(tmpdir()).slice(1,-1),'<temp>')
        .replaceAll(JSON.stringify(process.cwd()).slice(1,-1),'<lab>').replaceAll(tmpdir(),'<temp>').replaceAll(process.cwd(),'<lab>')
      fs.writeFileSync(join(folder,'results.json'),result+'\n')
      console.log(key,row.stage,row.error??'')
    }
  }
}
module.exports={repoFixture,verifyDisk,checks,create,code,instruction,names}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop({showAssistIndicators:true})
else if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1})

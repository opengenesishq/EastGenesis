'use strict'
// node scripts/project-test-authority-required.cjs <new-directory>
// A throwaway project, a real project test and the production Electron IPC.
// Only this script's own local fixture code runs. The provider must stay idle.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const { join, resolve }=require('node:path')
const { tmpdir }=require('node:os')
const { createServer }=require('node:http')
const { setTimeout:pause }=require('node:timers/promises')
const { profileEnvironment,withDesktop,listen,element,click,desktop }=require('./session-restart-loopback-required.cjs')
const { repoFixture,create }=require('./workbench-project-required.cjs')
const dir=resolve(process.argv[2] || join('test-results','project-test-authority',String(Date.now())))
if(!process.versions.electron){
assert(!fs.existsSync(dir),'Choose a fresh evidence directory')
fs.mkdirSync(dir,{recursive:true})
}
const row={checks:[],exits:[],providerCalls:0}
const root=process.versions.electron?'':fs.mkdtempSync(join(tmpdir(),'eg-test-life-'))
const print=()=>fs.writeFileSync(join(dir,'results.json'),JSON.stringify(row,null,2)+'\n')
function check(label,ok,observation){
  row.checks.push({label,ok,observation})
  console.log(ok?'PASS':'FAIL',label)
  if(!ok)process.exitCode=1
  print()
}
async function main(){
  const server=createServer((req,res)=>{row.providerCalls++;res.writeHead(400).end()})
  const port=await listen(server)
  const env=profileEnvironment(root,port)
  env.EG_SILENT_TEST='1'
  env.EG_DESK_RENDER='1'
  const repo=join(env.USERPROFILE,'Documents')
  const git=repoFixture(env,repo)
  let number=0,task
  try {
    await withDesktop(env,row,async(browser,page)=>{
      task=await create(page,repo,port,'code-loopback','chat')
      assert(task.isolated&&task.cwd!==repo)
      const id=task.id
      const call=(method,...args)=>page.evaluate(async({id,method,args})=>window.agentDesk[method](id,...args),{id,method,args})
      const fresh=async()=>{const data=await call('discoverProjectTests');assert(data.ok&&data.commands.length===1);return data.commands[0].id}
      const run=cmd=>call('runProjectTest',cmd).catch(e=>({status:'rejected',error:e.message}))
      const approval={version:1,digest:task.digest}
      const manifest=join(task.cwd,'package.json')
      const original=fs.readFileSync(manifest,'utf8')
      const mark=join(env.TEMP,'marks')
      fs.mkdirSync(mark)
      function fixture(ms=50) {
        const label=String(++number)
        const start=join(mark,label+'.start'),end=join(mark,label+'.end')
        const code=[
          'const fs=require("node:fs")',
          'fs.writeFileSync('+JSON.stringify(start)+',"started")',
          'setTimeout(()=>fs.writeFileSync('+JSON.stringify(end)+',"finished"),'+ms+')',
          ''
        ].join('\n')
        fs.writeFileSync(join(task.cwd,'check.cjs'),code)
        return {started:()=>fs.existsSync(start),finished:()=>fs.existsSync(end)}
      }
      async function running(ms=2800){
        const sample=fixture(ms)
        const cmd=await fresh(),result=run(cmd)
        for(let i=0;i<300&&!sample.started();i++)await pause(50)
        assert(sample.started(),'Command failed to start')
        return {cmd,result,...sample}
      }
      const wasCancelled=async(sample,label)=>{
        const result=await sample.result
        check(label,result.status==='cancelled'&&!sample.finished()&&Boolean(result.evidenceId)&&Boolean(result.workflowEvidenceId)
          &&Boolean(result.workflowArtifactId)&&!result.evidenceError,
          {status:result.status,finished:sample.finished(),linked:Boolean(result.workflowEvidenceId)})
      }
      const before=fixture()
      const cmd=await fresh()
      await call('setTaskStrategy','plan')
      const planned=await run(cmd)
      check('planning cannot launch a command',planned.status==='rejected'&&!before.started())
      await call('setTaskStrategy','execute')
      await call('revokeTaskPlanApproval',approval)
      const revoked=await run(cmd)
      check('revoked approval cannot launch a command',revoked.status==='rejected'&&!before.started())
      await call('approveTaskPlan',approval)
      const modified=JSON.parse(original)
      modified.scripts.pretest='node check.cjs'
      fs.writeFileSync(manifest,JSON.stringify(modified)+'\n')
      const reshaped=await run(cmd)
      check('a newly inserted pretest invalidates the previously shown command',reshaped.status==='rejected'&&!before.started())
      fs.writeFileSync(manifest,original)
      // The second window is a spectator, never a second test runner.
      await call('openTaskWindow')
      const target=await browser.waitForTarget(t=>t.type()==='page'&&t!==page.target()&&t.url().startsWith('file:'),{timeout:16000})
      const other=await target.page()
      await element(other,'.composer-input')
      const isolated=await other.evaluate(async()=>{
        window.progress=[]
        window.agentDesk.onProjectTestActivity(item=>window.progress.push(item))
        try { await window.agentDesk.getProjectTestActivity('unrelated-session'); return false }
        catch(e){ return e.message.includes('原任务窗口') }
      })
      check('a task window cannot read other sessions',isolated)
      try {
        row.stage='open workbench'
        await element(other,'[data-workbench-side-toggle]')
        if(!await other.$eval('[data-workbench-side-toggle]',n=>n.getAttribute('aria-expanded')==='true')){
          await click(other,'[data-workbench-side-toggle]')
        }
        await element(other,'#workbench-tab-diff')
        row.stage='open diff'
        await click(other,'#workbench-tab-diff')
        await element(other,'#workbench-tab-diff[aria-selected="true"]')
        await element(other,'.git-review-toggle')
      } catch(e) {
        row.diagnostic=await other.evaluate(()=>({input:document.querySelector('.composer-input')?.value,
          selected:document.activeElement?.className, menu:[...document.querySelectorAll('.slash-title')].map(t=>t.innerText),
          side:document.querySelector('[data-workbench-side-page]')?.dataset.workbenchSidePage,
          buttons:[...document.querySelectorAll('button')].slice(0,60).map(b=>b.title||b.ariaLabel||b.innerText?.slice(0,25))}))
        throw e
      }
      row.stage='watching'
      if(!await other.$eval('.git-review-toggle',n=>n.getAttribute('aria-expanded')==='true'))await click(other,'.git-review-toggle')
      await element(other,'.project-review-actions')
      const normal=await running()
      const first=await call('getProjectTestActivity')
      const dup=await run(normal.cmd)
      check('same-session duplicate blocked during execution',dup.status==='rejected'&&/already running/.test(dup.error))
      check('explicit cancellation acknowledged',await call('cancelProjectTest'))
      await wasCancelled(normal,'explicit cancellation reaches the actual test child')
      check('nothing pending after cancellation',!(await call('cancelProjectTest')))
      const shared=await running(9000)
      const second=await call('getProjectTestActivity')
      const snapshot=await other.evaluate(id=>window.agentDesk.getProjectTestActivity(id),id)
      check('both windows observe the same current request',second.requestId===snapshot.requestId&&
        second.commandId===snapshot.commandId&&snapshot.commandId===shared.cmd&&snapshot.phase==='running')
      check('stale stop cannot reach a new run of the same command',first.requestId!==second.requestId&&
        !(await call('cancelProjectTest',first.requestId))&&(await call('getProjectTestActivity')).phase==='running')
      await element(other,'[data-project-review-stop]:not(:disabled)')
      await click(other,'[data-project-review-stop]')
      await wasCancelled(shared,'secondary window stops the exact running test')
      await element(other,'[data-project-review-state="cancelled"]')
      const observed=await other.evaluate(requestId=>window.progress.filter(item=>item.requestId===requestId),second.requestId)
      check('one running, one stopping, one terminal update without output',observed.map(x=>x.phase).join(',')==='running,stopping,finished'&&
          observed[2].outcome==='cancelled'&&observed.every(item=>Object.keys(item).every(key=>
          ['sessionId','commandId','requestId','phase','outcome'].includes(key))),observed.map(x=>x.phase))
      await other.waitForFunction(()=>!document.querySelector('[data-project-review-stop]')&&
        document.querySelector('[data-project-review-state="cancelled"]')?.textContent.includes('已取消'),{polling:100,timeout:8000})
      await other.$eval('[data-project-review-state="cancelled"]',n=>n.scrollIntoView({block:'center',behavior:'instant'}))
      const clip=await other.$eval('[data-project-review-state="cancelled"]',n=>{
        const {x,y,width,height}=n.getBoundingClientRect()
        return {x,y,width,height}
      })
      await other.screenshot({path:join(dir,'cancelled.png'),clip,captureBeyondViewport:false})
      const plannedDuring=await running()
      await call('setTaskStrategy','plan')
      await wasCancelled(plannedDuring,'switching to plan stops the running test')
      await call('setTaskStrategy','execute')
      const revokedDuring=await running()
      await call('revokeTaskPlanApproval',approval)
      await wasCancelled(revokedDuring,'revoking the current plan stops its running test')
      await call('approveTaskPlan',approval)
      const interrupted=await running()
      await call('interrupt')
      await wasCancelled(interrupted,'interrupt stops the test without a late success')
      const changed=await running()
      fs.appendFileSync(join(task.cwd,'shipping.js'),'// fixture changed during test\n')
      const stale=await changed.result
      check('test success cannot certify changed bytes',stale.status==='passed'&&Boolean(stale.evidenceError)&&
        !stale.workflowAcceptanceId&&!stale.workflowEvidenceId&&changed.finished())
      row.stage='late cancellation'
      await other.evaluate(id=>{
        window.lateStops=[]
        window.agentDesk.onProjectTestActivity(async item=>{
          if(item.sessionId===id&&item.phase==='finalizing'){
            const accepted=await window.agentDesk.cancelProjectTest(id,item.requestId)
            window.lateStops.push({id:item.requestId,accepted})
          }
        })
      },id)
      const final=fixture()
      const current=await run(await fresh())
      check('fresh command and approval can run again',current.status==='passed'&&final.finished()&&Boolean(current.workflowEvidenceId)&&
          Boolean(current.workflowAcceptanceId)&&!current.evidenceError,{status:current.status,linked:Boolean(current.workflowEvidenceId)})
      await other.waitForFunction(()=>window.lateStops.length>0,{polling:50,timeout:6500})
      const finalized=await other.evaluate(()=>window.lateStops)
      check('no false stop acknowledgment after child exit',finalized.length===1&&
        finalized[0].id===current.requestId&&!finalized[0].accepted)
      await other.waitForFunction(()=>document.querySelector('[data-project-review-state="required"]')
        ?.textContent.includes('请在发起窗口核对测试结果'),{polling:100,timeout:6500})
      check('another window cannot claim the originating result',!await other.$('[data-project-review-state="passed"]'))
      row.stage='concurrent requests'
      const simultaneous=fixture(900)
      const command=await fresh()
      const pair=await Promise.all([run(command),other.evaluate(async({id,command})=>{
        try{return await window.agentDesk.runProjectTest(id,command)}
        catch(e){return {status:'rejected',error:e.message}}
      },{id,command})])
      const won=pair.find(r=>r.status==='passed')
      const lost=pair.find(r=>r.status==='rejected')
      check('simultaneous attempts across two windows execute once',Boolean(won?.requestId&&
        won.requestId!==current.requestId&&won.workflowAcceptanceId&&/already running/.test(lost?.error)&&
        simultaneous.finished()),pair.map(r=>r.status))
      const results=await page.evaluate(async projectId=>{
        const api=window.agentDesk
        const validity=[(await api.verifyWorkflowLedger()).valid,(await api.verifyWorkflowEvidence()).valid,(await api.verifyWorkflowArtifactGraph()).valid]
        const {artifacts,runs,evidenceLinks,acceptances}=await api.listWorkflowLedger({projectId,limit:100})
        return {validity,reports:artifacts.items.filter(a=>a.kind==='test_report').map(a=>{
          const link=evidenceLinks.items.find(e=>e.artifactId===a.id&&e.acceptanceId)
          return [runs.items.find(r=>r.id===a.runId)?.status,acceptances.items.find(v=>v.id===link?.acceptanceId)?.status]
        })}
      },task.workspace)
      check('cancelled runs do not produce a passing acceptance',results.validity.every(Boolean)&&
        results.reports.filter(([run,status])=>run==='cancelled'&&status==='failed').length===5&&
        results.reports.filter(([run,status])=>run==='completed'&&status==='passed').length===2,results)
      check('original directory remains unchanged',git('status','--porcelain')==='')
    },__filename)
    const markers=fs.readdirSync(join(env.TEMP,'marks')).sort()
    await withDesktop(env,row,async(_,page)=>{
      const card='[data-session-id="'+task.id+'"] .session-card-open'
      await element(page,card)
      await click(page,card)
      await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id&&s.status==='idle'),{polling:100,timeout:20000},task.id)
      await pause(600)
      const current=fs.readdirSync(join(env.TEMP,'marks')).sort()
      check('previous commands remain stopped on relaunch',JSON.stringify(current)===JSON.stringify(markers))
      check('workflow still verifies on relaunch',await page.evaluate(async()=>(await window.agentDesk.verifyWorkflowLedger()).valid))
    })
    check('no model request and two normal exits',row.providerCalls===0&&row.exits.join(',')==='0,0')
    row.stage=row.checks.every(item=>item.ok)?'passed':'failed'
  } finally {server.closeAllConnections();server.close();print()}
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop({showAssistIndicators:true})
else main().catch(error=>{
  row.error=String(error.stack).replaceAll(root,'<fixture>').replaceAll(process.cwd(),'<lab>')
    .replaceAll(process.cwd().replaceAll('\\','/'),'<lab>').replace(/(file:\/\/\/).*?\/node_modules\//g,'$1<deps>/').split('\n').slice(0,6)
  print();console.error(row.error);process.exitCode=1
})

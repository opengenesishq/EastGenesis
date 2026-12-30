'use strict'
// Start only the verified unpacked x64 build. Fresh app roots, no real accounts,
// no model calls and no installer execution. Scale factors are Chromium emulation.
const fs=require('node:fs'), path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net')
const {spawn,execFileSync}=require('node:child_process')
const {once}=require('node:events'),{setTimeout:pause}=require('node:timers/promises')
const {createHash}=require('node:crypto')
const root=process.cwd(), req=require('module').createRequire(path.join(root,'package.json'))
const {profileEnvironment,listen}=req('./scripts/session-restart-loopback-required.cjs')
const pp=req('puppeteer-core')
const file='dist/win-unpacked/EastGenesis.exe', exe=path.join(root,file)
const verified=req('./package-result.json'),sha=data=>createHash('sha256').update(data).digest('hex')
const runId=process.argv[2]||'measure'
assert(/^[a-z0-9-]+$/.test(runId))
assert.equal(verified.artifacts[file].sha256,sha(fs.readFileSync(exe)))
const folder=path.join(root,runId)
fs.mkdirSync(folder)
const summary={unpackedSha256:verified.artifacts[file].sha256,source:verified.source,output:verified.output,
  system:process.platform,scope:'Isolated Windows unpacked UI. No installation. Forced Chromium DPR, not Windows display scaling. Wall-clock elapsed, concurrent QA. RSS for the main PID only.',samples:[]}
async function measure(mode,scale,iteration) {
  const row={mode,scale,iteration}
  summary.samples.push(row)
  const base=fs.mkdtempSync(path.join(root,'tmp','launch-'))
  const env=profileEnvironment(base,1)
  Object.assign(env,{HTTPS_PROXY:'http://127.0.0.1:1',HTTP_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1,localhost'})
  const server=net.createServer()
  const port=await listen(server)
  await new Promise(resolve=>server.close(resolve))
  const start=performance.now(),elapsed=()=>Math.round(performance.now()-start)
  const child=spawn(exe,['--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync',
    '--proxy-server=http://127.0.0.1:1','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    '--force-device-scale-factor='+scale,'--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,
    '--user-data-dir='+env.CAOGEN_USER_DATA_DIR],{cwd:base,env,windowsHide:true,stdio:'ignore'})
  const exit=once(child,'exit')
  let browser,main,sub
  const url='http://127.0.0.1:'+port
  try {
    row.stage='launch'
    while(elapsed()<24000 && child.exitCode===null) {
      try{if((await fetch(url+'/json/version')).ok)break}catch{}
      await pause(75)
    }
    row.debugReadyMs=elapsed()
    browser=await pp.connect({browserURL:url,defaultViewport:null})
    const target=await browser.waitForTarget(t=>t.type()==='page' && t.url().startsWith('file:'),{timeout:14000})
    main=await target.page()
    main.setDefaultTimeout(14000)
    await main.waitForSelector('.first-launch-onboarding',{visible:true})
    row.firstRunReadyMs=elapsed()
    row.layout=await main.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
      paint:performance.getEntriesByType('paint').map(p=>[p.name,Math.round(p.startTime)]),
      overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)}))
    assert(Math.abs(row.layout.dpr-scale)<.02)
    assert.equal(row.layout.overflow,0)
    row.stage='empty'
    assert.deepEqual(await main.evaluate(async()=>[(await window.agentDesk.listProviders()).length,(await window.agentDesk.listSessions()).length]),[0,0])
    await main.click('.first-launch-onboarding button.btn-ghost')
    await main.waitForSelector('.first-launch-onboarding',{hidden:true})
    await main.waitForSelector('[data-composer-action="connect"]',{visible:true})
    const settingsAt=elapsed()
    await main.click('[data-composer-action="connect"]')
    await main.waitForSelector('.settings-page',{visible:true})
    row.settingsMs=elapsed()-settingsAt
    if(mode!=='empty') {
      row.stage='configure'
      const configured=await main.evaluate(async mode=>{
        const api=window.agentDesk, ids=[]
        for(let i=0;i<(mode==='global'?2:1);i++) {
          const p=await api.createProvider({name:'Test '+i,baseUrl:'http://127.0.0.1:'+(i+1)+'/v1',engine:'openai',authMode:'none',openaiProtocol:'chat',models:['local-model-'+i]})
          if(!p.ready||p.hasToken)throw Error('fixture config')
          ids.push(p.id)
        }
        await api.updateSettings({defaultProviderId:ids[0],defaultModel:'auto'})
        return ids.length
      },mode)
      assert.equal(configured,mode==='global'?2:1)
    }
    await main.click('.settings-page-back')
    await main.waitForSelector('.welcome-composer-input',{visible:true})
    if(mode==='empty'){
      await main.click('[data-welcome-choose-plan]')
      await main.waitForSelector('[data-welcome-local-note]',{visible:true})
      row.observed='offline plan'
    }else{
      row.stage='scope'
      await main.waitForSelector('[data-welcome-scope="provider"]:enabled')
      await main.click('.welcome-model-menu > summary')
      await main.click('[data-welcome-scope="'+mode+'"]')
      await main.waitForSelector('[data-welcome-scope="'+mode+'"][aria-pressed=true]')
      row.observed=await main.$eval('[data-welcome-scope][aria-pressed=true]',e=>e.dataset.welcomeScope)
      await main.keyboard.press('Escape')
    }
    assert.equal(await main.evaluate(async()=> (await window.agentDesk.listSessions()).length),0)
    if(iteration===1)await main.screenshot({path:path.join(folder,mode+'-'+scale+'.png')})
    if(mode!=='empty'){
      row.stage='task window'
      const id=await main.evaluate(async ({cwd,mode})=>{
        const api=window.agentDesk, p=(await api.listProviders())[0]
        return (await api.createSession({cwd,providerId:p.id,engine:'openai',model:p.models[0],title:'Local window check',unassigned:true,routingScope:mode,taskStrategy:'view'})).id
      },{cwd:env.USERPROFILE,mode})
      const existing=new Set(browser.targets())
      const openedAt=elapsed()
      await main.evaluate(id=>window.agentDesk.openTaskWindow(id),id)
      const second=await browser.waitForTarget(t=>!existing.has(t)&&t.type()==='page'&&t.url().startsWith('file:'),{timeout:15000})
      sub=await second.page()
      await sub.waitForSelector('[data-task-window-session] .composer-input',{visible:true,timeout:15000})
      row.windowMs=elapsed()-openedAt
      row.independent=await sub.evaluate(id=>({correctTask:window.agentDesk.taskWindowSessionId===id,dpr:devicePixelRatio,width:innerWidth,height:innerHeight,
        overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)}),id)
      assert(row.independent.correctTask)
      assert.equal(row.independent.overflow,0)
      assert(Math.abs(row.independent.dpr-scale)<.02)
      if(iteration===1)await sub.screenshot({path:path.join(folder,'task-'+mode+'-'+scale+'.png')})
      await sub.close({runBeforeUnload:true}); sub=null
    }
    const mem=execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+child.pid+').WorkingSet64'],{windowsHide:true,encoding:'utf8'}).trim()
    row.mainRssMiB=Math.round(Number(mem)/1048576)
    row.stage='close'
    const closing=elapsed()
    await main.close({runBeforeUnload:true})
    const [code]=await Promise.race([exit,pause(11000,[],{ref:false})])
    row.exitMs=elapsed()-closing
    row.code=code
    assert.equal(code,0)
    row.stage='complete'
  }finally{
    await browser?.disconnect().catch(()=>{})
    if(child.exitCode===null&&child.signalCode===null) {child.kill();await exit}
    fs.writeFileSync(path.join(folder,'report.json'),JSON.stringify(summary,null,2)+'\n')
    console.log(mode,iteration,scale,row.stage,row.firstRunReadyMs,row.windowMs,row.exitMs)
  }
}
async function main(){
  const modes=process.argv.includes('--smoke')?['provider']:['empty','provider','global']
  for(const mode of modes)for(const [i,scale] of (process.argv.includes('--smoke')?[1.25]:[1,1.25,1.5,2]).entries())await measure(mode,scale,i+1)
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})

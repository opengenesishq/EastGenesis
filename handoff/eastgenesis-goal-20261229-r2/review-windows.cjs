'use strict'
// Extra UI observations after the last anonymous replay. Do not edit the test or application.
const fs=require('node:fs'),assert=require('node:assert/strict'),cp=require('node:child_process'),path=require('node:path')
assert(fs.existsSync('inputs.json') && fs.existsSync('tmp') && !fs.existsSync('.git'))
const inspect=async function recordWindows(){
  const {click,element}=require('../scripts/session-restart-loopback-required.cjs')
  result.stage='activate task'
  const counter=requests.length
  const card='[data-session-id="'+id+'"] .session-card-open'
  await element(page,card)
  await click(page,card)
  await element(page,'.composer-input')
  await page.evaluate(id=>window.agentDesk.openTaskWindow(id),id)
  const sub=await (await page.browser().waitForTarget(t=>t.type()==='page'&&t!==page.target()&&t.url().startsWith('file:'),{timeout:12000})).page()
  await element(sub,'[data-task-window-session="'+id+'"] .composer-input')
  result.windowsReview=[]
  for (const [what,p] of [['main',page],['task',sub]]){
    result.stage='source review '+what
    await element(p,'.composer-context-menu > summary')
    await click(p,'.composer-context-menu > summary')
    await element(p,'[data-source-review] button')
    await click(p,'[data-source-review] button')
    await element(p,'.composer-source-contract button')
    await click(p,'.composer-source-contract button')
    await p.waitForFunction(()=>document.querySelectorAll('.composer-source-contract .composer-source-note').length===10,{polling:100,timeout:12000})
    const observed=await p.$eval('[data-source-review]',node=>({
       text:node.innerText,hashes:[...node.querySelectorAll('small[title]')].map(n=>n.title),
       clips:[...node.querySelectorAll('.composer-source-note,.composer-source-contract')].filter(n=>n.scrollWidth>n.clientWidth+1).length
    }))
    result.windowsReview.push({what,...observed})
    for(const needle of ['目标版本 3','计划版本 2','已批准','9.375 USD','陆遥','核完了','发到群里','下周五','HTTP 200','仅供本地复核']) assert(observed.text.includes(needle),what+' missing '+needle)
    assert.deepEqual(observed.hashes,review.receipts.map(r=>r.bodyDigest))
    assert(!observed.text.includes(fixture.discardedDraft)&&!observed.text.includes('WITHDRAWN-QM809-ONLY'))
    assert.equal(observed.clips,0)
  }
  result.reviewAddedRequests=requests.length-counter
  assert.equal(result.reviewAddedRequests,0)
  writeFileSync('review-windows.json',JSON.stringify({scope:'Actual candidate, after wide replay. Anonymous loopback, two hidden windows.',added:result.reviewAddedRequests,windows:result.windowsReview},null,2))
}
let original=fs.readFileSync('scripts/context-fidelity-loopback-required.cjs','utf8')
const changed=original.replace("require('./session-restart-loopback-required.cjs')","require('../scripts/session-restart-loopback-required.cjs')").replace('result.responseReceiptsChecked = requests.length',m=>m+'\n      await ('+inspect.toString()+')()')
assert(changed.includes('reviewAddedRequests'))
fs.mkdirSync('driver')
fs.writeFileSync('driver/review.cjs',changed,{flag:'wx'})
const child=cp.spawnSync(process.execPath,['driver/review.cjs','proof','plain'],{env:{...process.env,TEMP:path.resolve('tmp'),TMP:path.resolve('tmp')},timeout:200000,windowsHide:true,encoding:'utf8'})
if (fs.existsSync('proof/summary.json')){
 const s=JSON.parse(fs.readFileSync('proof/summary.json','utf8'))
 console.log(s.passed,s.stage,s.error,s.reviewAddedRequests,s.windowsReview?.map(p=>[p.what,p.hashes.length,p.clips,p.text.slice(0,132)]))
} else console.error(child.stderr.slice(-440))
process.exitCode=child.status??1

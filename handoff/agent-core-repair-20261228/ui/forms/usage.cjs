'use strict'
const fs=require('node:fs'),path=require('node:path')
const {openFixture,withBrowser,outdir}=require('../language/settings-harness.cjs')
const {summarizeProviderUsage}=require(path.resolve('src/main/provider/providerUsageSummary.ts'))
const report={scope:'Real summarizer with synthetic records. React, Chrome, manual keyboard events and memory-only IPC fixtures. No external request, credential, invoice or financial action.',checks:[]}
const save=()=>fs.writeFileSync(path.join(outdir,'report.json'),JSON.stringify(report,null,2))
function check(id,ok,got) {report.checks.push({id,pass:!!ok,got});if(!ok)console.log('FAIL',id,JSON.stringify(got)?.slice(0,300))}
const start=1700000000000,end=start+86400000
const req=(id,offset,usage,costUsd)=>({id,providerId:'demo',model:'example-model',protocol:'fixture',startedAt:start+offset,status:'succeeded',usage,costUsd})
const aggregate=(rows,imports=[],limit=25)=>summarizeProviderUsage(rows,[{id:'demo',name:'Demo provider'}],{from:start,to:end,bucketCount:4,limit},end,imports)
const missing=req('a',1000000)
const known=req('b',23000000,{inputTokens:10,outputTokens:0,cacheReadTokens:0},0)
const zero=req('c',80000000,{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},0)
const rest=req('d',55000000,{inputTokens:5,outputTokens:2,cacheWriteTokens:3},0.00003)
const empty=aggregate([]),none=aggregate([missing]),both=aggregate([missing,known]),all=aggregate([zero])
const many=aggregate([missing,known,rest],[],1)
const imported=aggregate([missing],[{sourceProviderId:'legacy',providerId:'demo',providerName:'Demo provider',source:'legacy',model:'example-model',
 requestCount:5,successCount:3,dayStartedAt:start,inputTokens:50,outputTokens:7,cacheReadTokens:0,cacheWriteTokens:2,costUsd:0.0049}])
const expected=(u,i,o,r,w)=>['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens'].every((field,n)=>u?.tokenSamples?.[field]===[i,o,r,w][n])
check('none-known',expected(none,0,0,0,0)&&none.unpricedRequests===1,none.tokenSamples)
check('exact-zero-observed',expected(all,1,1,1,1)&&all.pricedRequests===1,all.tokenSamples)
check('pagination-independent',expected(many,2,2,1,1)&&many.recentRequests.length===1&&many.inputTokens===15&&many.outputTokens===2&&many.costUsd===0.00003,many.tokenSamples)
for (const kind of ['requestsByProvider','requestsByModel','requestsByProviderModel','requestsByCredential']) {
 const item=many[kind][0]
 check('aggregate-'+kind,expected(item,2,2,1,1)&&item.costUsd===0.00003&&item.requests===3,item)
}
check('bucket-distinguishes-unknown',expected(both.buckets[0],0,0,0,0)&&both.buckets[0].pricedRequests===0&&expected(both.buckets[1],1,1,1,0)&&both.buckets[1].pricedRequests===1,both.buckets.slice(0,2))
check('imported-counts-weighted-once',expected(imported,5,5,5,5)&&imported.requests===6&&imported.inputTokens===50&&imported.outputTokens===7&&imported.cacheReadTokens===0&&imported.cacheWriteTokens===2&&imported.costUsd===0.0049,imported.tokenSamples)
check('imported-credential-scope',expected(imported.requestsByCredential[0],0,0,0,0)&&expected(imported.requestsByProviderModel[0],5,5,5,5),imported.requestsByCredential[0])
check('imported-bucket-scope',expected(imported.buckets[2],5,5,5,5)&&imported.buckets[2].pricedRequests===5,imported.buckets[2])
withBrowser(async browser=>{
 const {page:p,frame,observations,capture}=await openFixture(browser,'test','../forms/fixture.tsx')
 report.observations=observations
 const click=async selector=>{await p.click(selector);await frame()}
 const select=async(s,v)=>{await p.select(s,v);await frame()}
 const set=async(s,v)=>{await p.focus(s);await p.keyboard.down('Control');await p.keyboard.press('a');await p.keyboard.up('Control');await p.keyboard.press('Backspace');if(v)await p.keyboard.type(v);await frame()}
 const exists=async s=>!!await p.$(s)
 const texts=async s=>await p.$$eval(s,es=>es.map(e=>e.textContent))
 const read=async s=>(await texts(s))[0]||''
 const ops=()=>p.evaluate(()=>structuredClone(window.ops))
 const change=async patch=>{await p.evaluate(obj=>Object.assign(window,obj),patch);await frame()}
 const refresh='.provider-usage-toolbar-actions > button[aria-label]:not([title*="CSV"])'
 const scope='.provider-usage-filters select', total='.provider-usage-total strong',strip='.provider-usage-token-strip strong'
 const row='.provider-usage-request-table tbody tr:first-child td',detail='.provider-usage-request-detail strong'
 const amount='.provider-billing-form input[type=number]', billSave='.provider-billing-form-actions button:last-child'
 const balance='[data-cost-balance-provider]',balRefresh='.provider-balance button'
 for(const [lang,width] of [['zh',360],['en',1280],['en',320]]){
   const id=width+'-'+lang
   const unknown=lang==='zh'?'未知':'Unknown',partial=lang==='zh'?'部分':'partial'
   const mount=async usage=>{
     await p.setViewport({width,height:800})
     await change({failUsage:false,billingError:false,delayUsage:false,inspectError:false,balanceError:false,delayBalance:false,delayInspect:false,enableBalance:true,balanceItems:[],balanceStatus:'ready'})
     await p.evaluate(args=>window.render(args),{surface:'usage',lang,density:width<600?'compact':'comfortable',theme:lang==='zh'?'light':'dark',usage})
     await frame()
   }
   const run=async (name,f)=>{try{await f()}catch(e){check(id+'-'+name+'-error',false,String(e).slice(0,240))}save()}
   await run('unknown',async()=>{
     await mount(none)
     check(id+'-summary-unknown',await read(total)===unknown&&(await texts(strip)).every(v=>v===unknown),[await read(total),await texts(strip)])
     const cols=await texts(row)
     check(id+'-request-unknown',cols.slice(3,7).every(v=>v===unknown)&&cols.length===12,cols.slice(3,7))
     await click('.provider-usage-row-toggle')
     check(id+'-detail-unknown',(await texts(detail)).slice(0,4).every(v=>v===unknown),await texts(detail))
     await click('[data-provider-usage-view=providers]')
     const agg=await texts('.provider-usage-aggregate-table tbody td')
     check(id+'-table-unknown',agg.slice(3,6).every(v=>v===unknown)&&agg.length>=7,agg)
     const titles=await p.$$eval('.provider-usage-trend-hit-grid span',xs=>xs.map(x=>x.title))
     check(id+'-tooltip-unknown',titles[0]?.split('\n').slice(1).every(s=>s.endsWith(unknown)),titles[0])
     const d=await p.$$eval('.provider-usage-series',xs=>xs.map(x=>x.getAttribute('d')))
     check(id+'-chart-skips-unknown',d.length===5&&d.every(val=>val===''),d)
   })
   await run('zero',async()=>{
     await mount(all)
     check(id+'-zero-reported',await read(total)==='0'&&(await texts(strip)).slice(0,4).every(v=>v==='0'),[await read(total),await texts(strip)])
     await click('.provider-usage-row-toggle')
     check(id+'-detail-zero',(await texts(detail)).slice(0,4).every(v=>v==='0'),await texts(detail))
     const cols=await texts(row);check(id+'-zero-price',cols[6]==='$0.00',cols[6])
   })
   await run('partial',async()=>{
     await mount(both)
     const values=await texts(strip)
     check(id+'-subset', (await read(total)).includes(partial)&&values[0]?.includes(partial)&&values[1]?.includes(partial)&&values[2]===unknown&&values[3]?.includes(partial)&&values[4]===unknown&&await exists('[data-provider-usage-partial]'),[await read(total),values])
     check(id+'-range-usage-never-overflows',await p.$eval('.settings-pane',e=>e.scrollWidth<=e.clientWidth+1),await p.$eval('.settings-pane',e=>[e.scrollWidth,e.clientWidth]))
     check(id+'-metric-not-clipped',await p.$$eval('.provider-usage-token-strip > div, .provider-usage-total strong',es=>es.every(e=>e.scrollWidth<=e.clientWidth+1)),await p.$$eval('.provider-usage-token-strip > div, .provider-usage-total strong',es=>es.map(e=>[e.textContent,e.scrollWidth,e.clientWidth])))
     await capture(id+'-partial')
     await change({failUsage:true})
     await click(refresh)
     check(id+'-fetch-failed',await exists('.provider-usage-dashboard [role=alert]')&&!await exists(total),await read('.provider-usage-dashboard [role=alert]'))
     await change({failUsage:false,usage:empty});await click(refresh)
     check(id+'-retry-empty',await exists('.provider-usage-empty[role=status]')&&!await exists('.provider-usage-request-table'),await read('.provider-usage-empty'))
     await change({delayUsage:true,usage:both});await select(scope,'demo')
     check(id+'-stale-hidden',!await exists(total)&&!await exists('.provider-usage-empty'),await read(total))
     await change({delayUsage:false,usage:all});await select(scope,'other')
     await p.evaluate(()=>window.heldUsage.splice(0).forEach(f=>f()));await frame()
     check(id+'-stale-ignored',await read(total)==='0'&&await p.$eval(scope,e=>e.value==='other'),await read(total))
   })
   await run('balance',async()=>{
     await mount(empty);await click('[data-cost-surface=balance]')
     await change({delayInspect:true});await select(balance,'demo')
     check(id+'-inspection-loading',await exists('.provider-balance [role=status]')&&await p.$eval(balRefresh,e=>e.disabled),await read('.provider-balance [role=status]'))
     await change({delayInspect:false});await p.evaluate(()=>window.finishInspect());await frame()
     check(id+'-balance-none',['无数值','No value'].includes(await read('.provider-balance [role=status]')),await read('.provider-balance [role=status]'))
     await change({balanceItems:[{label:'Credits',remaining:0,unit:'USD'}]});await click(balRefresh)
     check(id+'-balance-zero',await read('.provider-balance-item strong')==='0 USD',await read('.provider-balance-item strong'))
     await change({balanceError:true});await click(balRefresh)
     check(id+'-balance-no-old-value',await exists('.provider-balance [role=alert]')&&!await exists('.provider-balance-item'),await read('.provider-balance [role=alert]'))
     await change({balanceError:false,inspectError:true});await click(balRefresh)
     check(id+'-inspect-retry',await exists('.provider-balance [role=alert]')&&await exists(balRefresh),await read('.provider-balance [role=alert]'))
     await change({inspectError:false,delayBalance:true,balanceItems:[{remaining:99}]});await click(balRefresh)
     await change({delayBalance:false,balanceItems:[{remaining:4}]});await select(balance,'other')
     await p.evaluate(()=>window.finishBalance());await frame()
     check(id+'-balance-switch',await read('.provider-balance-item strong')==='4',await read('.provider-balance-item strong'))
     await change({enableBalance:false});await select(balance,'demo')
     check(id+'-unsupported',!await exists(balRefresh)&&!await exists('.provider-balance-item')&&await exists('.provider-balance [role=status]'),await read('.provider-balance [role=status]'))
   })
   await run('billing',async()=>{
     await mount(none)
     await change({billing:[{status:'incomplete',statement:{id:'bill',providerId:'demo',source:'invoice',periodStart:start,periodEnd:end,billedCostUsd:8.2},localRequests:1,pricedRequests:0,unpricedRequests:1,localCostUsd:0,differenceUsd:-8.2,incompleteReasons:['unpriced-requests']}]})
     await select(scope,'demo')
     const vals=await texts('.provider-billing-values strong')
     check(id+'-invoice-unknown',vals[0]==='$8.20'&&vals[1]===unknown&&vals[2]===unknown,vals)
     const prior=await ops()
     await click('.provider-billing-remove')
     const cancelled=await ops()
     check(id+'-cancel-bill',cancelled.billingActions.length===prior.billingActions.length&&cancelled.prompts.at(-1)?.includes('Demo provider')&&cancelled.prompts.at(-1)?.includes('$8.20')&&await p.$eval('.provider-billing-remove',e=>e===document.activeElement),cancelled.prompts.at(-1))
     await click('.provider-billing-actions button:last-child')
     check(id+'-blank-not-zero',await p.$eval(billSave,e=>e.disabled)&&await p.$eval(amount,e=>e.required&&e.value===''),await p.$eval(amount,e=>e.value))
     for(const invalid of ['-2','0.0000001','1000000001']){
       await set(amount,invalid);await click(billSave)
       check(id+'-invalid-'+invalid,await p.$eval(billSave,e=>e.disabled)&&await p.$eval(amount,e=>e.getAttribute('aria-invalid')==='true'&&!!document.getElementById(e.getAttribute('aria-describedby')))&&(await ops()).billingActions.length===prior.billingActions.length,await read('.provider-billing-form [role=alert]'))
     }
     await set(amount,'0');await change({billingError:true});await click(billSave)
     check(id+'-save-retry',await exists('.provider-billing-reconciliation [role=alert]')&&await p.$eval(amount,e=>e.value==='0'),await read('.provider-billing-reconciliation [role=alert]'))
     await change({billingError:false});await click(billSave)
     check(id+'-bill-zero',(await ops()).billingActions.at(-1)?.[2]===0&&!await exists(amount),(await ops()).billingActions.at(-1))
   })
   console.log('done',id)
 }
 report.ops=await ops()
 check('no-unexpected-ipc',!report.ops.unexpected.length,report.ops.unexpected.slice(0,12))
 check('offline',!observations.requests.length,observations.requests)
 check('no-errors',!observations.errors.length,observations.errors)
 report.summary={checks:report.checks.length,failed:report.checks.filter(c=>!c.pass).length}
 save();console.log(report.summary);if(report.summary.failed)process.exitCode=1
}).catch(e=>{report.error=String(e?.stack||e).slice(0,1500);save();console.error(report.error);process.exitCode=2})

const {run,success,longFile,confirmed}=require('./harness.cjs')
const labels={
 zh:{running:'运行中',denied:'已拒绝',error:'失败',reconciliation:'等待对账',expired:'授权已失效',policy:'策略拦截',
      unauthorized:'未获授权',interrupted:'已中断',done:'完成',errorBody:'错误输出',reconciliationBody:'结果尚未确认',output:'输出',name:'写入文件',preview:'预览',accessible:'预览当前文件 · '},
 en:{running:'Running',denied:'Declined',error:'Failed',reconciliation:'Needs reconciliation',expired:'Authorization expired',
      policy:'Blocked by policy',unauthorized:'Not authorized',interrupted:'Interrupted',done:'Done',errorBody:'Error output',
      reconciliationBody:'Outcome not confirmed',output:'Output',name:'Write file',preview:'Preview',accessible:'Preview current file · '}
}
const denial={source:'user',reasonKind:'user-denied',finalDecision:'denied',userDecision:'deny'}
const abandoned=permissionOutcome=>({isError:true,content:'Synthetic tool result',effectStatus:'abandoned',permissionOutcome})
const denied=abandoned(denial)
const failed={...confirmed,isError:true,content:'Execution failed',effectStatus:'failed'}
const make=(key,state,result,preview=false,path=longFile)=>({key,state,result,preview,path})
const matrix=[
 make('authorized','done',confirmed,true),
 make('declined','denied',denied),
 make('failure','error',failed),
 make('recon','reconciliation',{...failed,effectStatus:'waiting_reconciliation'}),
 make('lost','expired',abandoned({source:'runtime',finalDecision:'not-authorized',userDecision:'allow',reasonKind:'authorization-lost'})),
 make('blocked','policy',abandoned({source:'policy',reasonKind:'policy',finalDecision:'denied'})),
 make('other','unauthorized',abandoned({source:'unknown',reasonKind:'unknown',finalDecision:'not-authorized'})),
 make('interrupted','interrupted',abandoned({source:'runtime',finalDecision:'not-authorized',userDecision:'allow',reasonKind:'runtime-interrupted'})),
 make('active','running'),
 make('legacy-text','error',{isError:true,content:'用户拒绝了此操作 · User denied'}),
 make('legacy-status','error',{...denied,permissionOutcome:undefined,content:'用户拒绝了此操作'}),
 make('audit-denied','error',abandoned({...denial,auditWriteFailed:true})),
 make('audit-allowed','done',{...confirmed,permissionOutcome:{...confirmed.permissionOutcome,auditWriteFailed:true}}),
 make('foreign-denial','unauthorized',abandoned({...denial,source:'unknown'})),
 make('no-user-choice','unauthorized',abandoned({...denial,userDecision:undefined})),
 make('policy-receipt','policy',abandoned({source:'capability',reasonKind:'policy',finalDecision:'not-authorized'})),
 make('denial-overridden','reconciliation',{...denied,effectStatus:'waiting_reconciliation'}),
 make('error-text-outweighed','reconciliation',{...confirmed,effectStatus:'waiting_reconciliation'}),
 make('denial-mismatched','error',{...denied,effectStatus:'failed'}),
 make('confirmed-error','error',{...confirmed,isError:true}),
 make('legacy-read','done',{isError:false,content:'Synthetic read complete'}),
 make('legacy-confirmed','done',{...confirmed,permissionOutcome:undefined},true)
]
const valid=['reports/summary.MD','reports/nested/B解读 01.txt','reports\\Workbook.XLSX','a.jpeg','a.JPG','a.png','a.webp','a.SVG',
    'a.log','a.json','a.csv','a.tsv','a.markdown','a.text','a.pdf','a.docx','a.pptx','a.txt',longFile]
const rejected=['reports/../sample.csv','../report.csv','..\\report.csv','/reports/report.csv','C:\\reports\\report.csv',
  '\\\\Example\\reports\\report.csv','//share/reports/report.csv','reports//file.csv','reports\\\\file.csv',
  'reports/file.csv:meta.txt','reports/file.csv?download=1','reports/file.csv#tag','reports/file.csv/',
  'https://example.invalid/output.csv','file:///reports/report.csv','reports/file\r.csv','reports/file\u0000.csv',
  'reports/file\n.csv','reports/notes.doc','reports/notes.html','reports/notes.bin','reports/notes.ps1','reports/result.tmp',
  'reports/notes.xlsx.tmp','reports/notes','', ' ',null,42]
const paths=[
 ...valid.map((path,index)=>({key:'file-'+index,path,result:confirmed,preview:true})),
 ...rejected.map((path,index)=>({key:'bad-'+index,path,result:confirmed,preview:false})),
 ...['Read','Write','read_file','edit_file','Edit','search_replace','NotebookEdit','list_dir'].map(name=>({key:name,name,input:{path:success.path,file_path:success.path,notebook_path:success.path},result:confirmed,preview:false})),
 ...['prepared','executing','failed','abandoned','compensated','waiting_reconciliation',undefined].map((effectStatus,i)=>({...success,key:'state-'+i,result:{...confirmed,effectStatus},preview:false})),
 {...success,key:'rejected',result:{...confirmed,permissionOutcome:denial},preview:false},
 {...success,key:'unauthorized',result:{...confirmed,permissionOutcome:{source:'runtime',finalDecision:'not-authorized'}},preview:false}
]
const css=async p=>p.evaluate(()=>{
 const parseColor=s=>s.match(/[0-9.]+/g).map(Number)
 const blend=(sample,bg)=>sample.slice(0,3).map((v,i)=>v*(sample[3]??1)+bg[i]*(1-(sample[3]??1)))
 const lum=rgb=>rgb.reduce((sum,v,i)=>sum+([.2126,.7152,.0722][i])*(v/255<=.04045?(v/255)/12.92:Math.pow((v/255+.055)/1.055,2.4)),0)
 const contrast=el=>{
   if(!el)return null
   let bg=[255,255,255],path=[]
   for(let item=el;item;item=item.parentElement)path.unshift(item)
   for(const item of path)bg=blend(parseColor(getComputedStyle(item).backgroundColor),bg)
   const color=getComputedStyle(el).color,fg=blend(parseColor(color),bg)
   const [a,b]=[lum(fg),lum(bg)].sort((a,b)=>b-a)
   return {ratio:Math.round((a+.05)/(b+.05)*100)/100,fg:fg.map(Math.round),bg:bg.map(Math.round)}
 }
 return [...document.querySelectorAll('.tool-card')].map(el=>{
  const item=sel=>el.querySelector(sel), box=q=>q?.getBoundingClientRect(), header=item('.tool-header'),status=item('.tool-status'),summary=item('.tool-summary'),preview=item('.tool-preview')
  const controls=item('.tool-header').getAttribute('aria-controls')
  const chevron=el.querySelector('.tool-chevron')
  const over=[el,...el.querySelectorAll('.tool-body, .tool-card-heading, .tool-header, .tool-status, .tool-name, .tool-preview .eg-btn__label,.diff-file,.diff,.tool-result')]
    .filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>[n.className,n.scrollWidth,n.clientWidth])
  return {status:status?.innerText,name:item('.tool-name')?.innerText,title:summary?.title,summary:box(summary)?.width,
    className:el.className,preview:!!preview,previewText:preview?.innerText,previewAria:preview?.getAttribute('aria-label'),
    expanded:header.getAttribute('aria-expanded'),body:!!item('.tool-body'),controls:!!controls&&document.getElementById(controls)===item('.tool-body'),
    output:item('.tool-result-label')?.innerText,icon:[chevron.clientWidth,chevron.clientHeight,getComputedStyle(chevron).strokeWidth],
    contrast:contrast(status),detailsContrast:contrast(item('.tool-result-label')),bodyContrast:contrast(item('.tool-result .code-block')),over,
    overlap:preview&&box(header).right>box(preview).left+.5,
    nested:!!el.querySelector('button button,button [role=button],[role=button] button'),
    types:[...el.querySelectorAll('button')].map(b=>b.type),
    height:box(el).height,
    filePath:item('.diff-file')?.innerText,
    buttons:[...el.querySelectorAll('button')].map(b=>[b.className,b.clientHeight])}
 })
})
const grid=[
 [344,760,'en','dark','comfortable'],[344,760,'zh','light','compact'],
 [360,780,'en','light','compact'],[360,780,'zh','dark','comfortable'],
 [520,720,'en','light','comfortable'],[600,720,'zh','dark','compact'],
 [1280,900,'en','dark','compact'],[1320,860,'zh','light','comfortable']
]
run(async scene=>{
 for(const [width,height,language,theme,density] of grid){
  const id=[language,width,theme,density].join('-')
  const dict=labels[language]
  await scene({id,width,height,language,theme,density},matrix,async({p,info,check,shot,settle,inspect,click,replace})=>{
    const initial=await inspect()
    const rows=info.headers=await css(p)
    check('all-records',rows.length===matrix.length&&initial.toolOutcomes.length===matrix.length-1)
    check('only-running-marker',initial.running.join(',')==='active',initial.running)
    check('receipt-provenance',JSON.stringify(initial.toolOutcomes.map(i=>i.decision))===JSON.stringify(matrix.filter(m=>m.result).map(m=>m.result.permissionOutcome)))
    for(const [i,record]of matrix.entries()){
      const sample=rows[i]
      check('status-'+record.key,!!sample&&sample.status===dict[record.state]&&sample.className.split(' ').includes('tool-'+record.state)&&
        sample.preview===record.preview,{observed:sample?.status,expected:dict[record.state],preview:sample?.preview})
    }
    check('adjacent-controls',rows.every(row=>!row.nested&&!row.overlap&&row.types.every(t=>t==='button')))
    check('header-labels',rows.every(row=>row.title===longFile&&row.name===dict.name&&
     (!row.preview||row.previewText===dict.preview&&row.previewAria===dict.accessible+longFile)))
    check('common-toggle',rows.every(row=>row.icon[0]===14&&row.icon[1]===14&&row.icon[2]==='1.9px'))
    check('head-layout',rows.every(row=>!row.over.length&&row.summary>10&&!row.body&&row.expanded==='false'))
    check('status-contrast',rows.every(row=>row.contrast.ratio>=4.5),Math.min(...rows.map(r=>r.contrast.ratio)))
    await p.evaluate(()=>document.querySelector('.chat-scroll').scrollTop=0);await settle(4)
    await shot('summary')
    await p.evaluate(()=>document.querySelectorAll('.tool-header').forEach(el=>el.click()))
    await settle(8)
    const expanded=info.details=await css(p)
    const overflow=[...new Set(expanded.flatMap(row=>row.over.map(x=>x[0])))];check('all-expanded-without-clipping',!overflow.length,overflow)
    check('control-targets',expanded.every(row=>row.expanded==='true'&&row.body&&row.controls&&row.filePath===longFile&&!row.nested))
    check('output-contrast',expanded.every(row=>(row.detailsContrast?.ratio??5)>=4.5&&(row.bodyContrast?.ratio??5)>=4.5),
       Math.min(...expanded.flatMap(row=>[row.detailsContrast?.ratio??21,row.bodyContrast?.ratio??21])))
    check('declaration-not-error',expanded.every((row,i)=>{
      const item=matrix[i]
      if(!item.result)return row.output===undefined
      const label=item.state==='reconciliation'?dict.reconciliationBody:item.state==='error'?dict.errorBody:item.result.isError?dict[item.state]:dict.output
      return row.output===label
    }))
    check('no-automatic-panel',!(await inspect()).log.opens.length)
    await p.evaluate(()=>document.querySelector('.chat-scroll').scrollTop=0);await settle(4)
    await shot('long-path')
    await replace([{...success,result:{...confirmed,content:'Text '.repeat(819)+'END'}}])
    await p.focus('.tool-header');await p.keyboard.press('Enter');await settle(6)
    const output=()=>p.evaluate(()=>{
      const body=document.querySelector('.tool-result pre'),btn=document.querySelector('.tool-result button')
      return {n:body?.textContent.length,end:body?.textContent.endsWith('END'),targets:body?.id===btn?.getAttribute('aria-controls'),pressed:btn?.getAttribute('aria-expanded')}
    })
    const trunc=await output()
    check('truncate',trunc.n===4000&&!trunc.end&&trunc.pressed==='false'&&trunc.targets,trunc)
    await click('.tool-result button')
    const full=await output()
    check('reveal',full.n===4098&&full.end&&full.pressed==='true'&&full.targets,full)
    await p.keyboard.press('Space');await settle(6)
    check('collapse-output',(await output()).n===4000)
    await p.focus('.tool-header');await p.keyboard.press('Space');await settle(4)
    check('collapse-body',!(await p.$('.tool-body')))
    await p.keyboard.press('Tab');await settle(3)
    check('tab-to-preview',await p.evaluate(()=>document.activeElement.matches('.tool-preview')))
    await p.keyboard.press('Enter');await settle(12)
    const end=await inspect()
    check('preview-click',end.log.opens.length===1&&end.log.opens[0].join('|')==='bookclub|preview|'+success.path&&
        end.log.previews.length===1&&end.log.previews.every(call=>call.join('|')==='bookclub|'+success.path))
    check('preview-no-toggle',!(await p.$('.tool-body')))
  })
 }
 await scene({id:'format-gates',width:1050,height:720,language:'en'},paths,async({p,info,check,inspect})=>{
  const rows=await css(p)
  info.formats=paths.map((item,index)=>({id:item.key,path:item.path,expected:item.preview,actual:rows[index]?.preview}))
  for(const item of info.formats)check('preview-'+item.id,item.expected===item.actual,item)
  check('no-path-read',(await inspect()).log.previews.length===0)
 })
 await scene({id:'unbound',pinned:true,unbound:true},[success],async({p,check,inspect})=>{
  check('no-session-no-preview',!await p.$('.tool-preview')&&!(await inspect()).log.previews.length)
  await p.evaluate(()=>document.querySelector('.tool-header').click())
  check('no-session-no-diff',!await p.$('.tool-workspace-diff'))
 })
 await scene({id:'live-receipt',width:360,height:780,language:'zh'},[{...success,result:undefined}],async({p,check,inspect,settle,shot})=>{
  check('starts-running',!!await p.$('.tool-running')&&!(await p.$('.tool-preview')))
  await p.evaluate(r=>window.tc.emit({kind:'tool-result',toolUseId:'write-ok',...r}),denied);await settle(6)
  check('live-explicit-denial',!!await p.$('.tool-denied')&&!(await p.$('.tool-preview'))&&!(await inspect()).running.length)
  await p.evaluate(r=>window.tc.emit({kind:'tool-result',toolUseId:'write-ok',...r},'gardening'),confirmed);await settle(5)
  check('other-session-same-id',!!await p.$('.tool-denied')&&!(await p.$('.tool-preview')))
  await p.evaluate(()=>document.querySelector('.tool-header').click());await settle(5)
  await shot('denial')
 })
 for(const [language,theme] of [['zh','light'],['en','dark']]){
   const tools=['write-A','write-B'].map(key=>({...success,key,result:undefined}))
   await scene({id:language+'-approval',width:360,height:780,language,theme},tools,async({p,info,check,settle,inspect,shot})=>{
     const pending=async(requestId,toolUseId,sessionId='bookclub')=>{
       await p.evaluate((requestId,toolUseId,id,path)=>window.tc.emit({kind:'permission-request',request:{
         requestId,toolUseId,toolName:'write_file',input:{path},capabilities:[]}},id),requestId,toolUseId,sessionId,success.path)
       await settle(6)
     }
     const release=async requestId=>{
       await p.evaluate(id=>window.tc.emit({kind:'permission-resolved',requestId:id,behavior:'deny'}),requestId);await settle(5)
     }
     const statuses=async()=> (await css(p)).map(row=>row.status).join('|')
     const expected=labels[language],active=expected.running+'|'+expected.running
     const pendingLabel=language==='zh'?'等待授权':'Awaiting approval'
     await pending('foreign','write-A','gardening')
     check('matching-id-in-another-session',await statuses()===active)
     await pending('request-a','write-A')
     info.pendingA=await css(p)
     check('match-only',await statuses()===pendingLabel+'|'+expected.running)
     check('approval-contrast',info.pendingA[0].contrast.ratio>=4.5,info.pendingA[0].contrast)
     check('no-preview-before-result',!await p.$('.tool-preview'))
     check('no-nesting-during-approval',!await p.$('.tool-card button button'))
     await shot('waiting')
     await pending('request-b','write-B')
     check('two-pending',await statuses()===pendingLabel+'|'+pendingLabel)
     await release('request-a')
     check('settled-before-receipt-not-attributed',await statuses()===expected.running+'|'+pendingLabel)
     await p.evaluate(r=>window.tc.emit({kind:'tool-result',toolUseId:'write-A',...r}),denied);await settle(6)
     check('denied-with-remaining-pending',await statuses()===expected.denied+'|'+pendingLabel)
     await shot('split')
     await p.evaluate(r=>window.tc.emit({kind:'tool-result',toolUseId:'write-B',...r}),failed);await settle(6)
     check('result-outranks-stale-request',await statuses()===expected.denied+'|'+expected.error)
     await release('request-b')
     await pending('unbound',undefined)
     check('unbound-same-name-not-reassigned',await statuses()===expected.denied+'|'+expected.error)
     check('no-approval-decision-ipc',!(await inspect()).log.calls.some(k=>k==='respondPermission'||k==='submitPermissionDecision'))
   })
 }
}).catch(e=>{console.error(e);process.exitCode=1})

const {run,success,longFile,confirmed}=require('./harness.cjs')
run(async scene=>{
 for(const key of ['preview','diff']){
  for(const kind of ['stale','incoming','completed']){
   const pinned=kind==='stale',preview=key==='preview'
   await scene({id:key+'-'+kind,pinned,language:'zh',width:1260,height:760},[success],async({p,info,check,inspect,settle,click,shot})=>{
    if(!preview)await click('.tool-header')
    const selector=preview?'.tool-preview':'.tool-workspace-diff'
    await p.waitForSelector(selector,{visible:true})
    await p.evaluate(key=>window.tc.hold(key==='preview',key==='diff'),kind==='incoming'?key:'none')
    if(!pinned){
      await click(selector)
      await settle(10)
      info.before=await inspect()
      check('click-binds-owner',info.before.active===key&&info.before.log.opens.length===1&&info.before.log.opens[0][0]==='bookclub'&&(
        preview?info.before.log.previews.some(([id,path])=>id==='bookclub'&&path===success.path):info.before.log.diffs.some(([k,id])=>id==='bookclub')))
      check('receipt-status',kind==='incoming'?info.before.held>=1:preview?info.before.text==='SAMPLE PREVIEW bookclub':info.before.diff==='SAMPLE DIFF bookclub')
      if(preview)check('one-preview-request',info.before.log.previews.length===1,info.before.log.previews)
      else check('one-diff-and-one-git-read',info.before.log.diffs.length===2&&
           new Set(info.before.log.diffs.map(([method])=>method)).size===2,info.before.log.diffs)
      await shot('before')
    }
    await p.evaluate(()=>window.tc.select())
    await settle(10)
    if(pinned)await click(selector)
    info.during=await inspect()
    check('changed',info.during.id==='gardening')
    if(pinned)check('stale-control-does-not-open-panel',info.during.log.opens.length===0&&info.during.log.diffs.length===0&&info.during.log.previews.length===0)
    await shot('switch')
    await p.evaluate(()=>window.tc.release())
    await settle(12)
    const end=await inspect()
    check('no-foreign-path-reads',end.log.previews.every(([id])=>id==='bookclub')&&end.log.annotations.every(([id])=>id==='bookclub'),end.log.previews)
    // A consciously open Diff panel can refresh the newly active workspace. Only
    // a stale control activation must not cause a request in the new session.
    check('no-foreign-diff-reads',!pinned||end.log.diffs.every(([k,id])=>id==='bookclub'),end.log.diffs)
    check('no-stale-panel-state',preview?!end.text&&!end.path&&!end.loading:
      ![end.diff,end.git].some(value=>value?.includes('bookclub')),{path:end.path,text:end.text,diff:end.diff,git:end.git})
    check('no-old-content-visible',!await p.evaluate(()=>/SAMPLE (?:PREVIEW|DIFF) bookclub/.test(document.body.innerText)))
    if(!pinned)await shot('settled')
   })
  }
 }
 for(const language of ['en','zh'])await scene({id:'compact-'+language,width:344,height:580,language},[{...success,path:longFile}],async ({p,info,check,shot,click,settle})=>{
   await shot('header')
   await click('.tool-header')
   await settle(8)
   await shot('body')
   info.clipped=await p.evaluate(()=>[...document.querySelectorAll('.tool-card, .tool-body, .tool-result, .diff-file, .tool-card-heading, .tool-header, .tool-status, .tool-name, .chat-scroll')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth,el.clientWidth]))
   check('no-clipped-content',!info.clipped.length,info.clipped)
 })
}).catch(e=>{console.error(e);process.exitCode=1})

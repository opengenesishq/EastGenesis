const {run,success}=require('./harness.cjs')
run(async scene=>{
 for(const [kind,methods] of [
  ['preview',['preparePreview']],
  ['annotations',['listPreviewAnnotations']],
  ['save',['savePreviewAnnotation']],
  ['diff',['getWorkspaceDiff','gitStatus']]
 ])for(const reject of [false,true]){
  const id='aba-'+kind+'-'+(reject?'reject':'resolve')
  await scene({id,language:reject?'en':'zh',width:1300,height:800},[success],async({p,info,check,click,shot,settle,inspect})=>{
    const diff=kind==='diff', note='.preview-annotations textarea'
    const text=async(value)=>{
      await p.waitForSelector(note,{visible:true,timeout:3200})
      await p.$eval(note,(el,txt)=>{
        const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set
        set.call(el,txt)
        el.dispatchEvent(new Event('input',{bubbles:true}))
      },value)
      await settle(5)
    }
    const open=async()=>{
      if(diff){await click('.tool-header');await click('.tool-workspace-diff')}
      else await click('.tool-preview')
      await settle(8)
    }
    await p.evaluate((methods,reject)=>window.tc.defer(methods,reject),methods,reject)
    await open()
    if(kind==='save'){
      await text('First visit note')
      await click('.preview-annotations .browser-annotation-actions button')
    }
    info.sent=await inspect()
    check('first-visit-deferred',info.sent.id==='bookclub'&&info.sent.held>=methods.length&&info.sent.active===(diff?'diff':'preview'),info.sent.held)
    await p.evaluate(()=>window.tc.select('gardening'))
    await settle(10)
    info.other=await inspect()
    const other=info.other
    check('second-workspace',other.id==='gardening')
    check('second-workspace-clears-preview',!other.path&&!other.text&&!other.previewError&&!other.notes.length&&!other.loading)
    check('second-workspace-no-old-file-reads',other.log.previews.every(([id])=>id==='bookclub')&&other.log.annotations.every(([id])=>id==='bookclub'))
    check('no-source-results-in-second-workspace',![other.diff,other.git,other.diffError,other.gitError].some(s=>s?.includes('bookclub')))
    // Return to exactly the same session and file. An active ID or path comparison alone is now insufficient.
    await p.evaluate(()=>{window.tc.resume();window.tc.select('bookclub')})
    await settle(10)
    check('source-restored',(await inspect()).id==='bookclub')
    if(!diff){
      check('return-does-not-reopen-preview',!(await inspect()).path)
      await open()
      await text('Unsaved note on second visit to A')
    }else if((await inspect()).active!=='diff'){
      await open()
    }
    info.returned=await inspect()
    const current=info.returned
    if(diff){
      check('fresh-diff-loaded',current.diff==='SAMPLE DIFF bookclub visit 2'&&current.git==='SAMPLE DIFF bookclub visit 2',
        [current.diff,current.git,current.diffError,current.gitError])
    }else{
      check('fresh-preview-loaded',current.path===success.path&&current.text==='SAMPLE PREVIEW bookclub visit 2'&&
        current.notes.join(',')==='note visit 2'&&!current.previewError,[current.path,current.text,current.notes,current.previewError])
      check('single-request-per-open',current.log.previews.length===2&&current.log.annotations.length===2)
    }
    await p.evaluate(()=>window.tc.release())
    await settle(12)
    const end=await inspect()
    check('old-request-released',end.held===0)
    const keys=['id','active','path','text','previewError','notes','loading','diff','git','diffError','gitError']
    check('late-completion-ignored',keys.every(k=>JSON.stringify(end[k])===JSON.stringify(current[k])),
        keys.filter(k=>JSON.stringify(end[k])!==JSON.stringify(current[k])))
    check('old-content-absent',!await p.evaluate(()=>/visit 1|First visit note|Late (?:preparePreview|savePreviewAnnotation|gitStatus|getWorkspaceDiff)/.test(document.body.innerText)))
    if(!diff)check('return-preserves-new-draft',await p.$eval(note,el=>el.value==='Unsaved note on second visit to A'))
    await shot('settled')
  })
 }
 for(const key of ['preview','diff'])await scene({id:'welcome-'+key,pinned:true,language:'en'},[success],async({p,check,click,inspect,settle})=>{
   if(key==='diff')await click('.tool-header')
   await p.evaluate(()=>window.tc.welcome());await settle(5)
   check('welcome-visible',(await inspect()).showNewSession)
   const selector=key==='preview'?'.tool-preview':'.tool-workspace-diff'
   if(await p.$(selector))await click(selector)
   const {log}=await inspect()
   check('old-card-inactive',!log.opens.length&&!log.previews.length&&!log.diffs.length)
 })
}).catch(e=>{console.error(e);process.exitCode=1})

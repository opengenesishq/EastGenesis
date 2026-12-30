const {withBrowser,openFixture,outdir}=require('./settings-harness.cjs')
const path=require('path'),fs=require('fs')
const pages='general appearance notifications terminal voice profile git models permissions browser routing feedback environment data archived'.split(' ')
const all=[1280,360].flatMap(width=>['zh','en'].flatMap(lang=>['dark','light'].flatMap(theme=>['comfortable','compact'].map(density=>({width,lang,theme,density})))))
const probes=[320,600,779,780,840,1024].flatMap(width=>[{width,lang:'en',theme:'dark',density:'compact'},{width,lang:'zh',theme:'light',density:'comfortable'}])
const sample=()=> {
 const visible=e=>!!(e.getClientRects().length&&e.offsetWidth&&e.offsetHeight)
 const find=(e,sel)=>[...e.querySelectorAll(sel)].filter(visible)
 const sheet=document.querySelector('.desktop-settings'),body=document.querySelector('.settings-pane-content'),pane=document.querySelector('.settings-pane'),tabs=document.querySelector('.settings-tabs')
 const overflow=e=>e.scrollWidth-e.clientWidth
 const rect=e=>{const r=e.getBoundingClientRect();return {l:+r.left.toFixed(2),r:+r.right.toFixed(2),w:+r.width.toFixed(2),h:+r.height.toFixed(2),t:+r.top.toFixed(2),b:+r.bottom.toFixed(2)}}
 const edges=rect(body)
 const fields=find(body,'input,select,textarea').map((e,i)=>{
  const shell=e.closest('.eg-switch,.eg-input')??e,s=getComputedStyle(shell),c=getComputedStyle(e)
  const kind=e.matches('[role="switch"]')?'switch':e.localName==='input'?e.type:e.localName
  const desc=e.getAttribute('aria-describedby'),label=e.getAttribute('aria-label')||e.labels?.[0]?.innerText.trim().split('\n')[0]||e.getAttribute('aria-labelledby')||''
  const box=rect(shell)
  const row=e.closest('.desktop-preference-row'),title=row?.querySelector('.desktop-preference-label'),tr=title&&rect(title)
  const overlap=tr?Math.min(tr.b,box.b)-Math.max(tr.t,box.t)>1&&Math.min(tr.r,box.r)-Math.max(tr.l,box.l)>1:false
  const style={fs:c.fontSize,r:s.borderRadius,pad:s.paddingInlineStart,top:s.paddingTop,bg:s.backgroundColor,border:s.borderTopColor,bw:s.borderTopWidth,color:c.color,scheme:c.colorScheme,appearance:c.appearance}
  const id=e.id||e.className||kind,reference=prop=>s.getPropertyValue('--eg-'+prop).trim()
  function rgba(color){let v=color.trim().replace(/^#/,'');if(v.length===3)v=v.split('').map(d=>d+d).join('');return 'rgb('+v.match(/../g).map(x=>parseInt(x,16)).join(', ')+')'}
  const disabled=e.matches(':disabled')
  return {i,kind,id,label:label.slice(0,56),desc:desc?desc.split(/\s+/).every(x=>!!document.getElementById(x)):true,
   disabled,readonly:!!e.readOnly,role:e.getAttribute('role'),aria:e.getAttribute('aria-checked'),checked:e.checked,
   overlap,box,expectedBg:rgba(reference(disabled?'disabled-bg':e.readOnly?'bg-subtle':'bg-input')),
   expectedBorder:rgba(reference(disabled?'disabled-border':'border-strong')),style}
 })
 const first=body.querySelector('.desktop-preference-row'),rows=find(body,'.desktop-preference-row').map(e=>{const c=rect(e),sw=e.querySelector('.eg-switch'),r=sw&&rect(sw)
  return {box:c,vertical:!!r&&Math.abs((c.t+c.b)-(r.t+r.b))<2,sw:!!sw,enabled:!!sw&&!e.querySelector('input:disabled'),cursor:getComputedStyle(e).cursor}})
 const panels=[sheet,pane,body].map(overflow)
 const search=tabs.clientWidth?tabs.querySelector('.settings-search'):null
 const st=search&&getComputedStyle(search)
 return {heading:document.querySelector('h1')?.innerText,count:fields.length,edges,panels,rows,fields,search:search&&{box:rect(search),font:getComputedStyle(search.querySelector('input')).fontSize,pad:st.paddingLeft,radius:st.borderRadius,border:st.borderTopColor,bg:st.backgroundColor},
  nestedScroll:find(body,'.desktop-shortcut-settings').map(e=>[getComputedStyle(e).overflowY,e.scrollHeight-e.clientHeight]),
  legacyArrow:find(body,'.eg-select-arrow').length,visibleTabs:!!tabs.clientWidth,
  slots:[...body.querySelectorAll('.desktop-preference-card')].map(e=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).borderTopWidth])}
}
async function matrix(b,variant){
 const {page,show,frame,observations}=await openFixture(b,variant)
 const tests=[],failures=[],unnamed=[],origin=[]
 let checks=0,total=0
 const check=(ok,desc)=>{checks++;if(!ok)failures.push(desc)}
 await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
 for(const state of (process.env.SMOKE?[all[0],all[15],probes[0],probes[6]]:[...all,...probes])) for(const tab of pages){
  const {width,lang,density,theme}=state,tag=[tab,width,lang,density,theme].join('-'),expected=density==='compact'?28:32
  try{
   await show({...state,tab})
   await page.evaluate(()=>{for(const el of document.querySelectorAll('.settings-pane details'))el.open=true})
   await page.mouse.move(1,1);await frame()
   const m=await page.evaluate(sample);tests.push({tab,...state,...m})
   check(m.count>0&&m.heading,tag+' no controls')
   check(m.panels.every(v=>v<=1),tag+' overflow '+m.panels)
   check(m.legacyArrow===0,tag+' duplicated select arrow')
   check(m.visibleTabs===(width>=780),tag+' directory state')
   if(m.search)check(m.search.box.h===expected&&m.search.radius==='8px'&&m.search.font==='13px'&&m.search.pad==='0px',tag+' search '+JSON.stringify(m.search))
   if(m.nestedScroll.length)check(m.nestedScroll.every(([o,d])=>d<1&&o!=='auto'),tag+' nested shortcut scroll')
   m.slots.forEach(([bg,border])=>check(bg==='rgba(0, 0, 0, 0)'&&border==='0px',tag+' nested preference frame'))
   for(const row of m.rows)if(row.sw)check(row.vertical&&row.box.h>=expected+16&&row.cursor===(row.enabled?'pointer':'not-allowed'),tag+' switch hit region '+JSON.stringify(row))
   for(const f of m.fields){
    total++
    const {box:r,style:s,kind}=f,k=tag+'#'+f.i+':'+kind+' '+f.id
    check(!f.overlap&&r.w>1&&r.l>=m.edges.l-1&&r.r<=m.edges.r+1,k+' bounds '+[r.l,r.r,r.w,f.overlap,m.edges.l,m.edges.r])
    check(f.desc,k+' description')
    if(!f.label)unnamed.push(k);check(!!f.label,k+' associated label')
    if(!['range','color','switch'].includes(kind))check(s.scheme===theme,k+' scheme '+s.scheme)
    if(kind==='switch'){
     check(r.w===32&&r.h===18&&f.aria===String(f.checked),k+' track '+[r.w,r.h,f.aria,f.checked])
     check(!!f.label,k+' label')
    }else if(['radio','checkbox'].includes(kind)){
     check(r.w===16&&r.h===16,k+' choice '+[r.w,r.h])
    }else if(['color','range'].includes(kind)){
     check(r.h===expected,k+' native height '+r.h)
    }else{
     check(kind==='textarea'?r.h>=expected:r.h===expected,k+' height '+r.h)
     check(s.fs==='13px'&&s.r==='8px'&&s.bw==='1px'&&s.pad==='12px',k+' metrics '+[s.fs,s.r,s.bw,s.pad])
     check(s.bg===f.expectedBg&&s.border===f.expectedBorder,k+' skin '+[s.bg,s.border,f.expectedBg,f.expectedBorder])
     if(kind==='select')check(s.appearance==='auto',k+' native select arrow '+s.appearance)
     if(f.disabled)check(s.bg===f.expectedBg,k+' disabled')
    }
   }
  }catch(e){failures.push(tag+' '+e.message)}
 }
 check(!observations.errors.length,'console '+JSON.stringify(observations.errors.slice(0,2)))
 check(!observations.requests.length,'requests')
 check(!observations.disallowed.length,'blocked IPC')
 const summary={pages,states:tests.length,controls:total,checks,failures:failures.length,errors:observations.errors.length,requests:observations.requests.length,disallowed:observations.disallowed.length,unnamed:unnamed.length}
 fs.writeFileSync(path.join(outdir,'settings-matrix.json'),JSON.stringify({summary,observations,failures,unnamed,tests}))
 console.log(JSON.stringify(summary),JSON.stringify(failures.slice(0,32)),JSON.stringify(unnamed.slice(0,12)))
 if(failures.length)process.exitCode=1
 await page.close()
}
withBrowser(b=>matrix(b,process.argv[2]||'after')).catch(e=>{console.error(e);process.exitCode=1})


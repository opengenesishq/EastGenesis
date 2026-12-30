'use strict'
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), assert=require('node:assert/strict')
const project=path.resolve(process.argv[3]||process.cwd()), current=process.argv[2]==='after'
assert.ok(['before','after'].includes(process.argv[2]),'Use before or after and specify a fresh target')
const target=path.resolve(process.argv[4]||path.join(__dirname,process.argv[2]))
const req=require('node:module').createRequire(path.join(project,'package.json'))
const sha=buf=>crypto.createHash('sha256').update(buf).digest('hex')
const report={stage:process.argv[2],scope:'原生 React 控件，离线合成表单，无 Electron 或 IPC。',checks:[],cases:[],errors:[],network:[],warnings:[]}
fs.mkdirSync(target)
async function run(){
 const built=await req('esbuild').build({
   absWorkingDir:project, stdin:{loader:'tsx',contents:fs.readFileSync(path.join(__dirname,'fixture.tsx'),'utf8'),resolveDir:project},
   bundle:true,jsx:'automatic',platform:'browser',write:false,metafile:true,
   define:{'process.env.NODE_ENV':'"development"'},outfile:'form.js'
 })
 report.sources=Object.keys(built.metafile.inputs).filter(file=>file.startsWith('src/')).sort()
   .map(file=>({file,sha256:sha(fs.readFileSync(path.join(project,file)))}))
 const browser=await req('puppeteer-core').launch({channel:'chrome',headless:true,args:[
   '--disable-background-networking','--no-first-run','--disable-default-apps','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND'
 ]})
 try{
  report.browser=await browser.version()
  const page=await browser.newPage()
  page.setDefaultTimeout(4000)
  page.on('pageerror',e=>report.errors.push(e.message))
  page.on('console',m=>{if(['error','warning','warn'].includes(m.type()))report.warnings.push(m.text())})
  page.on('request',r=>{if(/^https?:/i.test(r.url()))report.network.push(r.resourceType())})
  await page.setOfflineMode(true)
  await page.setContent('<!doctype html><html lang="zh"><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>')
  await page.addStyleTag({content:built.outputFiles.find(o=>o.path.endsWith('.css')).text})
  await page.addScriptTag({content:built.outputFiles.find(o=>o.path.endsWith('.js')).text})
  const settle=()=>page.evaluate(async()=>{
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    for(const a of document.getAnimations())if(a instanceof CSSTransition)a.finish()
  })
  const verify=(label,pass,detail)=>{report.checks.push({label,pass:!!pass,detail});if(!pass)console.log('FAILED',label,JSON.stringify(detail)?.slice(0,400))}
  const matches=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  const screenshot=async(file)=>{
    await settle()
    const rect=await page.evaluate(()=>{
      const box=document.getElementById('surface').getBoundingClientRect()
      return {x:0,y:0,width:innerWidth,height:Math.ceil(box.bottom+scrollY+20)}
    })
    await page.screenshot({path:path.join(target,file+'.png'),clip:rect,captureBeyondViewport:true})
    return {file:file+'.png',...rect}
  }
  const measure=async()=>page.evaluate(()=>{
    const q=id=>document.getElementById(id)
    const ids=['name','bare','number','native','notes','readonly','invalid','mainSwitch','sound','locked','check','bareCheck','radio','bareRadio','suffix','placeholder','empty','sizeOne','multi','code','hidden','childInput','childSelect','childArea','childSwitch','childCheck','childRadio','invalidArea','invalidNative']
    const one=(id)=>{
      const el=q(id),box=el.closest('.eg-input, .eg-switch')&&id!=='suffix'?el.closest('.eg-input, .eg-switch'):el
      const b=box.getBoundingClientRect(),input=el.getBoundingClientRect(),c=getComputedStyle(box),s=getComputedStyle(el)
      const thumb=box.querySelector('i')?.getBoundingClientRect()
      const contains=(x,y)=>el.contains(document.elementFromPoint(x,y))
      let w=0,h=0
      for(let x=b.left+.5;x<b.right;x+=1)if(contains(x,b.y+b.height/2))w++
      for(let y=b.top+.5;y<b.bottom;y+=1)if(contains(b.x+b.width/2,y))h++
      return {width:b.width,height:b.height,w:input.width,h:input.height,hit:[w,h],
        thumb:thumb?[thumb.width,thumb.height,thumb.left-b.left]:undefined,
        type:el.type,role:el.getAttribute('role'),value:el.value,invalid:el.getAttribute('aria-invalid'),
        label:!!(el.getAttribute('aria-label')||el.labels?.length),required:!!el.required,disabled:el.matches(':disabled'),
        checked:el.checked,readOnly:el.readOnly,display:c.display,cursor:c.cursor,radius:c.borderTopLeftRadius,
        fg:c.color,bg:c.backgroundColor,border:c.borderTopColor,font:s.fontSize,family:s.fontFamily,scheme:s.colorScheme,
        appearance:s.appearance,padding:[s.paddingLeft,s.paddingRight],overflow:[box.scrollWidth-box.clientWidth],
        selected:el.selectedOptions?[...el.selectedOptions].map(o=>o.value):undefined,
        options:el.options?[...el.options].map(o=>[o.value,o.disabled]):undefined}
    }
    const shell=q('name').parentElement.getBoundingClientRect(),prefix=q('name').nextElementSibling.getBoundingClientRect()
    const target=q('suffix'),tier=target.parentElement,b=target.getBoundingClientRect()
    const suffix={hit:target.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)),
      overflow:getComputedStyle(tier).overflow,inside:b.right<=shell.right&&b.x>=shell.x&&prefix.x>=shell.x}
    const form=q('testForm')
    return {
      width:innerWidth,overflow:Math.max(document.documentElement.scrollWidth-innerWidth,form.scrollWidth-form.clientWidth),
      fields:Object.fromEntries(ids.map(id=>[id,one(id)])),suffix,
      mark:form.querySelector('.eg-req').textContent+' '+getComputedStyle(form.querySelector('.eg-req'),'::after').content.replace(/"/g,'').trim(),
      labels:[...form.querySelectorAll('label[for]')].every(l=>l.control!==null)&&!form.querySelector('label label'),
      validRefs:Object.entries(window.refs).every(([id,r])=>r.current===q(id)&&r.current.form===form),
      nativeDOM:!!(q('bare').closest('.eg-field')===q('bare').parentElement&&q('bareCheck').parentElement.tagName==='LABEL'&&q('bareRadio').parentElement.tagName==='LABEL'&&q('native').parentElement.className==='eg-field'),
      errorLinked:q('invalid').required&&q('invalid').getAttribute('aria-invalid')==='true'&&q(q('invalid').getAttribute('aria-describedby'))?.getAttribute('role')==='alert'
    }
  })
  const refs=['name','bare','number','native','notes','mainSwitch','check','bareCheck','radio','bareRadio','suffix']
  const focusStates=()=>page.evaluate(ids=>{
    const read=el=>{
      void getComputedStyle(el).color
      for(const a of el.getAnimations())if(a instanceof CSSTransition)a.finish()
      const c=getComputedStyle(el)
      return {shadow:c.boxShadow,outline:c.outlineStyle,outlineWidth:c.outlineWidth}
    }
    const results={}
    for(const id of ids){
      const e=document.getElementById(id),box=e.closest('.eg-input,.eg-switch')||e
      e.focus({preventScroll:true})
      results[id]={focus:e===document.activeElement,visible:e.matches(':focus-visible'),control:read(e),shell:read(box)}
    }
    document.activeElement.blur()
    return results
  },refs)
  for(const lang of ['zh','en'])for(const theme of ['light','dark'])for(const density of ['comfortable','compact']){
    const mode={lang,theme,density},name=[lang,theme,density].join('-'),height=density==='comfortable'?32:28
    const out={mode,name,images:[]}
    report.cases.push(out)
    const check=(label,pass,detail)=>verify(name+' · '+label,pass,detail)
    await page.setViewport({width:820,height:760})
    await page.mouse.move(1,1)
    await page.evaluate((mode,current)=>{window.scrollTo(0,0);window.mount(mode,current)},mode,current)
    await page.waitForSelector('.form-preview[data-theme='+theme+'][data-density='+density+'] #name')
    await settle()
    const base=out.base=await measure(),f=base.fields,keys=['name','bare','number','native','sizeOne','placeholder','readonly','invalid']
    const single=keys.map(id=>f[id])
    const texts=single.concat(f.notes,f.code,f.invalidArea,f.invalidNative)
    const options=['check','bareCheck','radio','bareRadio']
    check('真实节点、原生标签、必填提示与 ref 关联',base.validRefs&&base.nativeDOM&&base.labels&&base.errorLinked&&Object.entries(f).every(([id,v])=>id==='hidden'||v.label))
    check('原生复选和单选尺寸及类型',options.every(id=>f[id].width===16&&f[id].height===16&&f[id].type===(id.toLowerCase().includes('radio')?'radio':'checkbox')))
    check('多行输入和原生多选保留自身高度',f.multi.height>height&&f.notes.height>height&&matches(f.multi.selected,['a','c'])&&f.code.family!==f.notes.family)
    check('按系统密度和语言切换，宽版不横向溢出',base.overflow===0&&base.suffix.inside)
    if(current){
      check('单行高、圆角、字阶和内边距',single.every(x=>x.height===height)&&texts.every(x=>x.radius==='8px'&&x.font==='13px')&&['bare','native','number','notes'].every(id=>matches(f[id].padding,['12px','12px'])))
      check('两种选择框同背景边框和原生箭头',f.native.appearance==='auto'&&f.number.appearance==='auto'&&['bare','native','number','notes'].every(id=>f[id].border===f.name.border&&f[id].bg===f.name.bg))
      check('原生部件跟随最近主题',texts.concat(options.map(id=>f[id])).every(v=>v.scheme===theme))
      check('隐藏字段无空壳，文本和下拉错误态一致',f.hidden.height===0&&f.invalidNative.invalid==='true'&&f.invalidArea.invalid==='true'&&f.invalid.border!==f.name.border&&f.invalidArea.border===f.invalid.border&&f.invalidNative.border===f.invalid.border)
      check('32 × 18 开关整轨命中、14 px 滑块', ['mainSwitch','sound','locked','childSwitch'].every(id=>{const o=f[id];return o.width===32&&o.height===18&&matches(o.hit,[32,18])&&matches(o.thumb,[14,14,o.checked?16:2])&&o.role==='switch'&&o.type==='checkbox'}))
      check('数值零、禁用项、空字符串和占位项',f.number.value==='0'&&f.number.options[2][1]&&f.empty.options.filter(o=>o[0]==='').length===1&&f.placeholder.value===''&&f.placeholder.options[0][1])
    }
    out.images.push(await screenshot(name+'-desktop'))
    await page.setViewport({width:360,height:1600});await settle()
    out.narrow=await measure()
    check('360 px 实际渲染和后缀边界',out.narrow.overflow===0&&out.narrow.suffix.inside)
    if(current)check('360 px 后缀按钮可点且焦点不裁切',out.narrow.suffix.hit&&out.narrow.suffix.overflow==='visible')
    out.images.push(await screenshot(name+'-narrow'))
    await page.setViewport({width:820,height:760})
    await page.evaluate(()=>window.scrollTo(0,0));await settle()
    if(current){
      out.nested=await page.evaluate(lang=>{
        const node=document.getElementById('invalid').closest('.eg-field')
        node.lang=lang==='zh'?'en-US':'zh-CN'
        const mark=node.querySelector('.eg-req')
        const result=mark.textContent+' '+getComputedStyle(mark,'::after').content.replace(/"/g,'').trim()
        node.removeAttribute('lang')
        return result
      },lang)
      const expected=lang==='zh'?'* 必填':'* Required'
      check('必填由最近语言决定且保留真实 required',base.mark===expected&&out.narrow.mark===expected&&out.nested===(lang==='zh'?'* Required':'* 必填')&&f.invalid.required&&base.errorLinked,[base.mark,out.nested])
    }
    await page.keyboard.press('Shift')
    out.focus=await focusStates()
    check('11 项通过真实 DOM 聚焦',refs.every(id=>out.focus[id].focus&&out.focus[id].visible))
    if(current){
      check('复选单选键盘外描边，输入和开关单焦点环',
        options.every(id=>out.focus[id].control.outline==='solid'&&out.focus[id].control.outlineWidth==='2px')&&
        ['name','bare','number','native','notes','mainSwitch'].every(id=>out.focus[id].shell.shadow.includes(' 4px'))&&
        out.focus.suffix.shell.shadow==='none'&&out.focus.suffix.control.shadow.includes(' 4px'))
    }
    await page.focus('#name');await page.keyboard.press('Tab');await settle()
    const active=()=>page.evaluate(()=>document.activeElement.id)
    check('Tab 进入后缀按钮',await active()==='suffix')
    out.images.push(await screenshot(name+'-focus'))
    await page.keyboard.press('Enter')
    out.keyTarget=await active()
    await page.click('#suffix');await settle()
    out.suffixEvent={active:await active(),trace:await page.evaluate(()=>window.trace)}
    if(current)check('后缀按钮支持 Enter 和点击，外层不抢焦点',out.keyTarget==='suffix'&&out.suffixEvent.active==='suffix'&&out.suffixEvent.trace.length===2&&out.suffixEvent.trace.every(a=>a[0]==='suffix'))
    await page.click('.affix--prefix')
    check('前缀留白点击聚焦输入框',await active()==='name')
    await page.focus('#readonly');await page.keyboard.type('more')
    check('原生只读保留原值',await page.$eval('#readonly',e=>e.value==='EastGenesis'&&e.readOnly))
    await page.focus('#number');await page.keyboard.press('ArrowDown')
    await page.focus('#native');await page.keyboard.press('ArrowDown')
    out.selection=await page.evaluate(()=>({number:document.getElementById('number').value,native:document.getElementById('native').value,trace:window.trace.slice()}))
    check('原生下拉跳过禁用项，事件仍为原生对象',out.selection.native==='custom'&&out.selection.trace.some(e=>matches(e,['native','custom','change',true])))
    if(current)check('数字下拉跳过禁用项且保持原始 number',out.selection.number==='2'&&out.selection.trace.some(e=>matches(e,['number',2,'number'])))
    await page.click('#bareCheck + span')
    await page.focus('#radio');await page.keyboard.press('ArrowRight')
    await page.focus('#check');await page.keyboard.press('Space')
    out.choices=await page.$$eval('#check,#bareCheck,#radio,#bareRadio',ns=>ns.map(n=>n.checked))
    check('复选标签和空格、单选方向键互斥',matches(out.choices,[false,true,false,true]),out.choices)
    const linked=async()=>page.evaluate(()=>{
      const q=id=>document.getElementById(id)
      const state=id=>{
        const e=q(id),wrapper=e.closest('.eg-input,.eg-switch')||e,c=getComputedStyle(wrapper)
        const thumb=wrapper.querySelector('i')
        return {disabled:e.matches(':disabled'),checked:e.checked,visuallyOn:wrapper.classList.contains('eg-on'),
          offset:thumb?thumb.getBoundingClientRect().x-wrapper.getBoundingClientRect().x:null,
          cursor:c.cursor,opacity:c.opacity,background:c.backgroundColor}
      }
      const ids=['mainSwitch','sound','locked','childSwitch','childInput','childSelect','childArea','childCheck','childRadio']
      return {fields:Object.fromEntries(ids.map(id=>[id,state(id)])),actions:window.trace.filter(e=>['main','sound','child','locked'].includes(e[0]))}
    })
    await page.click('#sound')
    await page.focus('#mainSwitch');await page.keyboard.press('Space');await settle()
    await page.click('#sound')
    await page.click('#locked')
    await page.click('#childSwitch')
    await settle()
    const off=out.off=await linked()
    const disabled=Object.entries(off.fields).filter(([id])=>id!=='mainSwitch')
    check('禁用联动屏蔽点击与回调',disabled.every(([,x])=>x.disabled)&&off.fields.sound.checked&&matches(off.actions,[['sound',true,'boolean'],['main',false,'boolean']]),off.actions)
    if(current)check('fieldset 联动禁用同步视觉和指针',off.fields.childInput.background===off.fields.childSelect.background&&off.fields.childInput.cursor==='not-allowed'&&off.fields.childSwitch.opacity==='0.6'&&off.fields.childSwitch.cursor==='not-allowed'&&off.fields.childSwitch.offset===16)
    await page.evaluate(()=>document.getElementById('testForm').reset())
    await settle()
    out.reset=await linked()
    check('表单重置恢复非受控开关，受控开关保持调用方状态',!out.reset.fields.mainSwitch.checked&&!out.reset.fields.mainSwitch.visuallyOn&&!out.reset.fields.sound.checked&&!out.reset.fields.sound.visuallyOn&&matches(out.reset.actions,off.actions))
    await page.click('#mainSwitch')
    await page.click('#childSwitch')
    await settle()
    out.on=await linked()
    check('恢复联动后开关整轨可点，禁用项仍不可点',!out.on.fields.sound.disabled&&!out.on.fields.childSwitch.disabled&&out.on.fields.locked.disabled&&out.on.fields.mainSwitch.checked)
    if(current)check('恢复后旧宿主开关正确触发一次',!out.on.fields.childSwitch.checked&&matches(out.on.actions.slice(2),[['main',true,'boolean'],['child',false,'boolean']]))
    await page.focus('#placeholder');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowUp')
    await page.focus('#empty');await page.keyboard.press('ArrowDown')
    out.typed=await page.evaluate(()=>({value:document.getElementById('placeholder').value,empty:document.getElementById('empty').selectedOptions[0]?.textContent,
      trace:window.trace.filter(e=>['placeholder','empty'].includes(e[0])),attempts:window.attempts}))
    if(current)check('占位项无法误提交，空字符串选项可选',out.typed.value==='ok'&&out.typed.empty==='No preference'&&matches(out.typed.trace,[['placeholder','ok','string'],['empty','','string']]),out.typed)
    check('表单未提交',out.typed.attempts.length===0)
    console.log('captured',name)
  }
  const client=await page.createCDPSession()
  await client.send('Emulation.setEmulatedMedia',{features:[{name:'forced-colors',value:'active'},{name:'prefers-reduced-motion',value:'reduce'}]})
  await settle()
  await page.keyboard.press('Shift')
  report.forced={focus:await focusStates()}
  report.forced.media=await page.evaluate(()=>({
    forced:matchMedia('(forced-colors: active)').matches,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,
    transition:getComputedStyle(document.querySelector('.eg-switch i')).transitionDuration,
    switchColor:getComputedStyle(document.querySelector('#mainSwitch').parentElement).backgroundColor,
    thumbColor:getComputedStyle(document.querySelector('#mainSwitch+i')).backgroundColor
  }))
  if(current){
    verify('系统强制配色下开关及表单聚焦轮廓保留',['name','bare','number','native','notes','mainSwitch'].every(id=>report.forced.focus[id].shell.outline==='solid'&&report.forced.focus[id].shell.outlineWidth==='2px')&&report.forced.media.switchColor!==report.forced.media.thumbColor)
    verify('减少动态效果时停用开关过渡',report.forced.media.forced&&report.forced.media.reduced&&report.forced.media.transition==='0s',report.forced.media)
  }
  await client.detach()
  verify('离线无页面错误、警告、网络请求',!(report.network.length||report.errors.length||report.warnings.length),{network:report.network,warnings:report.warnings,errors:report.errors})
  report.total=report.checks.length
  report.passed=report.checks.filter(c=>c.pass).length
  if(report.passed!==report.total)process.exitCode=1
  console.log('Total',report.total,'passed',report.passed)
 }finally{
  await browser.close()
  fs.writeFileSync(path.join(target,'report.json'),JSON.stringify(report,null,2)+'\n')
 }
}
run().catch(e=>{console.error(e);process.exitCode=2})


'use strict'
const fs=require('node:fs'),path=require('node:path')
const {withBrowser,openFixture,outdir}=require('./settings-harness.cjs')
const report={scope:'Local first-run editor, 31 built-in quick + advanced presets, no save or live data',checks:[],states:[]}
const save=()=>fs.writeFileSync(path.join(outdir,'report.json'),JSON.stringify(report,null,2))
const check=(name,pass,data)=>{report.checks.push({name,pass:!!pass,observed:data});if(!pass)console.log('FAIL',name,JSON.stringify(data).slice(0,520))}
withBrowser(async browser=>{
 const {page:p,frame,capture,observations}=await openFixture(browser,'test')
 report.observations=observations
 const click=async sel=>{await p.click(sel);await frame()}
 const set=async(sel,text)=>{await p.focus(sel);await p.keyboard.down('Control');await p.keyboard.press('a');await p.keyboard.up('Control');await p.keyboard.press('Backspace');if(text)await p.keyboard.type(text);await frame()}
 const read=sel=>p.$eval(sel,e=>e.value)
 const change=async lang=>{await p.evaluate(l=>window.setLanguage(l),lang);await frame()}
 const initial='.first-launch-onboarding-cta', name='[data-provider-quick-field=name]', editName='[data-provider-field=name]'
 const catalog='.provider-preset-catalog', chosen='.provider-simple-selection strong', advanced='[data-provider-quick-action=advanced]'
 const start=async(width,lang)=>{
   await p.setViewport({width,height:750})
   await p.evaluate(lang=>window.renderDemo({surface:'onboarding',theme:lang==='zh'?'light':'dark',lang,density:lang==='zh'?'comfortable':'compact'}),lang);await frame()
   await click(initial)
 }
 const inspect=async(id,scope,lang)=>{
   const state=await p.$eval(scope,e=>{
    const children=[e,...e.querySelectorAll('*')]
    const text=[e.textContent,...children.flatMap(x=>['aria-label','title','placeholder'].map(k=>x.getAttribute(k)||''))].join(' ')
    const clips=children.filter(el=>el.clientWidth>1&&!el.matches('input,textarea,select,option,svg,svg *')&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className||el.nodeName,el.scrollWidth-el.clientWidth]).slice(0,12)
    return {chinese:text.match(/[\u4e00-\u9fff]+/g)||[],count:e.querySelectorAll('.provider-preset-choice, .provider-preset-card').length,
       bodyOverflow:document.documentElement.scrollWidth-innerWidth,rootOverflow:e.scrollWidth-e.clientWidth,clips}
   })
   report.states.push({id,...state})
   check(id+'/language',lang==='zh'?state.chinese.length>0:!state.chinese.length,state.chinese.slice(0,14))
   check(id+'/no-clipping',!state.clips?.length&&state.bodyOverflow<2&&state.rootOverflow<2,[state.bodyOverflow,state.rootOverflow,state.clips])
   if(scope===catalog)check(id+'/all-presets',state.count===31,state.count)
 }
 for(const width of [360,1280])for(const lang of ['en','zh']){
   const id=width+'-'+lang,other=lang==='en'?'zh':'en'
   const relay=lang==='en'?'EastGenesis Relay':'EastGenesis 中转站'
   await start(width,lang)
   await inspect(id+'-quick',catalog,lang)
   await set('.provider-preset-search',lang==='en'?'中转站':'EastGenesis Relay')
   check(id+'-bilingual-search',!!await p.$('[data-provider-preset="caogen-relay"]'),true)
   await click('[data-provider-preset="caogen-relay"]')
   check(id+'-initial-label',await p.$eval(chosen,e=>e.textContent)===relay,await p.$eval(chosen,e=>e.textContent))
   await click('[data-provider-quick-connection-details] summary')
   check(id+'-default-name',await read(name)===relay,await read(name))
   await change(other)
   check(id+'-default-follows-switch',await read(name)!==relay,await read(name))
   await change(lang)
   await inspect(id+'-chosen','[data-provider-quick-setup]',lang)
   await set(name,'Demo')
   const url='https://local.invalid/v1',addr='[data-provider-quick-field=base-url]'
   await set(addr,url)
   await click('.provider-simple-selection button')
   await click('[data-provider-preset="caogen-relay"]')
   check(id+'-reselect-keeps-draft',await read(name)==='Demo'&&await read(addr)===url,[await read(name),await read(addr)])
   await change(other)
   check(id+'-edited-name-unchanged',await read(name)==='Demo',await read(name))
   await change(lang)
   await click(advanced)
   await inspect(id+'-advanced',catalog,lang)
   await inspect(id+'-advanced-form','[data-provider-editor=form]',lang)
   await capture(id+'-advanced')
   check(id+'-carried-to-advanced',await read(editName)==='Demo',await read(editName))
   await click('.provider-preset-card:nth-child(7) button')
   check(id+'-new-template-preserves-name',await read(editName)==='Demo',await read(editName))
   await inspect(id+'-hint','.provider-editor > .notice-info',lang)
   await change(other)
   await inspect(id+'-hint-other','.provider-editor > .notice-info',other)
   await start(width,lang)
   await click('[data-provider-preset="caogen-relay"]');await click(advanced)
   check(id+'-default-carried',await read(editName)===relay,await read(editName))
   await click('.provider-preset-card:nth-child(2) button')
   check(id+'-fresh-name',await read(editName)==='OpenAI',await read(editName))
   save();console.log('done',id)
 }
 const disallowed=await p.evaluate(()=>window.disallowed)
 check('no-ipc',!disallowed.length,disallowed)
 check('no-network',!observations.requests.length,observations.requests)
 check('clean-console',!observations.errors.length,observations.errors)
 report.summary={checks:report.checks.length,failed:report.checks.filter(c=>!c.pass).length,states:report.states.length}
 save();console.log(report.summary);if(report.summary.failed)process.exitCode=1
}).catch(e=>{report.error=String(e?.stack||e).slice(0,1500);save();console.error(report.error);process.exitCode=2})

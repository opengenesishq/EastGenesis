'use strict'
// Adapted from the seed1 callback exercise. Run the actual TSX against
// in-memory hooks, effects, local IPC, timers and focus events. No DOM or UI.
const assert=require('node:assert/strict')
const {join}=require('node:path')
const {readFileSync}=require('node:fs')
const {compileFunction}=require('node:vm')
const ts=require('typescript')
const next=()=>new Promise(resolve=>setImmediate(resolve))
function compile(fileName){
  const body=readFileSync(join(__dirname,'..',fileName),'utf8')
  const {diagnostics,outputText}=ts.transpileModule(body,{fileName,reportDiagnostics:true,compilerOptions:{
    jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}})
  assert.deepEqual(diagnostics,[])
  return compileFunction(outputText,['exports','require','window','Date','document','performance'])
}
const types=compile('src/shared/desktop-assist-types.ts')
const panel=compile('src/renderer/src/components/desktop-assist/DesktopAssistPanel.tsx')
const el=(type,props)=>({type,props})
const jsx={jsx:el,jsxs:el,Fragment:'fragment'}
const labels=new Proxy({},{get:(_,k)=>String(k)})
const changed=(old,deps)=>!old||deps.length!==old.deps.length||deps.some((v,i)=>!Object.is(v,old.deps[i]))
async function fixture(language,seed='composer text'){
  let slot=0,list=0,revision=0,delay=0,steady=0,tree,closeCount=0,dirty=false,serial=0,polls=0
  const cells=[],effects=[],timers=new Map(),observed=[],sent=[],takeovers=[],released=[],selected=[]
  const hand='manual private text',step='one action only'
  const clock={now:()=>1800000000000+delay}
  const shared={}
  types(shared,()=>assert.fail('unexpected dependency'),{},clock)
  const target=()=>({key:'target-'+list,title:'Sample window',app:'Trial'})
  const view=()=>({target:target(),width:100,height:60,capturedAt:clock.now(),revision:'v'+(++revision),
    controls:[{ref:'1',role:'CheckBox',label:'Title',actions:['toggle'],rect:{x:1,y:1,width:15,height:15}}]})
  const flags={}
  const api={
    listDesktopTargets:async()=>{list++;if(flags.badList)throw Error('List denied');return [target()]},
    observeDesktopTarget:async key=>{
      observed.push(key)
      if(flags.bad)throw Error('桌面协作已停止。')
      assert.equal(key,target().key)
      return view()
    },
    pollDesktopTarget:async()=>{
      polls++
      if(flags.pollFailed)throw Error('Cannot follow')
      return {...view(),previewStartedAt:1800000000000,changes:{items:[],gone:0}}
    },
    reviewPracticeStep:async ({mode,goal})=>{
      if(flags.badStep)throw Error('Revoked')
      return {view:view(),mode,goal,instruction:step}
    },
    releaseDesktopTarget:async key=>released.push(key),
    takeOverDesktop:async id=>takeovers.push(id),
    startDesktopAssist:async req=>{
      sent.push(req)
      if(flags.delaySend)await new Promise(resolve=>{flags.finish=resolve})
      if(flags.sync)return 'submitted'
      throw Error('Test rejection')
    }
  }
  const state={settings:{language,guiAutomationEnabled:true,sandboxMode:'host'},
    providers:[{id:'local',name:'Fixture',ready:true,models:['demo'],baseUrl:'http://127.0.0.1'}],
    syncSession:async()=>{if(flags.sync==='throw')throw Error('Sync failed');return flags.sync==='ok'},
    selectSession:id=>selected.push(id)}
  const react={
    useState(initial){
      const i=slot++
      if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial
      return [cells[i],v=>{
        const value=typeof v==='function'?v(cells[i]):v
        if(!Object.is(value,cells[i]))dirty=true
        cells[i]=value
      }]
    },
    useMemo(fn,deps){
      const i=slot++
      if(changed(cells[i],deps))cells[i]={deps,value:fn()}
      return cells[i].value
    },
    useRef(initial){const i=slot++;if(!(i in cells))cells[i]={current:initial};return cells[i]},
    useEffect(fn,deps){
      const i=slot++,old=cells[i]
      if(changed(old,deps))effects.push(()=>{old?.cleanup?.();cells[i]={deps,cleanup:fn()}})
    },
    useId(){return 'fake-id'}
  }
  react.useLayoutEffect=react.useEffect
  const simulatedWindow=Object.assign(new EventTarget(),{
    agentDesk:api,
    setTimeout(callback,ms){timers.set(++serial,{callback,at:steady+ms});return serial},
    clearTimeout(id){timers.delete(id)}
  })
  const simulatedDocument=Object.assign(new EventTarget(),{
    hidden:false,hasFocus:()=>false,querySelector:()=>null
  })
  const dependencies={'react/jsx-runtime':jsx,'react':react,
    '../../store':{useStore:Object.assign(pick=>pick(state),{getState:()=>state})},
    '../../hooks/use-focus-trap':{isTopFocusLayer:()=>false},
    '../../../../shared/desktop-assist-types':shared,'../../../../shared/types':{AUTO_MODEL:'AUTO'},
    './local-voice':{localVoiceAdapter:()=>undefined},'./LocalChecklist':labels,'./PracticeReviewCard':labels,
    './SharedControls':labels,'../VoiceDraftInput':labels,'lucide-react':labels,'../../design-system':labels}
  const result={}
  panel(result,k=>{assert(Object.hasOwn(dependencies,k),k);return dependencies[k]},
    simulatedWindow,clock,simulatedDocument,{now:()=>steady})
  function render(){
    let passes=0
    do{
      assert(++passes<12,'effects did not settle')
      dirty=false
      slot=0
      tree=result.default({seed,close:()=>closeCount++})
      for(const effect of effects.splice(0))effect()
    }while(dirty)
  }
  function* walk(v){
    if(Array.isArray(v)){for(const child of v)yield* walk(child);return}
    if(!v || !v.props)return
    yield v
    yield* walk(v.props.children)
    yield* walk(v.props.footer)
  }
  const find=fn=>[...walk(tree)].find(fn)?.props
  const one=(key,v)=>find(n=>key in n.props && (v===undefined||n.props[key]===v))
  const control=k=>one('data-assist-'+k)
  const refresh=()=>find(n=>n.type==='EGButton' && n.props.icon?.type==='RefreshCw')
  const activate=async n=>{assert(n && !n.disabled);n.onClick({detail:1});await next();render()}
  const update=(n,value)=>{assert(n && !n.disabled);n.onChange({target:{value,checked:value}});render()}
  const choose=()=>activate(one('data-desktop-target'))
  const select=async()=>{if(!one('data-desktop-target'))await activate(refresh());await choose()}
  const stepReview=async()=>{
    await activate(one('data-assist-mode','local'))
    find(n=>n.type==='LocalChecklist').consume()
    render()
    find(n=>n.type==='LocalChecklist').reviewStep({mode:'assist',goal:'on'})
    await next()
    render()
  }
  const advance=async(ms,event,monotonic=ms)=>{
    delay+=ms
    steady+=monotonic
    if(event==='visibilitychange')simulatedDocument.dispatchEvent(new Event(event))
    else if(event)simulatedWindow.dispatchEvent(new Event(event))
    else for(const [id,{at,callback}] of [...timers]){
      if(steady>=at&&timers.delete(id))callback()
    }
    await next()
    if(dirty)render()
  }
  const expire=()=>{delay=120000;render()}
  const resume=()=>{delay=0;render()}
  const text=v=>Array.isArray(v)?v.map(text).join(''):v?.props?text(v.props.children):typeof v==='string'?v:''
  const header=()=>text(control('recover')?.children)
  const filter=()=>find(n=>n.type==='EGInput' && n.props.type==='search')
  render()
  await next()
  render()
  return {activate,update,select,choose,one,control,find,refresh,stepReview,expire,resume,flags,filter,advance,
    state:()=>({list,observed,sent,closeCount,polls,takeovers,selected,released}),hand,step,render,header,text,seed}
}
async function assess(language) {
  const rows=[]
  const check=(name,v)=>rows.push({name,ok:Boolean(v)})
  const clean=f=>!f.control('review').checked && f.control('start').disabled
  {
    const f=await fixture(language)
    f.update(f.filter(),'Trial')
    f.flags.bad=true
    await f.choose()
    check('cancel does not read twice or transmit',f.state().observed.length===1 && f.state().list===1&&!f.state().sent.length)
    check('invalid target hidden',!f.one('data-desktop-target'))
    check('localized recovery instructions',f.header().includes(language==='zh'?'重新选择':'choose the window again'))
    check('explicit refresh action',f.text(f.refresh().children)===(language==='zh'?'刷新列表':'Refresh list'))
    check('first selection preserves search',f.filter().value==='Trial')
    check('original error retained',f.one('role','alert')?.children==='桌面协作已停止。')
    f.flags.bad=false
    await f.activate(f.refresh())
    check('picker refreshed without auto-selection',f.state().list===2 && f.state().observed.length===1 && f.one('data-desktop-target','target-2'))
    check('search survives explicit refresh',f.filter().value==='Trial')
    await f.choose()
    check('fresh key only and no implicit seed',f.state().observed.join()==='target-1,target-2'&&f.control('instruction').value===''&&clean(f))
    const seed=f.find(n=>n.type==='EGButton'&&f.text(n.props.children)===(language==='zh'?'使用当前草稿文字':'Use current draft text'))
    await f.activate(seed)
    check('seed inserted only on demand',f.control('instruction').value===f.seed && clean(f))
    await f.activate(f.control('cancel'))
    check('explicit close has no submission',f.state().closeCount===1&&!f.state().sent.length)
  }
  {
    const f=await fixture(language)
    f.flags.badList=true
    await f.activate(f.refresh())
    check('list failure offers recovery and no stale action',f.control('recover')&&!f.control('start')&&!f.one('data-desktop-target'))
  }
  {
    const f=await fixture(language)
    await f.select()
    f.update(f.control('instruction'),f.hand)
    f.update(f.control('review'),true)
    check('valid consent possible',!f.control('start').disabled)
    await f.activate(f.control('back'))
    f.flags.bad=true
    await f.choose()
    check('reselection notice describes preserved text without disclosing it',
      f.header().includes(language==='zh'?'已保留':'still here')&&!f.header().includes(f.hand))
    f.flags.bad=false
    await f.select()
    check('manual text remains after reselect without consent',f.control('instruction').value===f.hand&&clean(f))
    f.update(f.control('review'),true)
    f.expire()
    check('expiry disables existing approval',f.control('expired')&&!f.control('review')&&!f.control('start'))
    f.flags.bad=true
    await f.activate(f.control('refresh'))
    check('failed refresh requires manual reselect',f.control('back')&&!f.control('refresh')&&!f.control('start'))
    await f.activate(f.control('back')); f.resume()
    f.flags.bad=false
    await f.choose()
    check('expired retry keeps draft but not authority',f.control('instruction').value===f.hand&&clean(f)&&!f.state().sent.length)
  }
  for(const variant of ['expire','send','reject','blank']) {
    const f=await fixture(language,'')
    await f.select()
    if(variant!=='blank')f.update(f.control('instruction'),f.hand)
    f.flags.badStep=variant==='reject'
    await f.stepReview()
    if(variant==='reject'){
      check('step rejection leaves only the local checklist',f.find(n=>n.type==='LocalChecklist')&&!f.control('start'))
      f.find(n=>n.type==='LocalChecklist').reset();await next();f.render()
    } else {
      check(variant+' step hides manual input and has no consent',!f.control('instruction')&&clean(f))
      if(variant==='send'){
        f.update(f.control('review'),true)
        await f.activate(f.control('start'))
        check('only reviewed generated text and one control reach the stub',
          f.state().sent.length===1&&f.state().sent[0].instruction===f.step&&f.state().sent[0].sharedRefs.join()==='1')
      }else f.expire()
      check(variant+' no stale authorization or multi-target refresh',f.control('expired')&&!f.control('refresh')&&!f.control('start'))
      await f.activate(f.control('back'))
      f.resume()
    }
    await f.choose()
    check(variant+' generated text never becomes a draft',f.control('instruction').value!==f.step&&clean(f))
    check(variant+' user draft restored exactly',f.control('instruction').value===(variant==='blank'?'':f.hand))
    check(variant+' no unexpected submissions',f.state().sent.length===(variant==='send'?1:0))
  }

  assert.equal(rows.length,38,'all seed1 checks ran')
  for(const event of ['timer','focus','pageshow','visibilitychange','monotonic']){
    const f=await fixture(language)
    await f.select()
    f.update(f.control('instruction'),f.hand)
    f.update(f.control('review'),true)
    const timer=event==='timer'||event==='monotonic'
    await f.advance(event==='monotonic'?0:119999,timer?undefined:event,119999)
    check(event+' retains grant just before deadline',!f.control('start').disabled)
    await f.advance(event==='monotonic'?0:1,timer?undefined:event,1)
    check(event+' clears expired consent',f.control('expired')&&!f.control('review')&&!f.control('start'))
    f.resume()
    check(event+' never revives after clock adjustment',f.control('expired')&&!f.control('start'))
    check(event+' no automatic read, send or approval',f.state().observed.length===1&&!f.state().sent.length)
  }
  {
    const f=await fixture(language)
    await f.select()
    f.update(f.control('instruction'),f.hand)
    f.update(f.control('restrict'),true)
    await f.activate(f.control('ref'))
    f.update(f.control('review'),true)
    const pendingButton=f.control('start')
    await f.advance(120000,'unhandled')
    await f.activate(pendingButton)
    check('late click before expiry timer cannot send',!f.state().sent.length&&f.control('expired'))
    await f.activate(f.control('refresh'))
    check('explicit refresh keeps scope restricted and empty',f.control('restrict').checked&&!f.one('data-share-ref').checked)
    check('explicit refresh preserves draft without authority',f.control('instruction').value===f.hand&&clean(f))
    f.update(f.control('review'),true)
    check('empty scope disables start',f.control('start').disabled)
  }
  {
    const f=await fixture(language)
    await f.select()
    f.update(f.control('instruction'),f.hand)
    f.update(f.control('review'),true)
    f.update(f.control('follow'),true)
    await f.advance(1350)
    check('one local update invalidates consent',f.state().polls===1&&!f.control('review').checked)
    f.update(f.control('follow'),false)
    await f.advance(118650)
    check('follow cannot renew the original review',f.control('expired')&&f.state().polls===1&&!f.state().sent.length)
  }
  {
    const f=await fixture(language)
    await f.select()
    f.flags.pollFailed=true
    f.update(f.control('follow'),true)
    await f.advance(1350)
    check('follow failure requires fresh manual choice',f.control('recover')&&!f.one('data-desktop-target')&&!f.control('start'))
    check('failed follow releases only its target',f.state().released.join()==='target-1')
  }
  {
    const f=await fixture(language)
    await f.select()
    f.update(f.control('instruction'),f.hand)
    f.update(f.control('review'),true)
    f.flags.delaySend=true
    const button=f.control('start')
    button.onClick()
    button.onClick()
    f.render()
    check('only one IPC request during double activation',f.state().sent.length===1)
    await f.advance(120000)
    check('waiting for submit prevents a retry',f.control('start').disabled&&!f.control('review').checked&&f.control('refresh').disabled)
    f.flags.finish()
    await next()
    f.render()
    check('late submit rejection requires reselect',f.control('expired')&&!f.control('refresh')&&!f.control('start'))
  }
  for(const sync of ['false','throw','ok']){
    const f=await fixture(language)
    await f.select()
    f.flags.sync=sync
    f.update(f.control('instruction'),f.hand)
    f.update(f.control('review'),true)
    await f.activate(f.control('start'))
    const s=f.state()
    check(sync+' accepted send cannot be duplicated',s.sent.length===1&&!f.control('review')?.checked&&(!f.control('start')||f.control('start').disabled))
    check(sync+' focus or takeover follows sync result',sync==='ok'
      ? s.closeCount===1&&s.selected.join()==='submitted'&&!s.takeovers.length
      : !s.closeCount&&!s.selected.length&&s.takeovers.join()==='submitted')
    check(sync+' accepted session retires the old preview',f.control('submitted')&&!f.control('instruction')&&!f.control('review')&&!f.control('refresh'))
  }
  for(const mode of ['start','checklist']){
    const f=await fixture(language)
    await f.select()
    f.update(f.control('instruction'),f.hand)
    if(mode==='start')f.update(f.control('review'),true)
    else await f.activate(f.one('data-assist-mode','local'))
    await f.advance(0,'unhandled',120000)
    if(mode==='start')await f.activate(f.control('start'))
    else {
      const accepted=f.find(n=>n.type==='LocalChecklist').consume()
      check('stale local checklist cannot be consumed',accepted===false)
      f.render()
    }
    check(mode+' steady deadline holds before timer or resume event',!f.state().sent.length&&f.control('expired'))
  }
  return {language,passed:rows.filter(row=>row.ok).length,total:rows.length,failed:rows.filter(row=>!row.ok).map(row=>row.name)}
}
async function run(){
  const reports=[]
  for(const language of ['zh','en'])reports.push(await assess(language))
  console.log(JSON.stringify({scope:'Synthetic panel callbacks and effects, no DOM or desktop',reports},null,2))
  for(const report of reports)assert.deepEqual(report.failed,[])
}
run().catch(error=>{console.error(error);process.exitCode=1})

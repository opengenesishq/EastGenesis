'use strict'
// A no-DOM unit fixture. Actual transpiled panel callbacks, in-memory hook cells,
// fake window API, no React effects, DOM, Electron, browser, disk profile or IPC.
const assert = require('node:assert/strict')
const {join}=require('node:path')
const {readFileSync,writeFileSync}=require('node:fs')
const {compileFunction}=require('node:vm')
const {createRequire}=require('node:module')
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const root=join(process.env.TEMP,'eg4-seed1-build')
const local=createRequire(join(root,'package.json'))
const ts=local('typescript')
const expected=JSON.parse(readFileSync(join(__dirname,'source.json'),'utf8')).changed
const file='src/renderer/src/components/desktop-assist/DesktopAssistPanel.tsx'
const types='src/shared/desktop-assist-types.ts'
for(const rel of [file,types])assert.equal(sha(readFileSync(join(root,rel))),expected[rel])
const baseline=readFileSync(join(root,file),'utf8')
const candidate=readFileSync(join(__dirname,'DesktopAssistPanel.tsx.txt'),'utf8')
const next=()=>new Promise(resolve=>setImmediate(resolve))
const clock={now:()=>1800000000000}
function compile(body,name) {
  const r=ts.transpileModule(body,{fileName:name,reportDiagnostics:true,compilerOptions:{
      jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}})
  assert.deepEqual(r.diagnostics,[])
  return compileFunction(r.outputText,['exports','require','window','Date'])
}
const shared={}
compile(readFileSync(join(root,types),'utf8'),types)(shared,()=>assert.fail('unexpected dependency'),{},clock)
const original=compile(baseline,file)
const experiment=compile(candidate,file)
const el=(type,props)=>({type,props})
const jsx={'jsx':el,'jsxs':el,Fragment:'fragment'}
const labels=new Proxy({},{get:(_,k)=>String(k)})
function fixture(module,language,seed='composer text') {
  let slot=0,list=0,revision=0,delay=0,tree,closeCount=0
  const cells=[],observed=[],sent=[],hand='manual private text',step='one action only'
  clock.now=()=>1800000000000+delay
  const now=()=>clock.now()
  const target=()=>({key:'target-'+list,title:'Sample window',app:'Trial'})
  const view=()=>({target:target(),width:100,height:60,capturedAt:now(),revision:'v'+(++revision),
    controls:[{ref:'1',role:'CheckBox',label:'Title',actions:['toggle'],rect:{x:1,y:1,width:15,height:15}}]})
  const flags={bad:false,badStep:false,badList:false}
  const api={
    listDesktopTargets:async()=>{list++;if(flags.badList)throw Error('List denied');return [target()]},
    observeDesktopTarget:async key=>{observed.push(key);if(flags.bad)throw Error('桌面协作已停止。')
      assert.equal(key,target().key);return view()},
    reviewPracticeStep:async ({mode,goal})=>{
      if(flags.badStep)throw Error('Revoked')
      return {view:view(),mode,goal,instruction:step}
    },
    releaseDesktopTarget:async()=>{},
    startDesktopAssist:async req=>{sent.push(req);throw Error('Test rejection')}
  }
  const state={settings:{language,guiAutomationEnabled:true,sandboxMode:'host'},
    providers:[{id:'local',name:'Fixture',ready:true,models:['demo'],baseUrl:'http://127.0.0.1'}]}
  const react={
    useState(initial){const i=slot++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial
      return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v}]},
    useMemo(fn,deps){const i=slot++,old=cells[i]
      if(!old || deps.length!==old.deps.length || deps.some((v,k)=>!Object.is(v,old.deps[k]))) cells[i]={deps,v:fn()}
      return cells[i].v},
    useRef(initial){const i=slot++;if(!(i in cells))cells[i]={current:initial};return cells[i]},
    useEffect(){},useId(){return 'fake-id'}
  }
  const dependencies={'react/jsx-runtime':jsx,'react':react,'../../store':{useStore:pick=>pick(state)},
    '../../../../shared/desktop-assist-types':shared,'../../../../shared/types':{AUTO_MODEL:'AUTO'},
    './local-voice':{localVoiceAdapter:()=>undefined},'./LocalChecklist':labels,'./PracticeReviewCard':labels,
    './SharedControls':labels,'../VoiceDraftInput':labels,'lucide-react':labels,'../../design-system':labels}
  const result={}
  module(result,k=>{assert(Object.hasOwn(dependencies,k),k);return dependencies[k]},{agentDesk:api},clock)
  function render() {slot=0;tree=result.default({seed,close:()=>closeCount++})}
  function* walk(v) {
    if(Array.isArray(v)){for(const child of v)yield* walk(child);return}
    if(!v || !v.props)return
    yield v
    yield* walk(v.props.children);yield* walk(v.props.footer)
  }
  const find=fn=>[...walk(tree)].find(fn)?.props
  const one=(key,v)=>find(n=>key in n.props && (v===undefined||n.props[key]===v))
  const control=k=>one('data-assist-'+k)
  const refresh=()=>find(n=>n.type==='EGButton' && n.props.icon?.type==='RefreshCw')
  const activate=async n=>{assert(n && !n.disabled);n.onClick({detail:1});await next();render()}
  const update=(n,value)=>{assert(n && !n.disabled);n.onChange({target:{value,checked:value}});render()}
  const choose=()=>activate(one('data-desktop-target'))
  const select=async()=>{await activate(refresh());await choose()}
  const stepReview=async()=>{
    await activate(one('data-assist-mode','local'))
    const menu=find(n=>n.type==='LocalChecklist')
    menu.consume();render()
    find(n=>n.type==='LocalChecklist').reviewStep({mode:'assist',goal:'toggle'})
    await next();render()
  }
  const expire=()=>{delay=120000;render()}
  const resume=()=>{delay=0;render()}
  const text=v=>Array.isArray(v)?v.map(text).join(''):v?.props?text(v.props.children):typeof v==='string'?v:''
  const header=()=>text(control('recover')?.children)
  const filter=()=>find(n=>n.type==='EGInput' && n.props.type==='search')
  render()
  return {activate,update,select,choose,one,control,find,refresh,stepReview,expire,resume,flags,filter,
    state:()=>({list,observed,sent,closeCount}),hand,step,render,header,text,seed}
}
async function assess(module,language) {
  const rows=[]
  const check=(name,v)=>rows.push({name,ok:Boolean(v)})
  const clean=f=>!f.control('review').checked && f.control('start').disabled
  {
    const f=fixture(module,language)
    await f.activate(f.refresh())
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
    const f=fixture(module,language)
    f.flags.badList=true
    await f.activate(f.refresh())
    check('list failure offers recovery and no stale action',f.control('recover')&&!f.control('start')&&!f.one('data-desktop-target'))
  }
  {
    const f=fixture(module,language)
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
    const f=fixture(module,language,'')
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
  return {language,passed:rows.filter(r=>r.ok).length,total:rows.length,failed:rows.filter(r=>!r.ok).map(r=>r.name),rows}
}
async function main(){
  const records={scope:'Panel callback unit tests. In-memory hook and IPC doubles. No effects, DOM, browser, rendering, permissions, network or physical devices.',
    source:expected[file],experiment:sha(candidate),shared:expected[types],patch:sha(readFileSync(join(__dirname,'proposal.patch'))),
    unit:sha(readFileSync(__filename)),typeScript:ts.version,original:[],candidate:[]}
  for(const lang of ['zh','en']){
    records.original.push(await assess(original,lang))
    records.candidate.push(await assess(experiment,lang))
  }
  for(const [key,runs] of [['original',records.original],['candidate',records.candidate]])for(const r of runs){
    console.log(key,r.language,r.passed,r.total,r.failed)
    if(key==='candidate')assert.deepEqual(r.failed,[])
    else assert(r.failed.length>0)
  }
  if(process.argv[2]==='--save')writeFileSync(join(__dirname,'unit.json'),JSON.stringify(records,null,2)+'\n',{flag:'wx'})
  else assert.deepEqual(JSON.parse(readFileSync(join(__dirname,'unit.json'),'utf8')),records)
}
main().catch(e=>{console.error(e);process.exitCode=1})

'use strict'
// In-memory test. Assertions use the production control mapping, the actual
// checklist, and main-process operation restrictions with a recording bridge.
const assert=require('node:assert/strict')
require('tsx/cjs')
const {PracticeChecklist}=require('../src/main/desktop-assist/checklist.ts')
const {ControlMap,DesktopMission}=require('../src/main/desktop-assist/controls.ts')
const {practiceOperation,practiceInstruction,canReviewPracticeStep}=require('../src/shared/desktop-practice-handoff.ts')
const target={app:'Fixture',title:'Local handoff',key:'selected'}
const cases=[]
const check=(key,fn)=>{fn();cases.push(key)}
const id=letter=>letter.repeat(64)
const sample=(state='Off',acts=['toggle'],scope='A',label='Allow local copy')=>({
  scope:id(scope),label,role:'CheckBox',key:id(scope==='A'?'1':'2'),actions:acts,state,x:25,y:65,width:110,height:22
})
const other=sample('On',['toggle'],'B','Never shared')
function make(item,revision='D'){
  return {x:0,y:0,width:600,height:450,controls:[other,item],version:id(revision),truncated:false}
}
const only=(c)=>new ControlMap(target,make(c),1,Date.now(),new Set([id('A')]))
const all=new ControlMap(target,make(sample()))
function plan(){return new PracticeChecklist(all,[{ref:'1.2',goal:'on'},{ref:'1.1',goal:'off'}])}
function bridge(after){
  return {
    went:[],closed:0,
    async observe(_target,preview){assert(!preview);return after},
    async act(_target,_ver,_key,action){
      this.went.push(action)
      return {after,verified:action==='toggle'?'toggle':action==='select'?'selected':'scrolled'}
    },
    async point(){this.went.push('point');return {x:8,y:20,width:4,height:6,visible:true}},
    close(){this.closed++}
  }
}
function mission(goal,initial,after,mode='assist'){
  const native=bridge(make(after,'C'))
  const updates=[]
  const task=new DesktopMission(mode,native,target,only(initial),async()=>true,e=>updates.push(e),Date.now,goal)
  return {task,native,updates}
}
const cannot=fn=>assert.throws(fn)
async function run(){
  const p=plan()
  const now=performance.now()
  const request=(ref='1.2',goal='on',at=now)=>p.handoff(ref,goal,at)
  check('no sample',()=>cannot(()=>request()))
  p.sample(['Off','On'],now)
  check('selected identity',()=>assert.deepEqual(request(),{scope:id('A'),kind:'toggle',baseline:'Off'}))
  for(const [name,a,b,t] of [
    ['wrong order','1.1','off'],['wrong goal','1.2','off'],['invented field','1.5','on'],
    ['old cursor','2.2','on'],['future',undefined,undefined,now+4600],['backwards',undefined,undefined,now-2],
    ['deadline',undefined,undefined,p.deadline],['invalid time',undefined,undefined,NaN]
  ])check(name,()=>cannot(()=>request(a,b,t)))
  p.sample(['On','On'],now+900)
  check('pending stability',()=>cannot(()=>request('1.2','on',now+900)))
  p.sample(['On','On'],now+1800)
  check('matched step',()=>cannot(()=>request('1.2','on',now+1800)))
  check('advance',()=>assert.equal(request('1.1','off',now+1800).scope,id('B')))
  p.sample(['Off','On'],now+2700)
  check('changed back',()=>assert.equal(request('1.2','on',now+2700).baseline,'Off'))
  p.sample(['On','Off'],now+3600)
  p.sample(['On','Off'],now+4500)
  check('completion',()=>cannot(()=>request('1.2','on',now+4500)))
  for(const [name,acts,value,goal,mode] of [
    ['already on',['toggle'],'On','on','guide'],['already off',['toggle'],'Off','off','assist'],
    ['text',['set'],'Off','on','assist'],['button',['invoke'],'Off','on','assist'],
    ['composite',['invoke','toggle'],'Off','on','assist'],['mixed',['toggle'],'Indeterminate','on','assist'],
    ['deselect',['select'],'selected','unselected','assist'],['max',['scroll'],'100','down','assist'],
    ['negative',['scroll'],'-1','down','assist'],['invalid goal',['toggle'],'Off','toString','guide'],
    ['invalid mode',['toggle'],'Off','on','run']
  ])check(name,()=>assert(!canReviewPracticeStep(sample(value,acts),goal,mode)))
  for(const goal of ['on','off','selected','unselected','up','down'])for(const mode of ['guide','assist']){
    check(mode+' instruction '+goal,()=>{
      assert.match(practiceInstruction(goal,mode,true),mode==='guide'?/自己操作/:/批准后只操作一次/)
      assert.match(practiceInstruction(goal,mode,false),mode==='guide'?/do it myself/:/act once/)
    })
  }
  check('invalid mode not converted',()=>cannot(()=>practiceInstruction('on','invalid',true)))
  check('invalid name not converted',()=>cannot(()=>practiceInstruction('constructor','assist',false)))
  const one=only(sample())
  check('no broad request',()=>cannot(()=>one.bind(make(sample()))))
  check('no alternate selection',()=>cannot(()=>one.bind(make(sample()),['1.1'])))
  check('no nested expansion',()=>cannot(()=>one.bind(make(sample()),['1.2','1.1'])))
  check('one visible identity',()=>assert.deepEqual(one.bind(make(sample()),['1.2']).forModel('assist').controls.map(c=>c.label),['Allow local copy']))
  const guide=mission('on',sample(),sample(),'guide')
  const ref='1.2'
  const click={ref}
  check('guide forbids act',()=>cannot(()=>guide.task.approval('gui_click',click)))
  const guided=await guide.task.execute('gui_point',click,'one')
  assert(guided.ok)
  check('one guide only',()=>cannot(()=>guide.task.approval('gui_point',click)))
  check('no click during guide',()=>assert.deepEqual(guide.native.went,['point']))
  for(const [goal,act,start,end,name,input] of [
    ['on','toggle','Off','On','gui_click',click],['off','toggle','On','Off','gui_click',click],
    ['selected','select','unselected','selected','gui_click',click],
    ['up','scroll','54','32','gui_scroll',{ref,direction:'up'}],['down','scroll','54','78','gui_scroll',{ref,direction:'down'}]
  ]){
    const {task,native,updates}=mission(goal,sample(start,[act]),sample(end,[act]))
    const reject=(k,tool,v)=>check(goal+' '+k,()=>cannot(()=>task.approval(tool,v)))
    reject('no typing','gui_type',{ref,text:'private'})
    reject('no pointing','gui_point',click)
    reject('no other ref',name,{...input,ref:'1.1'})
    reject('no extra fields',name,{...input,extra:'a'})
    reject('no alternate operation',name==='gui_click'?'gui_scroll':'gui_click',name==='gui_click'?{ref,direction:'up'}:click)
    if(act==='scroll')reject('no reverse direction',name,{ref,direction:goal==='up'?'down':'up'})
    assert.equal(task.approval(name,input).op,practiceOperation(goal))
    const sent=await task.execute(name,input,'send')
    check(goal+' observed after dispatch',()=>{
      assert.equal(sent.ok,true)
      assert.deepEqual(native.went,[practiceOperation(goal)])
      assert.equal(updates.at(-1).phase,'acted')
      assert(!sent.output.includes('Never shared'))
      assert.equal(JSON.parse(sent.output).controls[0].state,end)
    })
    reject('no repeat',name,{...input,ref:'2.2'})
    assert.equal((await task.execute(name,input,'send')).ok,false)
    const again=await task.execute('gui_list_windows',{},'fresh')
    assert(again.ok&&!again.output.includes('Never shared'))
    reject('no repeat after refresh',name,{...input,ref:'3.2'})
  }
  for(const [k,next] of [['same',sample()],['unexpected',sample('Indeterminate')],['new identity',sample('On',['toggle'],'D')]]){
    const {task,native,updates}=mission('on',sample(),next)
    const out=await task.execute('gui_click',click,'press')
    check('unconfirmed '+k,()=>{
      assert(!out.ok)
      assert(!task.active)
      assert.equal(updates.at(-1).phase,'unconfirmed')
      assert.equal(native.closed,1)
      assert.equal(native.went.length,1)
    })
  }
  const {task,native}=mission('on',sample(),sample('On'))
  await task.execute('gui_list_windows',{},'see')
  check('user already changed it',()=>cannot(()=>task.approval('gui_click',{ref:'2.2'})))
  assert.deepEqual(native.went,[])
  console.log(JSON.stringify({passed:cases.length,checks:cases}))
}
run().catch(error=>{console.error(error);process.exitCode=1})

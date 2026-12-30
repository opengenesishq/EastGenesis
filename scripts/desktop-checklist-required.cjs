'use strict'
const assert=require('node:assert/strict')
const {PracticeChecklist}=require('../src/main/desktop-assist/checklist.ts')
const {practiceHint}=require('../src/main/desktop-assist/practice.ts')
const {checklistGoals,CHECKLIST_DURATION}=require('../src/shared/desktop-assist-types.ts')
const controls=[['toggle','Off'],['select','unselected'],['scroll','45.5'],['toggle','On'],['toggle','Indeterminate'],
 ['select','selected'],['set','Off'],['invoke','Off'],['scroll','100.0'],['scroll','0.0']]
  .map(([action,state],i)=>({actions:[action],state,label:'not for export',ref:'1.'+(i+1)}))
const map={
  resolve(ref){const item=controls.find(t=>t.ref===ref);if(!item)throw Error('absent');return {item}},
  practice(ref){return practiceHint(this.resolve(ref).item,'ABCDEF0123'[controls.findIndex(c=>c.ref===ref)].repeat(64))}
}
const step=(index,goal)=>({ref:'1.'+index,goal})
const one=step(1,'on'),two=step(2,'selected'),three=step(3,'down')
const make=(steps=[one,two,three])=>new PracticeChecklist(map,steps)
assert.equal(CHECKLIST_DURATION,90000)
assert.deepEqual(controls.map(checklistGoals),[['on'],['selected'],['down','up'],['off'],['on','off'],['unselected'],[],[],['up'],['down']])
assert.deepEqual(checklistGoals({actions:['toggle','set'],state:'Off'}),[])
const bad=[null,{},[],[{}],['x'],[one,one],[one,{...two,scope:'unsafe'}],[step(1,'off')],[step(1,'toggle')],[step(1,'toString')],
  [step(2,'on')],[step(4,'on')],[step(6,'on')],[step(7,'on')],[step(8,'on')],[step(9,'down')],[step(10,'up')],[step(44,'off')],
  [one,two,three,step(4,'off'),step(5,'on'),step(6,'unselected'),step(9,'up')]]
for(const steps of bad)assert.throws(()=>make(steps))
const sample=make()
const initial=['Off','unselected','45.5']
const base=sample.deadline-CHECKLIST_DURATION
const recorded=[]
for(const [index,[values,expected]] of [
  [initial,['pending','pending','pending']],
  [['On','unselected','42.0'],['checking','pending','opposite']],
  [['Off','selected','46.1'],['pending','checking','checking']],
  [['On','selected','47.0'],['checking','matched','checking']],
  [['On','unselected','47.0'],['matched','reverted','matched']],
  [['Off','unselected','47.0'],['reverted','reverted','matched']],
  [['On','selected','49.5'],['checking','checking','checking']],
  [['On','selected','49.5'],['matched','matched','matched']]
].entries()){
  const s=sample.sample(values,base+900*index)
  assert.deepEqual(s.marks,expected)
  assert.equal(s.phase,index===7?'complete':'watching')
  assert.equal(s.remainingMs,90000-900*index)
  assert.deepEqual(Object.keys(s).sort(),['id','marks','phase','remainingMs'])
  assert(!JSON.stringify(s).includes('not for export'))
  assert(!sample.scopes.some(scope=>JSON.stringify(s).includes(scope)))
  recorded.push(s)
}
assert.deepEqual(recorded[0].marks,['pending','pending','pending'])
assert.throws(()=>sample.sample(initial,base+9999))
const old=make()
assert.equal(old.sample(initial,old.deadline).phase,'timeout')
assert.throws(()=>old.sample(initial,old.deadline+600))
const fast=make()
fast.sample(initial,base)
assert.throws(()=>fast.sample(initial,base+200))
for(const values of [['On','unselected','45.5'],[null,'unselected','45.5'],['Off','unselected','104'],['Off'],{},null,undefined])
  assert.throws(()=>make().sample(values))
assert.equal(make([one,two,three,step(4,'off'),step(5,'on'),step(6,'unselected')]).scopes.length,6)
console.log(JSON.stringify({invalidGoals:bad.length,states:recorded.length,protocolKeys:4,boundaries:7,
  stale:true,unstable:true,reverted:true,opposite:true,terminal:true,timeout:true,rateLimit:true}))

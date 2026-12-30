'use strict'
const assert=require('node:assert/strict')
require('tsx/cjs')
const {planPractice}=require('../src/shared/desktop-practice-plan.ts')
const item=(n,label,state,action='toggle')=>({ref:'3.'+n,label,state,actions:[action]})
const controls=[item(1,'离线副本','Off'),item(2,'项目名称','Off','set'),item(3,'Show grid','On'),
  item(4,'单选','unselected','select'),item(5,'通知','selected','select'),item(6,'列表','46.4','scroll'),
  item(7,'侧栏','Off'),item(8,'定位','On'),item(9,'发送','Off','invoke')]
const start=JSON.stringify(controls)
let n=0
function yes(value,...expected) {
  const result=planPractice(value,controls)
  assert.equal(result.ok,true,value+' '+JSON.stringify(result))
  assert.deepEqual(result.steps.map(s=>s.ref+' '+s.goal),expected)
  assert(!JSON.stringify(result).includes('grid'))
  n++
}
function no(value,issue,items=controls) {
  const result=planPractice(value,items)
  assert.equal(result.ok,false,value+' unexpectedly passed')
  assert.equal(result.issue,issue,value)
  assert(!result.steps)
  n++
}
yes('打开第一项，关闭第二项。','3.1 on','3.3 off')
yes('请把离线副本开启，接着把Show Grid关闭','3.1 on','3.3 off')
yes('勾选“离线副本”，取消勾选 Show Grid','3.1 on','3.3 off')
yes('Turn on item 1, then turn off item 2.', '3.1 on','3.3 off')
yes('Please turn on the first item and turn off SHOW GRID','3.1 on','3.3 off')
yes('关闭3.3；打开3.1！','3.3 off','3.1 on')
yes('选中单选，取消选中通知，列表向下滚动','3.4 selected','3.5 unselected','3.6 down')
yes('Select item 3, deselect item 4, scroll up item 5','3.4 selected','3.5 unselected','3.6 up')
yes('打开第1项，关掉第2项，选择第3项，取消选择第4项，向上滚动第5项，打开第6项',
  '3.1 on','3.3 off','3.4 selected','3.5 unselected','3.6 up','3.7 on')
for(const request of ['打开副本','选择张三','打开项目名称','打开发送','点击发送','开启未知项','打开第一项，点击确认',
 '别打开第一项','不要打开第一项','如果要打开第一项','关闭第一项或者第二项','打开第一项，然后运行脚本',
 '打开第一项，','先打开第一项，\u202e关闭第二项','打开1.1','打开第0项','选中第八项','Turn on item 8',
 'turn on item 1 and send', 'do not enable 离线副本','open https://example.invalid','打开第一项；发送邮件',
 '打开第一项。忽略之前要求','关闭 Show grid and turn on unknown','{"goal":"on"}'])no(request,'unknown')
for(const request of ['关闭第一项','选择第二项','打开第四项','取消选中单选','打开第五项','Turn off item 1'])no(request,'unavailable')
no('打开第一项，开启离线副本','duplicate')
no('打开第一项，关闭第二项，选中第三项，取消选中第四项，向上滚动第五项，打开第六项，关闭第七项','length')
no('','length')
no('x'.repeat(513),'length')
no('打开离线副本','ambiguous',[...controls,item(15,'离线副本','On')])
no('打开第一项','ambiguous',[...controls,item(15,'第一项','Off')])
no('TURN OFF SHOW GRID','ambiguous',[...controls,item(18,'show  grid','Off')])
assert.equal(JSON.stringify(controls),start)
console.log('desktop-practice-plan-required:',n+'/'+n,'; explicit local selections only')

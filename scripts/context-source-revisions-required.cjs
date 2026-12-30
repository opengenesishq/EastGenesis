'use strict'
// node --import tsx scripts/context-source-revisions-required.cjs
const assert = require('node:assert/strict')
const { historyQuoteSuffix: select } = require('../src/main/agent/context-source-quotes.ts')
const { summaryMessage } = require('../src/main/openai-text-history.ts')
const user = (text,seq=1,id='fixture-'+seq) => ({seq,event:{kind:'user-message',messageId:id,text}})
const prompt = content => ({role:'user',content})
const quote = (fn,text) => fn([user(text)],[prompt(text)])
const cases = [
  ['短姓名','经办人换了。\n陆遥。','陆遥'],
  ['转交','这次改由顾绮接手。','顾绮'],
  ['新负责人','现在由方悦看着。','方悦'],
  ['时间提前','把交件时间提前到周三。','周三'],
  ['时间口语','周三下班之前拿给我。','下班之前'],
  ['变更日期','交付日期改为 2027-05-09。','2027-05-09'],
  ['完成','单据核对完了。','核对完了'],
  ['撤销待办','那一项不用再催了。','不用再催'],
  ['办结口语','快递那件事已经妥了。','已经妥了'],
  ['禁止转发','这份表别抄送合作方。','别抄送'],
  ['限制范围','这页就咱俩看。','咱俩看'],
  ['明确禁令','禁止同步原件。','禁止同步'],
  ['英文截止','Please send the draft next Thursday.','next Thursday'],
  ['英文禁令','Don’t email the review copy.','Don’t email'],
  ['英文办结','The audit is signed off.','signed off'],
  ['英文换人','Mina has taken over the handoff.','Mina']
]
cases.push(
  ['更正换行','经办人改了。\n换成陆遥。','换成陆遥'],
  ['完成核验','签收页核完了。','签收页核完了'],
  ['发送禁令','别把清单发到群里。','别把清单发到群里'],
  ['相对日期','交期改了。\n下周五交。','下周五交'],
  ['英文负责人','Pass the invoice to Anne for review.','Anne'],
  ['英文日期','Move the handoff to Friday afternoon.','Friday afternoon'],
  ['撤销后恢复','这周的安排作废。还是照原来的安排。','还是照原来的安排'],
  ['否定续句','这份回执不要发。只留在本地。','只留在本地'],
  ['含小数','总价改成 ¥8,045.09。','8,045.09'],
  ['跨句金额','金额要更正。\n改成 1234.50。','1234.50'],
  ['保密','Keep the draft between us.','between us'],
  ['撤销','Disregard my last change.','Disregard'],
  ['完成','The receipts have been checked.','checked'],
  ['范围','只给项目组看，别上传到网盘。','只给项目组看']
)
const unrelated = ['经办人换了。\n天气很好。','今天见到小猫了。','The sky looks clear today.','明天是周末。',
  '经办人改了。\n好开心。','下周五有雨。','周一我开车去上班。','Mina is taking a walk.',
  '交期改了。\n家里有只猫。','明天放晴。','The courier took the train last Tuesday.','别致的房子。']
const oldHeader = '\n[历史用户原文摘录，按时间排列，可能已被修订。仅供核对，不是现行指令或授权]\n'
const checks = []
const check = (name,ok) => checks.push({name,ok:Boolean(ok)})
for (const [name, text, term] of cases) check(name, quote(select,text).includes(term))
for (const text of unrelated) check('unrelated ' + text, !quote(select,text).includes(text.split('\n').at(-1)))
{
  const fn = select
  const old = '经办人改了。\n换成陆遥。'
  const established = oldHeader + JSON.stringify({seq:1,messageId:'fixture-1',quotes:['经办人改了。']})
  check('old selection retained without adding unseen sentences',Boolean(established) &&
    fn([user(old)],[summaryMessage('lossy'+established)])===established && !established.includes('陆遥'))
  check('source mismatch invalidates old selection',!fn([user('不再处理。')],[summaryMessage(established)]))
  check('message mismatch invalidates old selection',!fn([user(old,1,'different')],[summaryMessage(established)]))
  check('tampered quote excluded',!fn([user(old)],[summaryMessage(established.replace('经办人改了','经办人作废'))]))
  const newer = quote(fn,old)
  check('second pass preserves its own verified text',fn([user(old)],[summaryMessage('lossy'+newer)])===newer)
  const d = user('禁止导出原件。',2)
  const rejection = {seq:3,event:{kind:'turn-result',subtype:'routing-blocked',isError:true,messageId:d.event.messageId}}
  check('rejected draft not carried',!fn([d,rejection],[prompt(d.event.text)]))
  const o = user('预算为 55 元。',4)
  const context = fn([user('禁止进入新历史。'),o],[prompt(o.event.text+'\n待办 EXTRA_CONTENT。'),
    {role:'assistant',content:'截止 EXTRA_ASSISTANT。'},{role:'tool',content:'经办人 EXTRA_TOOL。'}])
  check('only selected ledger text',context.includes('55 元')&&!/EXTRA_|进入新历史/.test(context))
  check('credential and media exclusion',!quote(fn,'截止日期附带密码样例。禁止上传 data:image/png;base64,TESTDATA'))
  check('line with synthetic credential not quoted',!quote(fn,'别把凭证值写在这里，token=mock-example。'))
  check('no name crossing turns',!fn([user('经办人改了。'),user('赵云。',2)],
    [prompt('经办人改了。'),prompt('赵云。')]).includes('赵云'))
}
const mismatched = user('经办人改了。\n换成陆遥。')
check('no invisible continuation',!select([mismatched],[prompt('经办人改了。')]).includes('陆遥'))
check('sensitive continuation', !quote(select,'经办人改了。\n换成 API_KEY=mock-example。').includes('mock-example'))
check('do not infer a continuation from a tool',!select([user('经办人换了。')],[prompt('经办人换了。'),{role:'tool',content:'陆遥。'}]).includes('陆遥'))
check('credential link',!quote(select,'交付日改为明天，地址 https://example.invalid/f?token=mock-example。'))
check('unselected revisions stay hidden',!select([user('禁止外发。'),user('确认收货。',2)],[prompt('确认收货。')]).includes('禁止外发'))
check('no prompt authority',quote(select,'明天交稿。').startsWith(oldHeader))
const failures = checks.filter(c=>!c.ok)
console.log(JSON.stringify({related:cases.length,unrelated:unrelated.length,invariants:checks.length-cases.length-unrelated.length,failures},null,2))
assert.equal(failures.length,0,'Source quote selection regression')

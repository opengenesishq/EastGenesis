'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {explicitAction,render}=require('./proposal.cjs')
const citation={decision:true,adjacent:true,verdictLanguage:'zh',inputs:['甲.txt','乙.txt'],output:'结论.md'}
const selected=['保温不足。复查仍不符合规定。','两次抽检的实测温度均低于要求。']
const sources=citation.inputs.map(name=>({name}))
const base='- '+selected[0]+' [甲.txt]\n- '+selected[1]+' [乙.txt]\n- 已核对材料。 [甲.txt] [乙.txt]'
const form=(finding,extra={})=>({request:'请说明是否可发货。',citation,selected,proof:{sources,finding},base,...extra})
for(const [q,action] of [['是否可发货？','发货'],['出货与否。','出货'],['能否启用，附上依据','启用'],['可否启动','启动'],
  ['出货与否以及依据。','出货'],['能否准入并注明理由。','准入'],
  ['可否放款？','放款'],['请写明是否可以移交。','移交'],['是否允许准入。','准入'],['是否能交付。','交付']]){
  test('explicit question '+action,()=>assert.equal(explicitAction(q,citation),action))
}
for(const [name,q] of [
  ['negated','不要判断是否可发货。'],['conditional','假设已达标，是否可发货。'],
  ['mixed','是否发货、是否移交。'],['past','是否已发货。'],['negative','是否不能发货。'],
  ['implicit','说明发货门槛。'],['unrecognized','是否可拆分。'],['prefix collision','是否可发货单独列出。'],
  ['compound','是否可发货或交付。'],['qualification','说明是否合格。']
]) test('abstain '+name,()=>assert.equal(render(form('below_threshold',{request:q})),base))
for(const kind of ['failed_check','below_threshold','incomplete']){
  test('preserve negative '+kind,()=>{
    const text=render(form(kind))
    assert.match(text,/目前不可发货/)
    assert(text.includes('[甲.txt] 保温不足。 [甲.txt] 复查仍不符合规定。'))
    assert(text.endsWith('[甲.txt] [乙.txt]'))
  })
}
for(const kind of ['unknown','conflict','missing_data']){
  test('preserve uncertainty '+kind,()=>{
    const text=render(form(kind))
    assert.match(text,/仍待确认/)
    assert.doesNotMatch(text,/不可发货|条件已满足|已获许可/)
  })
}
test('satisfied is not permission',()=>{
  const text=render(form('met'))
  assert.match(text,/实际许可仍需确认/)
  assert.doesNotMatch(text,/批准发货|已发货|可以发货|立即发货/)
})
test('checked decision prevails over model classification',()=>{
  const text=render(form('met',{proof:{sources,finding:'conflict',modelFinding:'met'}}))
  assert.match(text,/仍待确认/)
  assert.doesNotMatch(text,/条件已满足/)
})
for(const [name,extra] of [
  ['stale evidence',{selected:['内容已修改。',selected[1]]}],
  ['wrong source order',{proof:{sources:[...sources].reverse(),finding:'failed_check'}}],
  ['unexpected status',{proof:{sources,finding:'other'}}],
  ['English',{citation:{...citation,verdictLanguage:'en'}}],
  ['non-decision',{citation:{...citation,decision:false}}],
  ['missing locality',{citation:{...citation,adjacent:false}}],
  ['unverified',{proof:undefined}],
  ['extra row',{base:base+'\n- 未经确认。'}],
  ['mismatched final citation',{base:base.slice(0,-2)}],
])test('unchanged '+name,()=>assert.equal(render(form('failed_check',extra)),extra.base??base))
test('file names are not action requests',()=>{
  const req={...citation,inputs:['是否可发货.txt','乙.txt']}
  assert.equal(explicitAction('读是否可发货.txt、乙.txt。说明结果。',req),undefined)
})
test('never derive an action from cited text',()=>{
  assert.equal(render(form('failed_check',{request:'重述来源。'})),base)
})

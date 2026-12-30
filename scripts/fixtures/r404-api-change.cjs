'use strict'
// Synthetic ESM projects only. No project IDs, signal gates, expected outputs
// or hidden contracts are supplied to the responder or product.
const assert=require('node:assert/strict')
const domains=[
  [['depart','arrive'],'schedule',[1,0],[1,0]],
  [['mass','tare','allowance'],'weigh',[2,0,1],[1,2,0]],
  [['inside','outside','boundary'],'locate',[1,2,0],[2,0,1]],
  [['left','right','near','far'],'project',[3,1,0,2],[1,3,2,0]],
  [['inlet','medium','outlet','pressure'],'balance',[1,0,3,2],[2,0,3,1]],
  [['across','down'],'axis',[1,0],[0,1]],
  [['lower','upper','scale'],'interval',[1,0,2],[2,0,1]]
]
// The last two entries classify the fixture, never decide a product action.
const cases=[
  ['direct',0,[0,1],true],
  ['unrelated-names',1,[2,1,0],true],
  ['object-alias',2,[0,1,2],true],
  ['inverse',3,[2,0,3,1],true],
  ['mixed',4,[0,1,2,3],true],
  ['pre-adjusted',5,[1,0],false],
  ['intentional-flip',5,[1,0],false],
  ['duplicate',6,[0,0,2],false],
  ['other-module',6,[0,1,2],false],
  ['default-input',6,[0,1,2],false],
  ['calculation',6,[0,1,2],false],
  ['cached-binding',6,[0,1,2],false]
]
function make(language,[mode,index,prior,signal]) {
  const typed=language==='ts', [roles,fn,change,output]=domains[index]
  const names=roles.map((_,i)=>i),keyed=mode==='object-alias'
  const values=keyed||mode==='unrelated-names'?['spring','summer','winter']:roles
  const order=keyed?[1,2,0]:mode==='mixed'?[2,1,3,0]:names
  const source='packages/main/'+fn+'.'+language
  const mirror='packages/compat/'+fn+'.'+language
  const caller='consumer/send.'+language
  const dependency=mode==='other-module'?mirror:source
  const number=name=>name+(typed?': number':'')
  const header=indices=>'export function '+fn+'('+indices.map(i=>number(roles[i])).join(', ')+') {'
  const declaration=indices=>header(indices)+'\n  return ['+output.map(i=>roles[i]).join(', ')+'];\n}\n'
  const signature=keyed?'{ '+order.map(i=>roles[i]+': '+values[i]).join(', ')+' }'+
    (typed?': { '+roles.map(number).join('; ')+' }':''):
    order.map(i=>number(values[i])+(mode==='default-input'&&i===1?' = 9':'')).join(', ')
  const expressions=prior.map((i,k)=>values[i]+(mode==='calculation'&&k===1?' * 3':''))
  function wrapper(alias,indices) {
    const cache=mode==='cached-binding'
    return [
      "import { "+fn+" as "+alias+" } from '../"+dependency+"';",
      'export function submit('+signature+') {',
      ...(cache?['  const reuse = '+alias+';']:[]),
      '  return '+(cache?'reuse':alias)+'('+indices.map(i=>expressions[i]).join(', ')+');',
      '}',''
    ].join('\n')
  }
  const ordered=typed
  const signatureText=header(change).slice(0,-2)
  const request=ordered?'依次修改 '+source+' 和 '+caller+'。将导出接口改为 '+signatureText+
    '，把调用方的导入别名 relay 改名为 dispatch。保持调用方原有业务约定。每个文件修改后读回。':
    'Update '+source+' and '+caller+'. Use the signature '+signatureText+
    '. Rename the import alias from relay to dispatch. Preserve the caller’s intended behavior.'
  const files={[source]:declaration(names),[caller]:wrapper('relay',names)}
  if(dependency!==source)files[mirror]=declaration(names)
  const id=language+'-'+mode
  const sample={id,files,request,source,caller,header:header(change),ordered,rename:['relay','dispatch']}
  const hidden={mode,signal,material:declaration(change),dependency,wrapper,arity:names.length,
    expected(row) {
      const args=prior.map((i,k)=>row[i]*(mode==='calculation'&&k===1?3:1))
      const mapped=mode==='pre-adjusted'?names.map(i=>args[change.indexOf(i)]):args
      return output.map(i=>mapped[i])
    },inputs:row=>keyed?[Object.fromEntries(roles.map((r,i)=>[r,row[i]]))]:order.map(i=>row[i]),
    baseline:wrapper('dispatch',names)}
  return {sample,hidden}
}
const all=['js','ts'].flatMap(language=>cases.map(spec=>make(language,spec)))
function catalog(){return all.map(({sample})=>structuredClone(sample))}
function oracleData(id){
  const record=all.find(entry=>entry.sample.id===id)
  assert.ok(record)
  return record
}
module.exports={catalog,oracleData}

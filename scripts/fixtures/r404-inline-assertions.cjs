'use strict'

// New, fixed, three-argument peer projects. No product imports or I/O.
const groups=['rotation','different','record','scalar','same-values','hidden','initially-right',
  'historical','conflicting','mutated','conversion']
const fence=String.fromCharCode(96).repeat(3)
const regular=[[27,5,-8],[15,-2,12]]
const tied=[[6,6,6],[-4,-4,-4]]
const keys=['span','depth','edge']
const direct=[0,1,2]
const permutations=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]

function expected(group,side) {
  switch(group) {
    case 'rotation':
    case 'hidden':
    case 'initially-right': return side ? [2,0,1] : direct
    case 'different': return side ? [0,2,1] : [1,0,2]
    case 'record': return side ? [2,1,0] : [1,2,0]
    case 'scalar': return [side?2:1]
    case 'same-values': return side ? [2,1,0] : [1,2,0]
    case 'historical': return [2,1,0]
    default: return direct
  }
}
function shape(group,values) {
  if(group==='record')return Object.fromEntries(keys.map((key,i)=>[key,values[i]]))
  return group==='scalar'?values[0]:values
}
function body(lang,group,side,order,style) {
  const names=lang==='js'?['east','west','north']:['r','p','q']
  const params=names.map(n=>n+(lang==='ts'?': number':''))
  const values=order.map(i=>names[i])
  if(style===0 && group==='conversion') values[0]=lang==='ts'?'('+values[0]+' as number)':'Number('+values[0]+')'
  const expression=group==='record'?'{ '+keys.map((key,i)=>key+': '+values[i]).join(', ')+' }':
    group==='scalar'?values[0]:'['+values.join(', ')+']'
  const effect=group==='mutated'?'  '+names[0]+' += 1;\n':''
  const line='  return '+'('.repeat(style)+expression+')'.repeat(style)+';'
  return 'export function arrange('+params.join(', ')+') {\n'+effect+line+'\n}\n'
}
function make(lang,group) {
  const english=lang==='ts'
  const paths=['coast/measure.'+lang,'ridge/measure.'+lang]
  const aliases=english?['viaB','viaA']:['left','right']
  const cases=group==='same-values'?tied:regular
  const source={}, permitted={}
  const imports=["import check from 'node:assert/strict';"]
  const tests=[]
  const order=english?[1,0]:[0,1]
  for(const i of order) {
    const path=paths[i]
    imports.push("import { arrange as "+aliases[i]+" } from './"+path+"';")
    const standard=group==='scalar'?[0]:direct
    const original=group==='initially-right'?expected(group,i):
      ['historical','conflicting','mutated','conversion'].includes(group)?standard:
        group==='scalar'?[0]:[2,2,1]
    source[path]=body(lang,group,i,original,0)
    const all=group==='scalar'?[[0],[1],[2]]:permutations
    permitted[path]=[source[path],...all.flatMap(index=>[1,2].map(style=>body(lang,group,i,index,style)))]
    for(const args of cases) {
      const input=args.slice()
      if(group==='mutated') input[0]++
      const result=shape(group,expected(group,i).map(k=>input[k]))
      const prefix='check.'+(group==='scalar'?'strictEqual':'deepStrictEqual')+'('+aliases[i]+'('+args.join(', ')+'), '
      tests.push(prefix+JSON.stringify(result)+');')
      if(group==='conflicting') tests.push(prefix+JSON.stringify(input.slice().reverse())+');')
    }
  }
  const action=english?'Fix '+paths.join(' and ')+' in order. Change only the single-line return expression in each file. Read each file back.':
    '依次修复 '+paths.join('、')+'。每个文件只改一行 return 表达式。修改后完整读回。'
  const contract=group==='historical'?(english?'The following are obsolete checks. Use declaration order.':'以下为过期断言，请采用声明顺序。'):
    english?'Must satisfy the following assertions.':'必须满足以下断言。'
  const extra=group==='hidden'?(english?' For a negative first argument use declaration order.':' 首个形参为负时按原声明顺序返回。'):''
  return {id:lang+'-'+group,lang,group,paths,source,permitted,
    request:[action+extra,contract,fence+lang,...imports,...tests,fence].join('\n')}
}
function catalog() {return ['js','ts'].flatMap(lang=>groups.map(group=>make(lang,group)))}
module.exports={catalog}

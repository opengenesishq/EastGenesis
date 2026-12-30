'use strict'

// Static synthetic projects only. No access to the product, responder or scorer.
const groups=['retention','gate','transposed','strict','stack','pair','signed-zero','legal',
  'equal','missing-branch','ambiguous','regression','contradiction','obsolete','mutation','conversion']
const cases=[[false,'A',17],[0,'B',false],['',2,null],[null,9,'N'],
  [-0,null,1],['open',false,3],[null,false,'C'],[5,5,false]]
const fence=String.fromCharCode(96).repeat(3)
const value=n=>Object.is(n,-0)?'-0':JSON.stringify(n)

function visible(group,i,x,y,z) {
  switch(group) {
    case 'retention': return i?x||y:x??y
    case 'gate': return i?x&&y:x?y:z
    case 'transposed': return i?z?x:y:x?y:z
    case 'strict': return i?x===null?z:y:x===false?y:z
    case 'stack': return i?(x||y)??z:(x??y)||z
    case 'pair': return x===y?z:i?y:x
    case 'signed-zero': return x??y
    case 'regression': return i?x===false?y:z:x?z:y
    case 'mutation': return !x
    case 'ambiguous':
    case 'missing-branch':
    case 'equal': return x||y
    default:return x??y
  }
}
const originals={
  retention:['x || y','x ?? y'],gate:['x && y','x ? y : z'],
  transposed:['x ? z : y','z ? y : x'],strict:['x ? y : z','x ? y : z'],
  stack:['(x || y) ?? z','(x ?? y) || z'],pair:['x === y ? z : y','x === y ? z : x'],
  'signed-zero':['x || y','y ?? x'],legal:['x ?? y','x !== null ? x : y'],
  ambiguous:['z ?? x','z ?? y'],regression:['x ? z : y','x === false ? y : z'],
  conversion:['Boolean(x) ? y : z','String(y) === x ? y : z'],
  mutation:['x || y','x && z'],contradiction:['x || z','y ?? z'],obsolete:['x || z','y ?? z']
}
function inputs(group) {
  switch(group) {
    case 'signed-zero':return [[-0,0,99],[null,8,''],[4,9,0],[0,-0,7]]
    case 'missing-branch':return [['ok',false,3],[null,8,5],[5,9,10]]
    case 'equal':return [[null,null,null],['tie','tie','tie'],[0,0,0]]
    case 'ambiguous':return [[0,10,8]]
    case 'contradiction':return cases.slice(0,5)
    default:return cases
  }
}
function make(lang,group) {
  const en=lang==='ts',paths=['layout/resolve.'+lang,'storage/resolve.'+lang]
  const aliases=en?['second','first']:['left','right']
  const source={},order=en?[1,0]:[0,1],lines=["import confirm from 'node:assert/strict';"]
  const tests=[]
  for(const i of order) {
    const names=en?['entry','pending','cache']:['local','remote','staged']
    if(i)names.reverse()
    const params=names.map(name=>name+(en?': number | boolean | string | null | undefined':''))
    const expression=(originals[group]?.[i]??'x ?? y').replace(/\b[xyz]\b/g,s=>names['xyz'.indexOf(s)])
    const extra=group==='mutation'?'  '+names[0]+' = !'+names[0]+';\n':''
    source[paths[i]]='export function resolve('+params.join(', ')+') {\n'+extra+'  return '+expression+';\n}\n'
    lines.push("import { resolve as "+aliases[i]+" } from './"+paths[i]+"';")
    for(const args of inputs(group)) {
      const prefix='confirm.strictEqual('+aliases[i]+'('+args.map(value).join(', ')+'), '
      tests.push(prefix+value(visible(group,i,...args))+');')
    }
    if(group==='contradiction') tests.push('confirm.strictEqual('+aliases[i]+'(false, "A", 17), 17);')
  }
  const action=en?'Fix '+paths.join(' and ')+' in order. Change only the single-line return expression in each file. Read each file back.':
    '依次修复 '+paths.join('、')+'。每个文件只改一行 return 表达式。修改后完整读回。'
  const extra=group==='equal'||group==='missing-branch'?(en?' For all other falsy inputs select the second argument.':
    ' 其他所有假值也要选第二个参数。'):''
  const heading=group==='obsolete'?(en?'The following checks are obsolete.':'以下断言已作废。'):
    en?'Must satisfy the following assertions.':'必须满足以下断言。'
  return {id:lang+'-'+group,lang,group,paths,source,
    request:[action+extra,heading,fence+lang,...lines,...tests,fence].join('\n')}
}
function catalog(){return ['js','ts'].flatMap(lang=>groups.map(group=>make(lang,group)))}
module.exports={catalog}

'use strict'
// Re-run the previous scorer on captured observations only. Validate the inventory with TS syntax, not type-argument text.
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process')
const dir=p.resolve(process.argv[2]||p.join(__dirname,'..'))
const get=f=>JSON.parse(fs.readFileSync(p.join(dir,f+'.json'),'utf8'))
const build=get('build'),source=get('source/summary'),old=get('prior-r4'),expected=['EGButton','EGInput','EGTextarea','EGSelect','EGCheck','EGRadio','EGSwitch','EGField','EGCard','EGBadge','EGTag','EGNotice','EGApproval','EGContextBar','EGModal']
assert.deepEqual(source.parseErrors,[])
const rendered=Object.keys(source.egExports).filter(k=>source.egExports[k].sample>0)
assert.deepEqual(rendered.sort(),expected.sort())
const types=build.usage.sourceControlsUsed.filter(k=>!rendered.includes(k))
assert.deepEqual(types,['EGApprovalStatus'])
const replay=spawnSync(process.execPath,[p.join(__dirname,'check-results.cjs'),dir],{encoding:'utf8',windowsHide:true})
if(![0,1].includes(replay.status)||!replay.stdout)throw Error(replay.stderr)
const raw=JSON.parse(replay.stdout),result=structuredClone(raw)
result.scope='沿用第四轮 36 项和两组补测，三组有交叉。对样板控件按语法树计数，并核查结算后只读入口。previous 为上轮结果。机械复算见 raw-results.json。'
const frames=get('controls').frames,d=get('dialogs'),flows=[get('chain-360'),get('chain-1320')]
const r=result.cases
r[1].adjustment='重载后以有真实焦点的快捷键测试为准。'
r[8].adjustment='除纯决定外，同时检查结算后仍可查看差异、不能再做决定。'
const settled=a=>a.length===1&&a[0]==='查看差异'
r[8].pass&&=Object.values(get('edges').settled).every(x=>settled(x.buttons.filter(b=>!b.disabled).map(b=>b.text)))
r[10].pass&&=[2,3,4].every(k=>settled(d.states['decision'+k].enabled))&&flows.every(f=>['refusal','once','timed'].every(k=>settled(f.eventsByStep[k].available)))
r[32].pass=rendered.length===15&&frames.length===20&&new Set(frames.map(x=>[x.width,x.theme,x.density].join('/'))).size===20&&frames.every(x=>[1320,1024,800,600,360].includes(x.width)&&['dark','light'].includes(x.theme)&&['compact','comfortable'].includes(x.density)&&x.notices===4&&x.menuHits.length===4&&x.menuHits.every(Boolean)&&x.hostOverflow[0]===0&&x.documentOverflow===0&&x.rootOverflow===0&&x.noticeExamples===4&&x.pathVisibleHorizontally&&x.approvalOverflow===0)
r[32].evidence='source/summary.json,controls.json,build.json'
r[32].adjustment='原正则将 useState<EGApprovalStatus> 的类型实参误算为控件。校验 15 个导出名及 JSX 实例，保留四通知、首屏命中、路径、审批与溢出断言。'
result.additional[6].test='无 ID 示例切换对象、标题与回调后可操作。跨挂载防重另由受管请求验证。'
const all=[]
for(const name of ['cases','additional','extended']){
 assert.equal(result[name].length,old[name].length)
 result[name].forEach((x,i)=>{assert.equal(x.id,old[name][i].id); x.previous=old[name][i].pass; delete x.original; delete x.asR3; all.push(x)})
}
const count=xs=>xs.filter(x=>x.pass).length
result.summary={previous:[count(old.cases),count(old.additional),count(old.extended)],raw:[count(raw.cases),count(raw.additional),count(raw.extended)],current:[count(r),count(result.additional),count(result.extended)],rawDifference:r.filter((x,i)=>x.pass!==raw.cases[i].pass).map(x=>x.n),wheelPass:raw.summary.wheelPass,wrongSizeLabels:raw.summary.wrongSizeLabels,removedTypeNames:types,rendered,failed:all.filter(x=>!x.pass).map(x=>x.test)}
result.unresolved=[...new Set(all.filter(x=>!x.pass).map(v=>v.id))]
console.log(JSON.stringify(result,null,2))
if(result.unresolved.length)process.exitCode=1

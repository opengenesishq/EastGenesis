// Collect only the documented synthetic test outputs. Never read application profiles.
// node collect.cjs <isolated build> <fresh evidence path> <previous manifest> [investigation]
'use strict'
const fs = require('node:fs'), p = require('node:path'), assert = require('node:assert/strict')
const hash = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex')
const read = file => fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')
const json = file => JSON.parse(read(file))
const cut = p.resolve(process.argv[2]), dir = p.resolve(process.argv[3]), base = json(process.argv[4])
const prior = process.argv[5] === 'investigation'
fs.mkdirSync(dir,{recursive:true})
const clean = value => {
  if (typeof value === 'string') return value.replace(/C:[\\/]+Users[\\/]+[^\\/]+[\\/]+AppData[\\/]+Local[\\/]+Temp[\\/]+/gi,'<temp>/')
    .replace(/C:[\\/]+Users[\\/]+[^\\/\s"]+/gi,'<profile>')
  if(Array.isArray(value)) return value.map(clean)
  if(value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v])=>[clean(k),clean(v)]))
  return value
}
const write = (name,data) => {
  const file=p.join(dir,name)
  fs.mkdirSync(p.dirname(file),{recursive:true})
  fs.writeFileSync(file, typeof data==='string'? clean(data) : JSON.stringify(clean(data),null,2)+'\n')
}
const groups = [
  ['','ready','类型与构建'],['-review','primary','原审查'],['-approval','approval','临时授权'],
  ['-bill','special','改稿与计费'],['-edit','experience','编辑与审批'],['-routes','allprovider','续聊与连接'],
  ['-verify','resilience','首次启动与恢复'],['','all','默认回归'],['-core','suite','专项回归']
]
const pkg=json(cut+'/package.json')
function hashes(root,names) {
  const files = {}
  function visit(key) {
    const f=p.join(root,key), info=fs.lstatSync(f)
    if(info.isDirectory()) for(const x of fs.readdirSync(f).sort()) visit(key+'/'+x)
    else {assert(info.isFile(),key);files[key]=hash(fs.readFileSync(f))}
  }
  for(const n of names) visit(n)
  return Object.fromEntries(Object.keys(files).sort().map(k=>[k,files[k]]))
}
const roots=['src','scripts','resources','package.json','package-lock.json','electron.vite.config.ts','tsconfig.node.json','tsconfig.web.json']
const files=hashes(cut,roots),output=hashes(cut,['out']),inputRootSha256=hash(JSON.stringify(files))
const checks=Array.from(new Set(groups.map(([suffix])=>suffix)))
for(const suffix of checks) {
  assert.deepEqual(hashes(cut+suffix,roots),files,suffix+' inputs')
  assert.deepEqual(hashes(cut+suffix,['out']),output,suffix+' outputs')
}
if (!prior) {
  const workspace=hashes(process.cwd(),roots)
  const delta=Array.from(new Set([...Object.keys(workspace),...Object.keys(files)])).sort().filter(n=>workspace[n]!==files[n])
  if (delta.length) console.log('Later workspace edits need their own checks',delta)
}
write('manifest.json',{kind:'local-isolated-build',inputRootSha256,checks:checks.map(x=>x||'base'),files,output})
const differences=Array.from(new Set([...Object.keys(files),...Object.keys(base.files)])).sort().filter(n=>files[n]!==base.files[n])
write('changes.csv','\uFEFF文件,状态,改前 SHA-256,候选 SHA-256\r\n'+differences.map(n=>
  [n,base.files[n]?files[n]?'修改':'移除':'新增',base.files[n],files[n]].join(',')).join('\r\n')+'\r\n')
const runs=[], logs={}
for(const [suffix,kind,set] of groups) {
  const home=cut+suffix
  const records=json(home+'/'+kind+'-run.json')
  assert.equal(records.length,({primary:31,special:2,ready:2})[kind]||1,kind)
  for(const item of records) {
    const text=read(home+'/logs/'+item.id+'.txt')
    const row={...item,set,logSha256:hash(text)}
    assert(!logs[item.id],item.id)
    logs[item.id]=text
    if(kind==='all'||kind==='suite'){
      const name=item.command.slice(8)
      row.groups=[...pkg.scripts[name].matchAll(/npm run ([\w:_-]+)/g)].map(m=>m[1])
      const calls=[...text.matchAll(/^> caogen@\S+ (\S+)/gm)].map(m=>m[1])
      assert.equal(calls.shift(),name)
      row.invoked=calls.filter(s=>row.groups.includes(s))
      row.nested=calls.filter(s=>!row.groups.includes(s))
      if(!row.code) assert.deepEqual(row.invoked,row.groups,name)
    }
    if(['all','suite','special','resilience','experience','allprovider'].includes(kind)){
      const lines=text.split(/\r?\n/).filter(line=> /^(?:> caogen@|PASS |FAIL |✔ |ℹ |✖ |Agent resilience|First-save restart|Offline history:|Task title checks|revision draft archive:|Billing reconciliation|Task budget summary|Context assembly checks|context pack Electron|Mission compilation UI|plan confirmation UI|replay:|extra:|REL-0|\[storage\])/.test(line) && line.length<270)
      write(item.id+'-summary.txt',lines.join('\n')+'\n')
    }
    runs.push(row)
  }
}
assert.equal(runs.length,41)
write('runs.json',runs)
write('commands.csv','\uFEFF分组,命令,退出码,耗时毫秒,日志摘要 SHA-256\r\n'+runs.map(r=>[r.set,r.command,r.code,r.ms,r.logSha256].join(',')).join('\r\n')+'\r\n')
const failures=runs.filter(r=>r.code!==0||r.signal).map(r=>r.id)
console.log(JSON.stringify({inputs:Object.keys(files).length,outputs:Object.keys(output).length,differences:differences.length,added:differences.filter(n=>!base.files[n]).length,inputRootSha256,commands:runs.length,failures}))
if (!prior) assert.deepEqual(failures,[])
const blocks=text=>Array.from(text.matchAll(/^\{\r?\n[\s\S]*?^\}\s*$/gm),m=>JSON.parse(m[0]))
function passed(rows,n,file) {assert.equal(rows.length,n,file);assert(rows.every(r=>r.passed===true),file)}
function unique(base,prefix) {
  const names=fs.readdirSync(base).filter(n=>n.startsWith(prefix))
  assert.equal(names.length,1,prefix)
  return p.join(base,names[0])
}
const revised=blocks(logs['npm_test_session-requirement-revision_required']).find(x=>x.main&&x.checks)
assert(revised)
write('revised-context.json',revised)
if(!prior) passed(revised.checks,3,'revisions')
for(const [tag,name,n] of [['-edit','revision',15],['-bill','interrupt',3]]) {
  const where=unique(cut+tag+'/tmp','eg-'+name+'-results-')
  const meta=json(p.join(where,'manifest.json'))
  const results=fs.readdirSync(where).filter(f=>f!=='manifest.json'&&f.endsWith('.json')).map(f=>json(p.join(where,f)))
  write(name==='interrupt'?'interrupts.json':'edits.json',{meta,results})
  if(!prior||name==='interrupt') passed(results,n,name)
}
const approval=blocks(logs['npm_test_approval-continuity_required']).filter(x=>x.mode)
passed(approval,9,'approval')
write('approval-continuity.json',approval)
const variants=blocks(logs['npm_test_agent-experience_required']).filter(x=>x.mode)
if(!prior) passed(variants,4,'experience')
write('agent-experience.json',variants)
const routeDir=cut+'-routes/provider-full/'
const routes=fs.readdirSync(routeDir).filter(n=>n.endsWith('.json')).map(n=>json(routeDir+n))
passed(routes,25,'routes')
write('provider-scenarios.json',routes)
const [deadline,budget]=blocks(logs['npm_test_task-billing_required']).filter(r=>r.stage==='complete')
assert(deadline.passed&&budget.passed)
assert(logs['npm_test_task-billing_required'].includes('Billing reconciliation 41/41 passed, 0 external transports'))
write('deadline-restart.json',deadline)
write('budget-electron.json',budget)
const view=json(unique(cut+'-bill/tmp','eg-budget-ui-')+'/report.json')
assert.equal(view.checks.length,38)
assert.equal(view.problems.length,0)
write('budget-view.json',view)
const recovery=unique(cut+'-verify/tmp','eg-resilience-')
const rr=json(recovery+'/runs.json')
assert(rr.runs.length>=6&&rr.runs.every(r=>r.code===0&&r.signal===null))
assert.deepEqual(rr.skipped,[])
const restored=json(recovery+'/offline/summary.json')
const booleans=Object.values(restored.checks).flatMap(v=>Object.values(v))
assert(restored.passed&&booleans.length===83&&booleans.every(b=>b===true))
assert.equal(json(recovery+'/restart/summary.json').passed,4)
assert.equal(json(recovery+'/title/report.json').checks.length,339)
assert(json(recovery+'/history.json').checks.length>=44)
for(const name of fs.readdirSync(recovery,{recursive:true})){
  const from=p.join(recovery,name)
  if(name.endsWith('.json')) write('resilience/'+name,json(from))
  if(name.endsWith('.png')) {
    const to=p.join(dir,'resilience',name)
    fs.mkdirSync(p.dirname(to),{recursive:true})
    fs.copyFileSync(from,to)
  }
}
for(const name of ['baseline','release-workflow-contract','provider-restart-recheck','goal-contract','context-pack-electron-runtime','project-goal-preparation','project-goal-start','project-goal-submission','goal-intake','plan-confirmation-ui','mission-compile-ui']){
  const folder=cut+(['baseline','release-workflow-contract','provider-restart-recheck'].includes(name)?'':'-review')+'/test-results/'+name
  const report=json(folder+'/latest.json')
  if(name==='provider-restart-recheck') {
    if (!prior) {
      assert(!logs.npm_test.includes('[storage] First launch verification failed'))
      assert(report.ok && report.pass===report.total && report.total===10)
    }
  } else assert(['pass','passed'].includes(report.status),name)
  if(name==='release-workflow-contract') assert(report.checks.length>=345&&report.checks.every(t=>t.status==='passed')&&!report.releaseClaim)
  write(name+'.json',report)
  if(name==='goal-contract') for(const n of fs.readdirSync(report.runDir).filter(n=>n.endsWith('.png'))) fs.copyFileSync(p.join(report.runDir,n),p.join(dir,n))
  if(name.endsWith('-ui')) for(const n of fs.readdirSync(folder).filter(n=>n.endsWith('.png'))) fs.copyFileSync(p.join(folder,n),p.join(dir,n.replace(/^nested-[a-f0-9-]{36}-/,'')))
}
for(const name of ['strict-restart.json','restart-probe.json']){
  const doc=json(cut+'-review/'+name)
  assert.equal(doc.cases.length,3)
  delete doc.resultPath
  write(name,doc)
}
console.log('Collected', runs.filter(r=>r.code===0).length,'successful command records,',rr.runs.length,'recovery groups,',booleans.length,'offline assertions.')
if(!prior){
  const local=json(cut+'-review/test-results/local-plan-session/latest.json')
  assert(local.status==='passed' && local.checks.length>=28 && local.fetchCalls===0 && !local.providerCalls)
  write('local-plan.json',local)
  const sidebar=json(cut+'-core/test-results/sidebar-history/latest.json')
  assert.equal(sidebar.status,'passed')
  write('sidebar.json',sidebar)
  const auxiliary=name=>json(p.join(dir,name+'.json'))
  const compact=auxiliary('compact/report'), offline=auxiliary('offline-ui/result'), palette=auxiliary('palette')
  assert(compact.checks.length===296 && compact.checks.every(c=>c.ok) && compact.cases.every(c=>c.inspect.typed===422 && c.inspect.chat>=72))
  assert(offline.stage==='passed' && offline.checks.length===26 && offline.checks.every(c=>c.passed&&c.sent===0&&c.retained))
  assert(palette.checks.length===20 && !palette.errors.length)
  for(const q of [compact,offline]) assert(!q.errors.length && !q.warnings.length && !(q.requests||q.network).length)
  assert.equal(auxiliary('month-boundary').checks.length,16)
  const cap=auxiliary('shared-budget-verified')
  assert(cap.limitUsd===10 && cap.hours===24 && cap.externalAttempts===0 && cap.billedKinds.model+cap.billedKinds.media===128)
  assert.equal(auxiliary('controls').errors.length,0)
}


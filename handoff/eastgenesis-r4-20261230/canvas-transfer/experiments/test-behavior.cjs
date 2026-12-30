'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const compare=require('./behavior-change.cjs')
const names=['a','b','c']
const results=[]
const check=(id,before,after,state,args=names)=>{
  const result=compare(before,after,args)
  assert.equal(result.state,state,id)
  results.push({id,...result})
}
for(const [name,left,right] of [
  ['or to conditional','a||b','a?a:b'],
  ['and to conditional','a&&b','a?b:a'],
  ['nested identical','a?b:c','!a?c:b'],
  ['conditional prior fallback','a||b','a===null?b:(a||b)'],
  ['truth preserving redundant gate','a&&b','a===false?false:a&&b'],
  ['nullish recheck','a??b','a===null?b:a??b'],
  ['combined branches','a&&(b||c)','!a?a:b?b:c'],
  ['literal order','a===3?b:a','3!==a?a:b'],
  ['empty text','a===""?b:a','""===a?b:a'],
  ['negated decision','a?true:false','!!a'],
  ['identity','a','(a)'],
  ['truthy to bool','a||true','a?a:true']
])check(name,left,right,'same')
for(const [name,left,right] of [
  ['truth vs nullish','a||b','a??b'],
  ['null vs undefined','a??b','a===null?b:a'],
  ['string zero','a==="0"?b:a','a===0?b:a'],
  ['signed zero','a','a===0?0:a'],
  ['false branch','a?b:c','a?c:b'],
  ['alias fallback','a||b','a||c'],
  ['logical and','a&&b','a||b'],
  ['null retained','a','a===null?b:a'],
  ['truthy non-bool','a===true?b:c','a?b:c'],
  ['empty vs falsy','a===""?b:a','a||b']
])check(name,left,right,'different')
for(const [name,expr] of [
  ['function','a()'],['member','a.b'],['computed','a[b]'],['unknown','a||outside'],['assignment','a=b'],
  ['array','[a,b]'],['object','({a,b})'],['caller','new a(b)'],['function body','()=>a'],
  ['getter','({get x(){throw 1}}).x'],['unparenthesized','a??b||c'],['independent equality','a===b'],
  ['side effect','a++'],['trailing statement','a); b(); (a'],['math out of scope','a+b'],
  ['deep','!'.repeat(30)+'a'],['too long','a'.repeat(520)],['template','\x60x\x60'],['loose equality','a==null']
])check(name,'a',expr,'unsupported')
check('duplicate binding','a','a','unsupported',['a','a'])
check('too many bindings','a','a','unsupported',['a','b','c','d'])
check('large partition','a','a===1||a===2||a===3||a===4||a===5||a===6||a===7||a===8','unsupported')
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
const root=path.resolve(process.argv[2])
const read=file=>fs.readFileSync(path.join(root,file))
const row=JSON.parse(read('live-first/results.json')),tools=JSON.parse(read('live-first/tool-checks.json'))
assert.equal(hash(read('live-first/results.json')),tools.results)
assert.equal(tools.results,'c6d8674974bed2718e6a052e9faf3348b5a7d276eca6d0f961171901a6a50c14')
const temp=fs.realpathSync(require('node:os').tmpdir())
const dirs=fs.readdirSync(temp).filter(s=>/^eg-blind-[a-zA-Z0-9]{6}$/.test(s)).filter(s=>{
  const f=fs.lstatSync(path.join(temp,s))
  return f.isDirectory() && f.birthtimeMs>=Date.parse(row.startedAt)&&f.birthtimeMs<=Date.parse(row.finishedAt)
})
assert.equal(dirs.length,1)
const logs=path.join(temp,dirs[0],'CAOGEN_USER_DATA_DIR','transcripts')
assert.equal(fs.realpathSync(logs),logs)
const entries=fs.readdirSync(logs)
assert(entries.length===1 && /^openai-[a-f0-9-]+\.jsonl$/.test(entries[0]))
const transcript=fs.readFileSync(path.join(logs,entries[0]))
assert.equal(hash(transcript),tools.logDigest)
const actions=transcript.toString('utf8').trim().split('\n').map(l=>JSON.parse(l).event).filter(e=>e.kind==='tool-result')
const step=i=>{
  const result=JSON.parse(actions[i].content)
  assert.equal(hash(result.material),tools.actions[i].digest)
  return result
}
const source=page=>page.material.split(/\r?\n/)[3].match(/^  return (.+);$/)[1]
const trial=[]
for(let n=0;n<3;n++){
  const before=step(n*3),saved=step(n*3+2)
  assert.equal(before.source,saved.source)
  const value=compare(source(before),source(saved),before.currentFunction.parameters)
  trial.push({file:n+1,...value})
}
const report={script:hash(fs.readFileSync(path.join(__dirname,'behavior-change.cjs'))),test:hash(fs.readFileSync(__filename)),
  sample:tools.results,n:results.length,results,trial}
if(process.argv[3])fs.writeFileSync(path.join(__dirname,process.argv[3]),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log({n:results.length,trial})
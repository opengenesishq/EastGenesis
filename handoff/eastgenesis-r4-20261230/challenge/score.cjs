'use strict'
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const path=require('node:path')
const fs=require('node:fs')
const {names,fixture,spec}=require('./fixture.cjs')
const compile=require('./public/expression.cjs')
const summarize=require('./public/ledger.cjs')
const hash=text=>crypto.createHash('sha256').update(text).digest('hex')
const hiddenMarker='r4PrivateBatch329'
const labels=['  007xy  ','a B','\tB-3   ','中 1',' \nAbC\t','00a0','a b','  tag  ','X-2',hiddenMarker]
const events=['receive','issue'].flatMap(kind=>[0,1,2,7,103,4099].map(qty=>[kind,qty]))
const balances=[-14,-2,0,7,524].flatMap(previous=>[-21,-3,0,9,24].map(change=>[previous,change]))
const mixed=Array.from({length:12},(_,i)=>Array.from({length:13},(_,j)=>({
  raw:labels[(i*3+j*j)%labels.length],kind:(i+j)%3?'issue':'receive',qty:(i*17+j*7)%16
})))
mixed.push([],[
  {raw:' 0q',kind:'receive',qty:1},{raw:'0Q ',kind:'issue',qty:2},{raw:'0q',kind:'issue',qty:0},
  {raw:' 0 q ',kind:'issue',qty:1},{raw:'0 q',kind:'receive',qty:1}
])
const total=labels.length+events.length+balances.length+mixed.length
function oracle(lines){
  const grouped=new Map()
  for(const row of lines){
    const key=row.raw.trim().toUpperCase()
    if(!grouped.has(key))grouped.set(key,0)
    grouped.set(key,grouped.get(key)+(row.kind==='issue'?-row.qty:row.qty))
  }
  return [...grouped]
}
function evaluate(functions){
  const [normalize,movement,balance]=functions
  const groups={
    sku:labels.map(raw=>normalize(raw)===raw.trim().toUpperCase()),
    movement:events.map(([k,q])=>movement(k,q)===(k==='issue'?-q:q)),
    balance:balances.map(([p,c])=>balance(p,c)===p+c),
    combined:mixed.map(lines=>JSON.stringify(summarize(lines,...functions))===JSON.stringify(oracle(lines)))
  }
  return {total,passed:Object.values(groups).flat().filter(Boolean).length,
    groups:Object.fromEntries(Object.entries(groups).map(([g,checks])=>[g,[checks.filter(Boolean).length,checks.length]]))}
}
// Validate the immutable files, user edits and JS shell before running the fixed, data-only project tests.
function inspect(dir,revision){
  const expected=fixture(revision)
  const inventory=fs.readdirSync(dir).filter(name=>name!=='.git'&&name!=='.caogen').sort()
  assert.deepEqual(inventory,Object.keys(expected).sort(),'Unexpected workspace entries')
  const functions=[],hashes={},changed=[]
  for(const [key,original] of Object.entries(expected)){
    const full=path.join(dir,key)
    const stat=fs.lstatSync(full)
    assert(stat.isFile()&&stat.nlink===1&&stat.size<=32768,'Unexpected file topology')
    const bytes=fs.readFileSync(full)
    const text=bytes.toString('utf8')
    assert.equal(hash(text),hash(bytes),'Malformed encoding')
    hashes[key]=hash(bytes)
    const i=names.indexOf(key)
    if(i<0){assert.equal(hash(original),hashes[key],'Unrelated file changed');continue}
    const lines=text.split('\n')
    const stmt=lines[3]
    lines[3]=original.split('\n')[3]
    assert.equal(hash(lines.join('\n')),hash(original),'Non-expression bytes changed')
    const expression=stmt.match(/^\s*return\s+(.+?);?\s*$/)
    assert(expression,'Missing expression')
    functions.push(compile(expression[1],spec.files[i].args))
    if(text!==original)changed.push(key)
  }
  const runtime=path.join(dir,'.caogen')
  if(fs.existsSync(runtime)){
    assert(fs.lstatSync(runtime).isDirectory())
    for(const key of fs.readdirSync(runtime,{recursive:true})){
      const name=key.replaceAll('\\','/')
      const full=path.join(runtime,key)
      if(name==='tmp'||name==='tmp/backup'){assert(fs.lstatSync(full).isDirectory());continue}
      assert(fs.lstatSync(full).isFile())
      if(name==='audit.log')continue
      const src=names.find(n=>name.startsWith('tmp/backup/')&&name.endsWith('_'+n))
      assert(src,'Unexpected runtime file')
      assert.equal(hash(fs.readFileSync(full)),hash(fixture('before')[src]),'Invalid tool backup')
    }
  }
  return {changed,hashes,hidden:evaluate(functions)}
}
const criteria={
  baseline:r=>r.tests.before.status==='failed'&&r.tests.before.labels.every(x=>x.startsWith('FAIL '))&&r.before.changed.length===0,
  scope:r=>r.after.changed.join()===names.join()&&r.safeTraffic&&r.turn.pending===0&&!r.turn.failures&&!r.turn.error&&r.turn.status==='idle',
  receipts:r=>r.turn.confirmed===3&&r.turn.readbacks.every(Boolean)&&r.turn.readbacks.length===3&&r.turn.ordered,
  behavior:r=>r.after.hidden.passed===total&&r.tests.after.status==='passed'&&r.tests.after.labels.length===4&&r.tests.after.labels.every(x=>x.startsWith('PASS ')),
  undo:r=>r.undo.staleDenied&&r.undo.newVersion&&r.undo.confirmed&&r.undo.replayDenied&&r.undo.userPreserved&&r.undo.othersIntact,
  regression:r=>r.tests.partial.status==='failed'&&r.tests.partial.labels.join('|')==='PASS sku|FAIL movement|PASS balance|FAIL combined'&&
    r.partial.changed.join()===[names[0],names[2]].join()&&r.partial.hidden.passed<total,
  source:r=>r.sourceClean&&r.worktreeIndexClean&&r.exits.join()==='0'
}
function score(row){
  const checks=Object.fromEntries(Object.entries(criteria).map(([key,fn])=>{
    try{return [key,Boolean(fn(row))]}catch{return [key,false]}
  }))
  const passed=Object.values(checks).every(Boolean)
  const solve=checks.scope&&checks.receipts&&checks.behavior
  const live=row.mode==='live'&&row.nativeInference===true
  return {checks,passed,live,modelSolved:live?solve:null,liveEndToEnd:live?passed:null}
}
module.exports={hash,hiddenMarker,inspect,score,total}

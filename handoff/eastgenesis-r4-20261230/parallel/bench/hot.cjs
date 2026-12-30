'use strict'
// Run the same immutable workloads against the two experimental copies.
// Substitute class loading, labels and pin validation only.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const {createRequire} = require('node:module')
const hash = x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const read = file=>fs.readFileSync(file)
const [kind,tag,rounds] = process.argv.slice(2)
assert(['bench','fairness','backlog','rolling'].includes(kind))
assert.match(tag,/^[a-z0-9-]{1,28}$/)
const output = path.join(__dirname,tag+'.json')
assert(!fs.existsSync(output))
const program = read(path.join(__dirname,kind+'.cjs')).toString()
const baseline = JSON.parse(read(path.join(__dirname,'turn2-files.json')))
const patch = JSON.parse(read(path.join(__dirname,'hot3-files.json')))
const roots = {first:'eg4-fair402-addon',second:'eg4-hot3-addon'}
const policy = 'src/shared/agent-capacity-policy.ts'
const stamp = {node:process.version,script:hash(read(__filename)),workload:hash(program)}
function load(tag) {
  const root=fs.realpathSync(path.join(os.tmpdir(),roots[tag]))
  const original=JSON.parse(read(path.join(root,'manifest.json')))
  assert.equal(original.inputGroupDigest,baseline.base)
  const compiler=createRequire(path.join(root,'package.json'))('esbuild')
  const files={}
  for(const e of patch.changed) {
    files[e.file]=hash(read(path.join(root,e.file)))
    assert.equal(files[e.file],e[tag==='first'?'before':'after'])
    assert.equal(e.before,baseline.changed.find(row=>row.file===e.file).after)
  }
  files[policy]=hash(read(path.join(root,policy)))
  assert.equal(files[policy],original.files[policy])
  const pin={files,compiler:compiler.version}
  if(stamp[tag])assert.deepEqual(stamp[tag],pin)
  stamp[tag]=pin
  const compiled=(file,shared)=>{
    const bytes=read(path.join(root,file))
    assert.equal(hash(bytes),files[file])
    const mod={exports:{}}
    const {code}=compiler.transformSync(bytes.toString(),{target:'node24',loader:'ts',format:'cjs'})
    new Function('module','exports','require',code)(mod,mod.exports,id=>{
      assert.equal(id,'../../shared/agent-capacity-policy')
      assert(shared)
      return shared
    })
    return mod.exports
  }
  const shared=compiled(policy)
  return {...compiled(patch.changed[0].file,shared),...compiled(patch.changed[1].file,shared)}
}
const api={first:load('first'),second:load('second')}
const check=()=>{load('first');load('second');return JSON.parse(JSON.stringify(stamp))}
const save=data=>{
  check()
  fs.writeFileSync(output,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
}
if(kind==='backlog'||kind==='rolling'){
  const begin=program.indexOf('async function '+(kind==='backlog'?'simulate':'measure')+'(')
  const end=program.indexOf('async function main(')
  assert(begin>0&&end>begin)
  const fn=program.slice(begin,end)
  const exercise=new Function('assert','performance','load',fn+';return '+(kind==='backlog'?'simulate':'measure'))(
    assert,require('node:perf_hooks').performance,k=>api[k])
  async function run() {
    const rows=[]
    if(kind==='rolling'){
      for(const key of ['first','second']){
        const record=await exercise(key,36)
        assert.equal(record.firstDPosition,9)
        if(rows.length)assert.deepEqual(record,rows[0].record)
        rows.push({key,record})
      }
    }else{
      for(const n of [4,12,33,64]){
        for(const reversed of [false,true]){
          const reps=Number(rounds||5)
          assert(Number.isInteger(reps)&&reps>0&&reps<=21)
          const row={n,reversed,first:[],second:[]}
          for(let rep=0;rep<reps;rep++){
            for(const key of (rep%2?['second','first']:['first','second'])){
              const record=await exercise(api[key],n,reversed)
              assert(record.orderPreserved&&record.total===n&&record.peak===3)
              if(row[key].length)assert.equal(record.viewCalls,row[key][0].viewCalls)
              row[key].push(record)
            }
          }
          const middle=xs=>xs.map(x=>x.elapsedMs).sort((a,b)=>a-b)[Math.floor(reps/2)]
          console.log(n,reversed,row.first[0].viewCalls,row.second[0].viewCalls,middle(row.first),middle(row.second))
          if(n>=33)assert(row.second[0].viewCalls<row.first[0].viewCalls)
          rows.push(row)
        }
      }
    }
    save({status:'passed',kind,generatedAt:new Date().toISOString(),identity:stamp,rows})
  }
  run().catch(err=>{console.error(err);process.exitCode=1})
}else{
  const data=program.replace(/\br402\b/g,'second').replace(/\br3\b/g,'first')
  const loader={load:name=>api[name],inputs:check,output:()=>save}
  process.argv=[process.execPath,kind+'.cjs',tag,rounds]
  new Function('require','process',data)(id=>id==='./loader.cjs'?loader:require(id),process)
}

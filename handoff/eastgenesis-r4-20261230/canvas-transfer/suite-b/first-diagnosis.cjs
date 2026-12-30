'use strict'
// Isolate which input classes explain the frozen score. Use only the
// approved synthetic readbacks and the restricted expression interpreter.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os')
const assert=require('node:assert/strict')
const {hash}=require('./score.cjs')
const {spec,names}=require('./fixture.cjs')
const compile=require('./public/expression.cjs')
const summarize=require('./public/ledger.cjs')
const lock=require('./freeze.cjs')()
const bytes=name=>fs.readFileSync(path.join(__dirname,name))
const read=name=>JSON.parse(bytes(name).toString('utf8'))
const tools=read('live-first/tool-checks.json'),data=read('live-first/results.json')
const source={script:hash(fs.readFileSync(__filename)),lock:lock.digest,
  results:hash(bytes('live-first/results.json')),tools:hash(bytes('live-first/tool-checks.json'))}
assert.equal(source.results,tools.results)
assert.equal(source.results,read('checks.json').live.hash)
assert.equal(data.modelPromptDigest,hash(spec.prompt))
const categories=['null','false','true','zero','negative','fraction','empty','blank','word','stringZero']
const drafts=[null,false,true,0,-2,0.5,'',' ','零','0']
const presets=[null,false,0,'',' ','preset']
const blank=()=>Object.fromEntries(categories.map(c=>[c,0]))
const expected=Object.fromEntries(['choose','combined'].map(key=>{
  const [passed,total]=data.after.hidden.groups[key]
  return [key,total-passed]
}))
function collect() {
  const tmp=fs.realpathSync(os.tmpdir())
  const options=fs.readdirSync(tmp).filter(s=>/^eg-blind-[a-zA-Z0-9]{6}$/.test(s)).filter(s=>{
    const f=fs.lstatSync(path.join(tmp,s))
    return f.isDirectory()&&f.birthtimeMs>=Date.parse(data.startedAt)&&f.birthtimeMs<=Date.parse(data.finishedAt)
  })
  assert.equal(options.length,1)
  const dir=path.join(tmp,options[0],'CAOGEN_USER_DATA_DIR','transcripts')
  assert.equal(fs.realpathSync(dir),dir)
  const files=fs.readdirSync(dir)
  assert(files.length===1&&/^openai-[a-f0-9-]+\.jsonl$/.test(files[0]))
  const log=fs.readFileSync(path.join(dir,files[0]))
  assert.equal(hash(log),tools.logDigest)
  const calls=log.toString('utf8').trim().split('\n').map(l=>JSON.parse(l).event).filter(e=>e.kind==='assistant-message').flatMap(e=>e.blocks).filter(b=>b.type==='tool_use')
  const results=log.toString('utf8').trim().split('\n').map(l=>JSON.parse(l).event).filter(e=>e.kind==='tool-result')
  const fns=names.map((name,i)=>{
    const position=3*i+2
    const page=JSON.parse(results[position].content)
    assert.equal(page.source,name)
    assert.equal(hash(page.material),data.after.hashes[name])
    assert.equal(hash(page.material),tools.actions[position].digest)
    const line=page.material.split(/\r?\n/)[3]
    const proposal=calls[position-1].input.replacements[0].new_str
    assert.equal(hash(proposal),tools.actions[position-1].proposal)
    assert.equal(line,'  '+proposal)
    const expr=line.match(/^  return (.+);$/)
    assert(expr)
    return compile(expr[1],spec.files[i].args)
  })
  const errors={choose:blank(),combined:blank()},totals={choose:0,combined:0}
  let chooseMatchesInputBaseline=true
  const before=compile(spec.files[0].initial,spec.files[0].args)
  for(const [i,draft] of drafts.entries()) for(const preset of presets) {
    const key=categories[i],value=draft===null?preset:draft
    const actual=fns[0](draft,preset)
    totals.choose++
    if(!Object.is(actual,before(draft,preset)))chooseMatchesInputBaseline=false
    if(!Object.is(actual,value))errors.choose[key]++
    for(const masked of [false,true]) for(const mark of ['','*',' ',0])
      for(const compact of [false,true]) for(const tip of ['tip',false,0]){
        const text=masked?mark:value
        const expected=text===''&&!compact?tip:text
        totals.combined++
        if(!Object.is(summarize({draft,preset,masked,mark,compact,tip},...fns),expected))errors.combined[key]++
      }
  }
  return {...source,totals,errors,chooseMatchesInputBaseline}
}
const name='first-diagnosis.json',seal=process.argv[2]==='seal'
const report=seal?collect():read(name)
for(const [k,v] of Object.entries(source))assert.equal(report[k],v)
for(const key of Object.keys(expected)){
  assert.deepEqual(Object.keys(report.errors[key]),categories)
  assert.equal(report.totals[key],data.after.hidden.groups[key][1])
  assert.equal(Object.values(report.errors[key]).reduce((n,r)=>n+r,0),expected[key])
}
if(seal)fs.writeFileSync(path.join(__dirname,name),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(report.errors,report.chooseMatchesInputBaseline)

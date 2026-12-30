'use strict'
// Independent diagnostic only. Does not import or evaluate generated code.
// On a complete frozen fixture, remove one known identity operation from an
// already-trimmed string in a fresh data-only copy. The original verdict stays.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const assert=require('node:assert/strict')
const {hash,inspect,score}=require('./score.cjs')
const {names,fixture,spec}=require('./fixture.cjs')
const lock=require('./freeze.cjs')()
const label=process.argv[2]
assert(/^live-[\w-]+$/.test(label))
const envelope=path.join(__dirname,label,'results.json')
const result=JSON.parse(fs.readFileSync(envelope,'utf8'))
assert.deepEqual(result.lock,lock)
assert.deepEqual(result.score,score(result))
assert(result.score.live && !result.score.passed && !result.after)
assert(result.rejectedFormat.length===names.length && result.rejectedFormat.every(f=>f.shellPreserved))
const folder=fs.realpathSync(process.argv[3])
const temp=fs.realpathSync(os.tmpdir())
assert(/^eg-blind-[a-zA-Z0-9]+[\\/]/.test(path.relative(temp,folder)))
const baseline=fixture('before')
const copy=fs.mkdtempSync(path.join(temp,'eg-cross-validation-'))
assert.deepEqual(fs.readdirSync(folder).filter(n=>!['.caogen','.git'].includes(n)).sort(),Object.keys(baseline).sort())
const replacement=String.raw`.trim().replace(/^\s+|\s+$/g, '')`
let changes=0
const inputs={}
for(const [name,original] of Object.entries(baseline)){
  const file=path.join(folder,name), stat=fs.lstatSync(file)
  assert(stat.isFile()&&stat.nlink===1&&stat.size<32768)
  const bytes=fs.readFileSync(file)
  inputs[name]=hash(bytes)
  let text=bytes.toString('utf8')
  assert(hash(text)===inputs[name])
  const index=names.indexOf(name)
  if(index<0)assert.equal(inputs[name],hash(original))
  else{
    const record=result.rejectedFormat[index]
    assert(record.name===name && inputs[name]===record.digest)
    const lines=text.split('\n')
    const line=lines[3]
    lines[3]=original.split('\n')[3]
    assert(hash(lines.join('\n'))===hash(original))
    if(record.expression==='unsupported'){
      // Accept exactly one supported parameter and a known chain of string
      // methods. No dynamic regex, arbitrary strings or user-defined methods.
      const argument=spec.files[index].args[0]
      assert(/^[a-zA-Z_]\w*$/.test(argument))
      const prefix='  return '+argument
      assert(line===prefix+replacement+'.toUpperCase();')
      lines[3]=line.replace(replacement,'.trim()')
      text=lines.join('\n')
      changes++
    }
  }
  fs.writeFileSync(path.join(copy,name),text,{flag:'wx'})
}
assert.equal(changes,1)
const samples=['',' ', '\n\t', 'Aa', '00 x', ' x   y ', '\r\n', '\u2028', '\u00a0', '\ufeff', '中', 'ß', '\u3000']
let tested=0
for(const a of samples)for(const b of samples)for(const c of samples){
  const clean=(a+b+c).trim()
  assert.equal(clean.replace(/^\s+|\s+$/g,''),clean)
  tested++
}
const normalized=inspect(copy,'before')
for(const name of Object.keys(baseline))assert.equal(hash(fs.readFileSync(path.join(folder,name))),inputs[name])
const report={
  lock,label,scope:'Post-hoc semantic diagnostic. The original syntax rejection, missing readback, absence of a public test run and official verdict are unchanged. No generated program was executed.',
  script:hash(fs.readFileSync(__filename)),result:hash(fs.readFileSync(envelope)),
  originalVerdict:result.score,originalHidden:null,originalInputs:inputs,originalReadbacks:result.turn.readbacks,
  identity:'After trim(), deleting initial and final whitespace is an identity on primitive strings. One exact built-in operation was removed from the data copy.',
  identitySamples:tested,normalized
}
if(process.argv[4]){
  assert(/^[\w-]+\.json$/.test(process.argv[4]))
  fs.writeFileSync(path.join(__dirname,process.argv[4]),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
}
console.log({label,official:result.score.passed,identitySamples:tested,behaviorOnly:normalized.hidden})

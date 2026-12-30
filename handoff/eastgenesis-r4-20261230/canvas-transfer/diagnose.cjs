'use strict'
// Recheck a synthetic fixture without loading or running generated modules.
// The TypeScript host exposes a single in-memory source file, no other files.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const assert=require('node:assert/strict'),ts=require('typescript')
const {hash,score}=require('./score.cjs')
const {spec,fixture,names}=require('./fixture.cjs')
const compile=require('./public/expression.cjs')
const lock=require('./freeze.cjs')()
const rowFile=path.join(__dirname,'live-first-r401','results.json')
const digest=file=>hash(fs.readFileSync(file))
const result=JSON.parse(fs.readFileSync(rowFile,'utf8'))
assert.deepEqual(score(result),result.score)
assert.deepEqual(result.lock,lock)
assert(result.score.live&&!result.score.modelSolved&&!result.after)
assert.equal(result.error.message,'Unknown parameter')
function staticCheck(file,text){
  const source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
  const options={noEmit:true,noLib:true,allowJs:true,checkJs:true,noResolve:true,types:[]}
  const host={
    getSourceFile:name=>name===file?source:undefined,fileExists:name=>name===file,
    readFile:name=>name===file?text:undefined,writeFile:()=>{throw Error('No emit')},
    getDefaultLibFileName:()=>'',getCurrentDirectory:()=>'',getDirectories:()=>[],
    getCanonicalFileName:name=>name,useCaseSensitiveFileNames:()=>true,getNewLine:()=>'\n'
  }
  const program=ts.createProgram([file],options,host)
  assert.equal(program.getSyntacticDiagnostics(source).length,0)
  const known=new Set(spec.files.flatMap(f=>f.args))
  const unbound=program.getSemanticDiagnostics(source).filter(d=>[2304,2552].includes(d.code)&&
    source.getLineAndCharacterOfPosition(d.start).line===3).map(d=>{
      const name=text.slice(d.start,d.start+d.length)
      return {code:d.code,name:known.has(name)?name:'other',line:4}
    })
  return {file,unbound}
}
function evaluateLocal(i,expression){
  // Standalone checks only. No substituted code, combined result or score.
  const run=compile(expression,spec.files[i].args)
  const tests=i===0?[-6.25,0,3.5,9].flatMap(x=>[-4,0,5].flatMap(o=>[0,0.5,3].map(s=>run(x,o,s)===x*s-o*s))):
    [-7,-0.5,0,3.25,100].flatMap(d=>[0,1].map(f=>run(d,f)===d*(1-2*f)))
  return {passed:tests.filter(Boolean).length,total:tests.length}
}
function create(){
  const root=fs.realpathSync(path.join(os.tmpdir(),'eg-blind-iHZRN0'))
  assert.equal(path.relative(fs.realpathSync(os.tmpdir()),root),'eg-blind-iHZRN0')
  const folders=fs.readdirSync(root,{withFileTypes:true,recursive:true}).filter(entry=>entry.isFile()&&entry.name===names[2])
    .map(entry=>entry.parentPath).filter(dir=>digest(path.join(dir,names[2]))===result.rejectedFormat[2].digest)
  assert.equal(folders.length,1)
  const dir=folders[0],expected=fixture('before')
  assert(!path.relative(root,fs.realpathSync(dir)).startsWith('..'))
  assert.deepEqual(fs.readdirSync(dir).filter(n=>!['.git','.caogen'].includes(n)).sort(),Object.keys(expected).sort())
  for(const [key,original] of Object.entries(expected)){
    const file=path.join(dir,key),stat=fs.lstatSync(file)
    assert(stat.isFile()&&stat.nlink===1&&stat.size<32768)
    if(!names.includes(key))assert.equal(digest(file),hash(original))
  }
  const files=names.map((name,i)=>{
    const file=path.join(dir,name)
    const text=fs.readFileSync(file,'utf8')
    assert.equal(hash(text),result.rejectedFormat[i].digest)
    const lines=text.split('\n'),line=lines[3]
    lines[3]=expected[name].split('\n')[3]
    assert.equal(hash(lines.join('\n')),hash(expected[name]))
    const expression=line.match(/^\s*return\s+(.+?);?\s*$/)[1]
    const diagnostics=staticCheck(name,text)
    return {...diagnostics,digest:hash(text),parameters:spec.files[i].args,
      standalone:i===2?null:evaluateLocal(i,expression)}
  })
  assert.equal(files[0].unbound.length+files[1].unbound.length,0)
  assert.deepEqual(files[2].unbound.map(d=>d.name),['flip'])
  return {lock,script:digest(__filename),result:digest(rowFile),ts:ts.version,
    note:'Independent localization only. No replacement for the frozen verdict. Pure data checks for two expressions, no combined test. The third expression was not run.',
    files,officialHidden:null,officialScore:result.score}
}
const dest=path.join(__dirname,'first-diagnosis.json')
if(process.argv[2]==='create')fs.writeFileSync(dest,JSON.stringify(create(),null,2)+'\n',{flag:'wx'})
const evidence=JSON.parse(fs.readFileSync(dest,'utf8'))
assert.equal(evidence.script,digest(__filename))
assert.equal(evidence.result,digest(rowFile))
assert.deepEqual(evidence.lock,lock)
assert.deepEqual(evidence.officialScore,result.score)
assert(evidence.files.every((file,i)=>file.digest===result.rejectedFormat[i].digest))
console.log(evidence.files.map(f=>[f.file,f.standalone,f.unbound.map(d=>[d.code,d.name]).flat()]))

'use strict'
// Verify a fresh, uniquely anchored edit with the actual text planner. No shell,
// model code, user workspace or user credentials are involved.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {createHash} = require('node:crypto')
const {RunFileReads,anchoredLine} = require('../src/main/agent/read-context.ts')
const {planSearchReplace,runSearchReplace} = require('../src/main/agent/tools/search-replace.ts')
const digest = text=>createHash('sha256').update(text,'utf8').digest('hex')
const root = fs.mkdtempSync(path.join(os.tmpdir(),'eg-anchor-'))
const file = path.join(root,'fixture.js')
const old = 'return value < limit'
const next = 'return value <= limit'
const text = '\uFEFF// policy\r\nfunction accept(value, limit) {\r\n  '+old+'\r\n}\r\n'
const args = {file_path:'fixture.js',replacements:[{old_str:old,new_str:next}]}
const cache = new RunFileReads()
async function main(){
  fs.writeFileSync(file,text,{flag:'wx'})
  cache.record('alpha',root,'./fixture.js',digest(text),false)
  assert.equal(cache.get('alpha',root,file),undefined,'Truncated reads do not anchor an edit')
  cache.record('alpha',root,'./fixture.js',digest(text),true)
  assert.equal(cache.get('alpha',root,'other.js'),undefined)
  assert.equal(cache.get('alpha',root,'fixture.js'),digest(text))
  assert.equal(cache.get('beta',root,'fixture.js'),undefined)
  assert(!cache.hasCsv('alpha'))
  cache.record('alpha',root,'a.csv',digest('a,b'),false)
  assert(cache.hasCsv('alpha')&&!cache.hasCsv('beta'))
  assert.equal(cache.get('alpha',root,'a.csv',false),digest('a,b'))
  const guard=cache.get('alpha',root,'fixture.js')
  const raw=await planSearchReplace(root,args)
  assert(!raw.ok && /上下文不足/.test(raw.error),'No short matches without a read')
  const plan=await planSearchReplace(root,{...args,readDigest:guard})
  assert(plan.ok)
  assert.equal(plan.writeContent,text.replace(old,next))
  assert.deepEqual(plan.replacements.map(r=>[r.matchType,r.matches,r.confidence]),[['exact',1,1]])
  const unchanged=await runSearchReplace(root,{...args,readDigest:guard,dry_run:true})
  assert(unchanged.ok&&unchanged.dryRun)
  assert.equal(fs.readFileSync(file,'utf8'),text)
  const variants=[
    [text.replace('\r\n}', '\r\n'+old+'\r\n}'),old,next],
    ['a\n  '+old,old,next],
    [text,' '+old,' '+next],
    [text,old,'  '+next],
    [text,'  '+old,'   '+next],
    [text,old,old],
    [text,old,''],
    [text,'value < limit','value <= limit'],
    [text,old,next+'\n}'],
    [text,old+'\\n}',next+'\\n}'],
    [text,old,next+'\0x'],
    [text,'',next],
    ['a\n\n'+old+'\n\n',old,next],
    ['a\n'+'\n'.repeat(60)+old+'\nb',old,next]
  ]
  for(const [i,item] of variants.entries())assert(!anchoredLine(...item),'Unsafe anchor '+i)
  const many={...args,readDigest:guard,replacements:[...args.replacements,...args.replacements]}
  assert(!(await planSearchReplace(root,many)).ok)
  const changed=text.replace('// policy','// policy changed')
  fs.writeFileSync(file,changed)
  assert(!(await runSearchReplace(root,{...args,readDigest:guard})).ok)
  assert.equal(fs.readFileSync(file,'utf8'),changed)
  cache.record('beta',root,'fixture.js',digest(changed),true)
  assert(!cache.get('alpha',root,file)&&!cache.hasCsv('beta'))
  const approved=await runSearchReplace(root,{...args,readDigest:cache.get('beta',root,file)})
  assert(approved.ok && !approved.dryRun)
  assert.equal(fs.readFileSync(file,'utf8'),changed.replace(old,next))
  // Two identical lines are not permission to choose an occurrence arbitrarily.
  const {repeatedCodeLines}=require('../src/main/agent/read-context.ts')
  const {searchReplacementArgs}=require('../src/main/agent/tools/search-replace.ts')
  const both='\uFEFF// inventory\r\nfunction one() {\r\n  return 5\r\n}\r\nfunction two() {\r\n  return 5\r\n}\r\n'
  const pair={preceding_line:'function two() {',old_str:'return 5',new_str:'return 8'}
  const planned={file_path:'fixture.js',readDigest:digest(both),replacements:searchReplacementArgs([pair])}
  fs.writeFileSync(file,both)
  assert(repeatedCodeLines(file,both))
  assert(!repeatedCodeLines('notes.md',both))
  assert(!repeatedCodeLines(file,'}\n// same\n}\n// same\n'))
  cache.record('live',root,file,digest(both),true,undefined,true)
  assert(cache.hasRepeatedCode('live')&&!cache.hasRepeatedCode('other'))
  cache.record('live',root,file,digest('new'),true)
  assert(!cache.hasRepeatedCode('live'))
  const expected=both.replace(/5(?=\r\n}\r\n$)/,'8')
  assert.equal((await planSearchReplace(root,planned)).writeContent,expected)
  assert.throws(()=>searchReplacementArgs([{...pair,preceding_line:1}]))
  const negatives=[
    {readDigest:undefined},{readDigest:digest(text)},
    {replacements:[{...pair,replace_all:true}]},{replacements:[pair,pair]},
    ...[undefined,'','wrong',' function two() {','function two() {\n','function two()','function two() {\0'].map(preceding_line=>({replacements:[{...pair,preceding_line}]})),
    {replacements:[{...pair,new_str:' return 8'}]},
    {replacements:[{...pair,old_str:'return 5\n}'}]},
    {replacements:[{...pair,old_str:'5'}]}
  ]
  for(const attempt of negatives) {
    assert.equal((await runSearchReplace(root,{...planned,...attempt})).ok,false)
    assert.equal(fs.readFileSync(file,'utf8'),both)
  }
  const ambiguous=both.replace('one','two')
  fs.writeFileSync(file,ambiguous)
  assert(!(await runSearchReplace(root,{...planned,readDigest:digest(ambiguous)})).ok)
  assert.equal(fs.readFileSync(file,'utf8'),ambiguous)
  fs.writeFileSync(file,both)
  assert((await runSearchReplace(root,planned)).ok)
  assert.equal(fs.readFileSync(file,'utf8'),expected)
  console.log(JSON.stringify({repeatedLineAnchored:true,ambiguousPairRejected:true,unsafePairCases:negatives.length,guardedBOMAndCRLF:true}))
  console.log(JSON.stringify({unsafeAnchorsRejected:variants.length,exactMatch:true,verifiedBOMAndCRLF:true,
    readRequired:true,crossRunBlocked:true,truncationBlocked:true,driftBlocked:true,dryRunUnchanged:true,actualEdit:true}))
}
main().catch(error=>{console.error(error);process.exitCode=1})

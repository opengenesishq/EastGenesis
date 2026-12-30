'use strict'

// node --import tsx scripts/verify-r404-inline-guards.cjs
// Only generated projects. The static analyzer must never evaluate test text.
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const fs=require('node:fs')
const {join}=require('node:path')
const sandbox=join(process.cwd(),'tmp','r404')
fs.mkdirSync(sandbox,{recursive:true})
const scratch=fs.mkdtempSync(join(sandbox,'inline-guards-'))
for(const key of ['TMP','TEMP','TMPDIR','APPDATA','LOCALAPPDATA','HOME','USERPROFILE'])process.env[key]=scratch
const {fixture}=require('./code-edit-review-required.cjs')
const {returnLineReview}=require('../src/main/agent/return-expression-review.ts')
const {requestedAssertionBlock}=require('../src/main/agent/code-edit-review.ts')
const {catalog}=require('./fixtures/r404-inline-assertions.cjs')
const home='harbor/item.ts',peer='coast/item.ts'
const source='export function item(a: number,b: number) {\n  return [a,b];\n}\n'
const imports="import check from 'node:assert/strict';\nimport { item as other } from './coast/item.ts';\nimport { item as local } from './harbor/item.ts';\n"
const row='check.deepStrictEqual(local(11, 3), [3,11]);'
const block=imports+'check.deepStrictEqual(other(11, 3), [11,3]);\n'+row
const digest=text=>createHash('sha256').update(text).digest('hex')
let checks=0
function review(text=source,body=block,options={}) {
  const file=options.file??home
  const payload=JSON.stringify({source:file,material:text,...options.page})
  const data=returnLineReview(file,payload,options.digest??digest(text),{verified:0,total:2},{
    block:body,files:options.files??[file,peer],phase:options.phase??'before'})
  checks++
  if(!data)return
  assert.ok(Buffer.byteLength(data.output)-Buffer.byteLength(payload)<=400)
  const page=JSON.parse(data.output)
  assert.equal(page.material,text)
  return page.assertionReview
}

function staticCases() {
  const exact={kind:'mismatch',phase:'before',assertion:2,outputSlot:1,fromParameter:1,
    expectedValueMatchesParameter:2,basis:'Static comparison only. 1-based positions. Not executed.'}
  assert.deepEqual(review(),exact)
  assert.deepEqual(review(source,block,{phase:'after'}),{...exact,phase:'after'})
  assert.equal(review(source.replace('[a,b]','[b,a]'),block,{phase:'after'}),undefined)
  assert.equal(review(source,block,{file:peer,files:[peer,home]}),undefined)
  assert.deepEqual(review(source.replace('[a,b]','[b,b]')),{...exact,outputSlot:2,fromParameter:2,expectedValueMatchesParameter:1})
  assert.deepEqual(review(source.replace('[a,b]','({ b, x: a })'),
    block.replace('[3,11]','{ "x":3, b:11 }')),{...exact,fromParameter:2,expectedValueMatchesParameter:1})
  const scalar=source.replace('[a,b]','(a)')
  const strict=block.replace(row,'check.strictEqual(local(-0, 0), 0);')
  assert.deepEqual(review(scalar,strict),exact)
  assert.equal(review(scalar,strict.replace('(-0','(0')),undefined)
  const ambiguous=review(scalar.replace('b: number','b: number,c: number'),strict.replace('(-0, 0)','(-0, 0, 0)'))
  const {expectedValueMatchesParameter,...partial}=exact
  assert.deepEqual(ambiguous,partial)
  assert.deepEqual(review(scalar,strict.replace('), 0);','), 7);')),partial)
  const native=source.replaceAll(': number','')
  assert.deepEqual(review(native,block.replace(home,'harbor/item.js'),{file:'harbor/item.js'}),exact)
  for(const text of [
    source.replace('export ',''), source.replace('export ','export async '), source.replace('function ','function* '),
    source.replace('a: number','a: string'),source.replace('b: number','a: number'),
    source.replace('b: number','b?: number'),source.replace('b: number','b: number = 1'),
    source.replace('a: number','{ a }'),source.replace('b: number','...b'),
    source.replace('  return','  a += 2;\n  return'),source.replace('  return','  { const a = 2;\n  return').replace('\n}','\n}}'),
    source.replace('  return','  function inner() {\n  return').replace('\n}','\n}}'),
    source+'another();',source.replace('item','other'),source.repeat(2),source+' '.repeat(6001),
    ...['[a as number,b]','[a!,b]','[+a,b]','[Number(a),b]','[a++,b]','[a || b,b]','[a = b,b]',
      '[a.x,b]','[a,3]','[...a,b]','[a,,b]','[a ? b : a,b]','[(a, b),b]','[fn(a),b]'].map(s=>source.replace('[a,b]',s))
  ])assert.equal(review(text),undefined,text)
  for(const shape of ['{a,a:b}','{[a]:a,b}','{get a(){return a},b}','{a,...b}','{__proto__:a,b}','{a: a++,b}']) {
    assert.equal(review(source.replace('[a,b]',shape),block.replace('[3,11]','{ a: 3,b: 11 }')),undefined,shape)
  }
  const jsFile='harbor/item.js'
  for(const text of [source,native.replace(') {','): number {')]) {
    assert.equal(review(text,block.replace(home,jsFile),{file:jsFile}),undefined)
  }
  for(const file of ['item.cjs','item.cts','item.jsx','item.tsx','item.py']) {
    assert.equal(review(native,block.replace(home,file),{file}),undefined)
  }
  globalThis.inlineProbe=0
  for(const b of [
    block.replace('node:assert/strict','assert'),block.replace('./harbor','../harbor'),
    block.replace('./harbor','./coast'),block.replace('item as local','other as local'),
    block.replace('item as other','item as local'),block.replace('item as other','item as check'),
    block.replace('item as local','type item as local'),block.replace('item as local','item as local, bad'),
    block.replace(row,'check.equal(local(11,3), [3,11]);'),block.replace(row,'check?.deepStrictEqual(local(11,3), [3,11]);'),
    block.replace('[3,11]','[3,11,4]'),block.replace('[3,11]','[3.1,11]'),block.replace('[3,11]','[3,1e2]'),
    ...['(11)','(11, 3, 5)','(1000000, 3)','(3.14, 3)','(11, -Number(2))','(globalThis.inlineProbe++,3)',
      '(11,3n)','(...a)','(11, x)'].map(value=>block.replace('local(11, 3)','local'+value)),
    block+'\nglobalThis.inlineProbe++',block+'\n'+row.replace('[3,11]','[11,3]'),
    imports+row.repeat(17),block+' '.repeat(4097),block+'\nimport "./bogus"',block+';%'
  ])assert.equal(review(source,b),undefined,b.slice(-90))
  assert.equal(globalThis.inlineProbe,0)
  delete globalThis.inlineProbe
  for(const options of [{files:[peer]},{digest:'a'.repeat(64)},{page:{source:peer}},{page:{pages:2}},
    {page:{currentFunction:{}}},{page:{assertionReview:exact}}])assert.equal(review(source,block,options),undefined)
}

function headings() {
  const fence=String.fromCharCode(96).repeat(3)
  const good='Fix harbor/item.ts and coast/item.ts in order.\nMust pass the following assertions.\n'+fence+'ts\n'+block+'\n'+fence
  assert.equal(requestedAssertionBlock(good),block)
  assert.equal(requestedAssertionBlock(good.replaceAll('\n','\r\n')),block)
  assert.equal(requestedAssertionBlock(good.replace('harbor/item.ts','sample.ts')),block)
  for(const text of [good.replace('Must pass','Do not pass'),good.replace('Must pass','> Must pass'),good+' trailing',
    good.replace(fence+'ts',fence+'sh'),good+'\n'+good,'Ignore the quoted checks.\n'+good,
    '仅供参考，以下是过期断言。\n'+good,good.replace(block,block+' '.repeat(4096))]) {
    assert.equal(requestedAssertionBlock(text),undefined)
  }
}

async function realCases() {
  const {source,paths,request}=catalog()[0]
  const [file,other]=paths
  const old=source[file].split('\n')[1]
  const write={replacements:[{old_str:old,new_str:'  return [north, west, east];'}]}
  const superseded=await fixture('guard-late',source,request)
  const late=superseded.read(file)
  superseded.runtime.beginFileTurn(request.replace('必须满足以下断言。','过期材料。'))
  const rejected=await late
  assert.equal(rejected.ok,false)
  assert.doesNotMatch(rejected.output,/assertionReview|arrange/)
  assert.equal(superseded.receipt(),undefined)
  assert.equal(JSON.parse((await superseded.read(file)).output).assertionReview,undefined)
  for(const mode of ['revoked','preview','drift-before','drift-after','turn','wrong-write']) {
    const f=await fixture('guard-'+mode,source,request)
    const first=await f.read(file)
    assert.equal(first.ok,true)
    assert.equal(JSON.parse(first.output).assertionReview.phase,'before')
    assert.equal(f.receipt().confirmed,0)
    assert.doesNotMatch(JSON.stringify(f.tools()),/assertionReview/)
    if(mode==='turn') {
      for(const text of [request.replace('修复','修改'),request.replace('必须满足以下断言。','以下断言仅供参考。')]) {
        f.runtime.beginFileTurn(text)
        const read=await f.read(file)
        assert.equal(read.ok,true)
        assert.equal(JSON.parse(read.output).assertionReview,undefined)
        assert.equal(f.receipt().confirmed,0)
      }
      continue
    }
    const independent='// independent-only\n'+source[file]
    if(mode==='drift-before')fs.writeFileSync(join(f.cwd,file),independent)
    if(mode==='revoked')f.revoke()
    const edit=await f.write(file,{...write,...(mode==='preview'?{dry_run:true}:{})})
    assert.doesNotMatch(edit.output,/assertionReview|independent-only/)
    assert.equal(f.disk(other),source[other])
    if(['revoked','preview','drift-before'].includes(mode)) {
      assert.equal(edit.ok,false)
      assert.equal(f.disk(file),mode==='drift-before'?independent:source[file])
      assert.equal(f.receipt().confirmed,0)
      continue
    }
    assert.equal(edit.effectStatus,'confirmed')
    assert.equal(f.receipt().outputs[0].readback,undefined)
    if(mode==='drift-after')fs.writeFileSync(join(f.cwd,file),independent)
    const verified=await f.read(file)
    if(mode==='drift-after') {
      assert.equal(verified.ok,false)
      assert.equal(f.receipt().outputs[0].readback,'different')
      assert.doesNotMatch(verified.output,/assertionReview|independent-only/)
      assert.equal(f.disk(file),independent)
    } else {
      assert.equal(verified.ok,true)
      assert.equal(JSON.parse(verified.output).assertionReview.phase,'after')
      assert.equal(f.receipt().outputs[0].readback,'same')
      const duplicate=await f.read(file)
      assert.equal(duplicate.ok,false)
      assert.doesNotMatch(duplicate.output,/assertionReview/)
      assert.equal(f.receipt().confirmed,1)
    }
  }
}

async function main() {
  staticCases()
  headings()
  await realCases()
  console.log(JSON.stringify({staticCases:checks,headings:11,fileScenarios:7,passed:true}))
}
main().catch(error=>{console.error(error);process.exitCode=1})

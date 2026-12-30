'use strict'
// Static counterexamples, real edits, isolated project-test receipts and SSR.
const assert=require('node:assert/strict')
const ts=require('typescript'),fs=require('node:fs'),{Module}=require('node:module')
const {join}=require('node:path'),{createHash}=require('node:crypto')
const root=join(process.cwd(),'tmp','r404')
fs.mkdirSync(root,{recursive:true})
const dir=fs.mkdtempSync(join(root,'selector-checks-'))
for(const key of ['HOME','TEMP','TMP','TMPDIR','APPDATA','LOCALAPPDATA','USERPROFILE'])process.env[key]=dir
const {fixture}=require('./code-edit-review-required.cjs')
const {catalog}=require('./fixtures/r404-selector-assertions.cjs')
const {returnLineReview}=require('../src/main/agent/return-expression-review.ts')
const {requestedAssertionBlock}=require('../src/main/agent/code-edit-review.ts')
const {selectedParameter}=require('../src/main/agent/return-selector-review.ts')
const {captureProjectTest}=require('../src/main/agent/project-test-feedback.ts')
const {FileTurnEvidence}=require('../src/main/agent/file-turn-receipt.ts')
const hash=data=>createHash('sha256').update(data).digest('hex')
const file='one/choose.js',other='two/choose.js'
const header="import eq from 'node:assert/strict';\nimport { pick as first } from './"+file+"';\n"+
  "import { pick as last } from './"+other+"';\neq.strictEqual(last(false,0,1),1);\n"
const body="eq.strictEqual(first(false, 0, 'internal-sentinel'), false);"
const source='export function pick(a,b,c) {\n  return a || b;\n}\n'
const check={assertion:2,outputSlot:1,fromParameter:2,expectedValueMatchesParameter:1}
let count=0,maxBytes=0
function branches() {
  const names=['x','y','z'],domain=[0,-0,'',false,true,null,1,'x']
  const expressions=[
    ['a || b',x=>x?0:1],['a && b',x=>x?1:0],['a ?? b',x=>x===null?1:0],
    ['a ? b : c',x=>x?1:2],['a !== b ? c : a',(x,y)=>x===y?0:2],
    ['!(a === false) ? b : c',x=>x===false?2:1],
    ['a === null ? c : b',x=>x!==null?1:2],
    ['(a || b) ?? c',(x,y)=>x?0:y===null?2:1],
    ['(a ?? b) || c',(x,y)=>x===null?(y?1:2):x?0:2],
    ['a && (b ?? c)',(x,y)=>!x?0:y===null?2:1],
    ['a && b ? c : a || b',(x,y)=>x?y?2:0:1],
    ['a !== b ? c ?? a : b',(x,y,z)=>x===y?1:z===null?0:2]
  ]
  let cases=0
  for(const order of ['012','021','102','120','201','210'])for(const [text,want] of expressions) {
    const expr=text.replace(/\b[abc]\b/g,tag=>names[order['abc'.indexOf(tag)]])
    const tree=ts.createSourceFile('pick.js',expr,ts.ScriptTarget.Latest,true)
    const trace=selectedParameter(tree.statements[0].expression,names)
    assert.equal(typeof trace,'function',expr)
    for(const x of domain)for(const y of domain)for(const z of domain) {
      const args=[x,y,z],slot=want(...[...order].map(index=>args[index]))
      assert.equal(trace(args),Number(order[slot]),expr)
      cases++
    }
  }
  return cases
}

function links() {
  let matched=0
  for(const task of catalog())for(const [i,path] of task.paths.entries()) {
    const block=requestedAssertionBlock(task.request)
    if(!block)continue
    const material=task.source[path]
    const page=returnLineReview(path,JSON.stringify({source:path,material}),hash(material),{verified:i,total:2},
      {phase:'before',files:task.paths,block})
    const {assertionReview:hint}=JSON.parse(page.output)
    if(!hint)continue
    const binding=block.split('\n').find(line=>line.endsWith("from './"+path+"';"))
    const alias=/ as (\w+) \}/.exec(binding)[1]
    const rows=block.split('\n').filter(line=>line.startsWith('confirm.strictEqual('))
    const row=/^confirm\.strictEqual\((\w+)\(([^()]*)\), (.+)\);$/.exec(rows[hint.assertion-1])
    assert.equal(row[1],alias)
    const args=JSON.parse('['+row[2]+']'),expected=JSON.parse(row[3])
    assert.ok(hint.fromParameter>0&&hint.fromParameter<=args.length)
    assert.equal(Object.is(args[hint.fromParameter-1],expected),false)
    const matching=args.flatMap((n,index)=>Object.is(n,expected)?[index+1]:[])
    assert.equal(hint.expectedValueMatchesParameter,matching.length===1?matching[0]:undefined)
    matched++
  }
  assert.equal(matched,32)
  return matched
}

function inspect(expr='a || b',line=body,options={}) {
  count++
  const path=options.path??file
  const material=options.source??source.replace('a || b',expr)
  const block=(options.block??header+line).replace(file,path)
  const read=JSON.stringify({source:path,material,...options.page})
  const hint=returnLineReview(path,read,options.digest??hash(material),{verified:0,total:2},
    {phase:options.phase??'before',files:[path,other],block})
  if(!hint)return
  const bytes=Buffer.byteLength(hint.output)-Buffer.byteLength(read)
  assert.ok(bytes<=400)
  maxBytes=Math.max(maxBytes,bytes)
  const review=JSON.parse(hint.output).assertionReview
  if(!review)return
  const {kind,phase,basis,...positions}=review
  assert.equal(kind,'mismatch')
  assert.equal(phase,options.phase??'before')
  assert.equal(basis,'Static comparison only. 1-based positions. Not executed.')
  assert.doesNotMatch(JSON.stringify(review),/internal-sentinel|choose|one\/|two\/|first|last|false|pick\(/)
  assert.deepEqual(hint.assertionMismatch,phase==='after'?positions:undefined)
  return positions
}
function evidence() {
  assert.deepEqual(inspect(),check)
  assert.deepEqual(inspect('a ? c : b',body,{phase:'after'}),check)
  assert.equal(inspect('a ?? b'),undefined)
  for(const value of ['false','0','-0','""','null']) {
    const line='eq.strictEqual(first('+value+', "secret", 10), '+value+');'
    assert.deepEqual(inspect('a || b',line),check)
    assert.equal(inspect('a ?? b',line)?.fromParameter,value==='null'?2:undefined)
  }
  assert.deepEqual(inspect('a === b ? c : b','eq.strictEqual(first(-0, 0, 9), -0);'),{...check,fromParameter:3})
  assert.deepEqual(inspect('!(a !== b) ? c : b','eq.strictEqual(first(-0, 0, 9), -0);'),{...check,fromParameter:3})
  assert.deepEqual(inspect('a === false ? c : b','eq.strictEqual(first(false, 2, 2), false);'),{...check,fromParameter:3})
  assert.deepEqual(inspect('a ?? c','eq.strictEqual(first(1, false, false), false);'),{assertion:2,outputSlot:1,fromParameter:1})
  assert.deepEqual(inspect('b && c','eq.strictEqual(first(8, true, 9), 12);'),{assertion:2,outputSlot:1,fromParameter:3})
  assert.deepEqual(inspect('a || b',body+'\n'+body),check)
  const names=Array.from({length:8},(_,i)=>'input'+i+'x'.repeat(32))
  const long='export function pick('+names.join(', ')+') {\n  return '+names[0]+' || '+names[1]+';\n}\n'
  assert.deepEqual(inspect('',"eq.strictEqual(first(false,0,1,2,3,4,5,6),false);",{source:long}),check)
  const typed=source.replace('a,b,c','a: boolean | null, b: number, c: string')
  assert.deepEqual(inspect('',body,{source:typed,path:'one/choose.ts'}),check)
  for(const type of ['string','Opaque','unknown','never','any','undefined','boolean | object','boolean | Thing']) {
    assert.equal(inspect('',body,{source:typed.replace('boolean | null',type),path:'one/choose.ts'}),undefined)
  }
  for(const name of ['eval','arguments','await','yield','let','static','implements','package','protected','interface']) {
    assert.equal(inspect('',body,{source:source.replace(/\ba\b/g,name)}),undefined)
    assert.equal(inspect('',body,{block:(header+body).replaceAll('first',name),source}),undefined)
  }
  for(const prop of ['public','private','static','yield']) {
    const block=header+'eq.deepStrictEqual(first(2, 8, 1), {'+prop+':2});'
    assert.deepEqual(inspect('{'+prop+':b}',body,{block}),check)
  }
  globalThis.selectorTrap=0
  for(const expr of ['a ?? b || c','a || b ?? c','a || (globalThis.selectorTrap++,b)','false ? (a=1) : b',
    'c ? b : globalThis.selectorTrap++','Boolean(a) ? b : c','a != null ? b : c','a || Number(c)','a || b()',
    'a && b.c','a || b?.field','a || obj[key]','a ? b : 1','!a && b','(a as boolean) || b','a! || b',
    'a || (++b)','a || b++','a || (c = b)','a ? b : unknown','(a + b) ? b : c','(a / b) ? b : c',
    'a || new Date()','a && function() {}','a || await b','a || /x/','a || void 0','a && [b]','a ?? this',
    '('.repeat(30)+'a || b'+')'.repeat(30),'a'+' || b'.repeat(100)])assert.equal(inspect(expr),undefined,expr)
  for(const bad of ['undefined','void 0','NaN','Infinity','this','3.14','2e8','1000000','0x1','1n','[1,2]',
    'globalThis.selectorTrap++','String(0)','"\u005c\u005ctoken"','"'+'s'.repeat(129)+'"']) {
    assert.equal(inspect('a || b',body.replace('false',bad)),undefined,bad)
  }
  assert.equal(globalThis.selectorTrap,0)
  delete globalThis.selectorTrap
  for(const block of [header+body+'\n'+body.replace(', false);',', 9);'),header+body.repeat(16),
    header+body+' '.repeat(4096),header.replace('as last','as first')+body,header.replace('pick as first','other as first')+body,
    header.replace('node:assert/strict','assert')+body,header.replace('./one/','./two/')+body,header+body.replace('strictEqual','equal')]) {
    assert.equal(inspect('',body,{block,source}),undefined)
  }
  for(const bad of [source.replace('a,b,c','a,b,c = 7'),source.replace('a,b,c','a,b,...c'),
    source.replace('a,b,c','a,a,c'),source.replace('  return','  a = !a;\n  return'),source.replace('export ','export async '),
    source.replace('function ','function* '),typed,source+'other();',source.repeat(2),source+' '.repeat(6000)]) {
    assert.equal(inspect('',body,{source:bad}),undefined)
  }
  for(const page of [{pages:2},{source:other},{assertionReview:check},{fileProgress:check},{currentFunction:check}]) {
    assert.equal(inspect('a || b',body,{page}),undefined)
  }
  assert.equal(inspect('a || b',body,{digest:hash('stale')}),undefined)
}

function render(zh,receipt) {
  const path=join(__dirname,'../src/renderer/src/components/FileTurnReceiptView.tsx')
  const code=ts.transpileModule(fs.readFileSync(path,'utf8'),{fileName:path,compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText
  const mod=new Module(path)
  mod.require=name=>{
    if(name==='react/jsx-runtime'||name==='lucide-react')return require(name)
    if(name==='../../../shared/argument-moves')return require('../src/shared/argument-moves.ts')
    if(name==='../store')return {useStore:select=>select({settings:{language:zh?'zh':'en'}})}
    if(name==='../design-system')return {EGButton:'button'}
    if(name==='./DisclosureSummary')return {DisclosureSummary:'summary'}
    if(name.endsWith('.css'))return {}
    assert.fail(name)
  }
  mod._compile(code,path)
  return require('react-dom/server').renderToStaticMarkup(require('react').createElement(mod.exports.FileTurnReceiptView,{receipt}))
}
const malformed=[null,[],{},'private',...[
  ['assertion',0],['assertion',17],['assertion',1.2],['outputSlot',9],['outputSlot',0],
  ['fromParameter','secret'],['fromParameter',9],['fromParameter',0],['expectedValueMatchesParameter',9],
  ['expectedValueMatchesParameter',2],['expectedValueMatchesParameter',null],['expectedValueMatchesParameter','secret']
].map(([key,value])=>({...check,[key]:value}))]
function historical() {
  const records=new FileTurnEvidence({cwd:dir,path:file,others:[other]})
  const sha=hash('written'),path=join(dir,file)
  const write=(target,digest)=>records.settle('search_replace',false,{kind:'file_content',rootPath:dir,
    relativePath:target,expectedState:'present',expectedSha256:digest,expectedBytes:7},
    {ok:true,effectStatus:'confirmed',returnLine:2})
  const first=()=>records.receipt().outputs[0].assertionMismatch
  write(file,sha)
  records.recordMismatch(path,sha,check)
  assert.equal(first(),undefined)
  records.read(path,sha,true)
  for(const bad of malformed)records.recordMismatch(path,sha,bad)
  records.recordMismatch(path,hash('older'),check)
  assert.equal(first(),undefined)
  records.recordMismatch(path,sha,{...check,raw:'private'})
  assert.deepEqual(first(),check)
  records.recordMismatch(path,sha,{...check,assertion:7})
  assert.deepEqual(first(),check)
  records.read(path,hash('changed'),true)
  assert.equal(first(),undefined)
  records.read(path,sha,true)
  records.recordMismatch(path,sha,check)
  write(other,sha)
  assert.deepEqual(first(),check)
  write(file,hash('repair'))
  records.read(path,hash('repair'),true)
  records.recordMismatch(path,sha,check)
  assert.ok(records.receipt().outputs.every(row=>!row.assertionMismatch))
}

function rendering(receipt) {
  const edit=patch=>{
    const r=structuredClone(receipt)
    r.outputs[0]={...r.outputs[0],...patch}
    return r
  }
  for(const zh of [true,false]) {
    const good=render(zh,receipt)
    assert.match(good,/data-file-receipt="review"/)
    assert.match(good,/data-assertion-mismatch/)
    assert.match(good,zh?/与验收断言不符.*第 1 条验收断言.*仅做静态核对/:/Assertion mismatch.*assertion 1.*Static comparison only/)
    assert.doesNotMatch(good,/local, remote|staged|confirm\.strictEqual/)
    const legacy=render(zh,edit({assertionMismatch:undefined}))
    assert.match(legacy,/data-file-receipt="record"/)
    for(const item of malformed)assert.doesNotMatch(render(zh,edit({assertionMismatch:item})),/data-assertion-mismatch|secret|private/)
    for(const patch of [{readback:'different'},{readback:undefined},{laterError:true},{readbackRequired:undefined},
      {bytes:0},{fingerprint:'bad'}])
      assert.doesNotMatch(render(zh,edit(patch)),/data-assertion-mismatch/)
    assert.doesNotMatch(render(zh,{...receipt,confirmed:0,codeReview:{verified:0,total:2}}),/data-assertion-mismatch/)
    const waiting=render(zh,{...receipt,pending:1})
    assert.match(waiting,zh?/结果待核对/:/Unconfirmed action/)
  }
}

async function exercise(mode) {
  const task=catalog().find(s=>s.id==='js-regression')
  const [a,b]=task.paths,f=await fixture('selector-'+mode,task.source,task.request)
  const changed='// user edit\n'+task.source[a]
  const change=async(file,expression)=>f.write(file,{replacements:[{
    old_str:f.disk(file).split('\n')[1],new_str:'  return ('+expression+');'}]})
  assert.equal(JSON.parse((await f.read(a)).output).assertionReview,undefined)
  if(mode==='revoked')f.revoke()
  if(mode==='stale')fs.writeFileSync(join(f.cwd,a),changed)
  const written=await change(a,'local ?? remote')
  if(mode==='revoked'||mode==='stale') {
    assert.equal(written.ok,false)
    assert.equal(f.receipt().outputs.length,0)
    assert.equal(f.disk(a),mode==='stale'?changed:task.source[a])
    return
  }
  assert.equal(written.effectStatus,'confirmed')
  assert.equal(f.receipt().outputs[0].assertionMismatch,undefined)
  if(mode==='changed')fs.writeFileSync(join(f.cwd,a),changed)
  const reading=f.read(a)
  if(mode==='late')f.runtime.beginFileTurn(task.request.replace('必须满足以下断言。','已过期。'))
  const result=await reading
  if(mode==='late'||mode==='changed') {
    assert.equal(result.ok,false)
    assert.doesNotMatch(result.output,/assertionReview/)
    assert.equal(f.receipt()?.outputs[0]?.assertionMismatch,undefined)
    return
  }
  assert.equal(result.ok,true)
  assert.equal(JSON.parse(result.output).assertionReview.phase,'after')
  assert.ok((await f.read(b)).ok)
  assert.equal((await change(b,'staged === false ? remote : local')).effectStatus,'confirmed')
  assert.equal(JSON.parse((await f.read(b)).output).assertionReview,undefined)
  const test=captureProjectTest(f.runtime.meta)
  test.start()
  test.revision('matched')
  test.finish('passed',0)
  assert.equal(f.runtime.fileReplyProblem(),undefined)
  assert.match(f.runtime.rereadInstructions(),/静态冲突/)
  assert.match(f.runtime.rereadInstructions(),/所选项目测试在当时通过|passed at the time/)
  const receipt=f.receipt()
  assert.deepEqual(receipt.codeReview,{verified:2,total:2})
  assert.ok(receipt.outputs[0].assertionMismatch)
  assert.equal(receipt.outputs[1].assertionMismatch,undefined)
  rendering(receipt)
  const failed=captureProjectTest(f.runtime.meta)
  failed.start()
  failed.finish('failed',1)
  assert.match(f.runtime.fileReplyProblem(),/未通过|failed/)
  assert.ok(f.receipt().outputs[0].assertionMismatch)
  f.runtime.beginFileTurn(task.request.replace('必须满足以下断言。','旧断言，已经作废。'))
  assert.equal(f.receipt(),undefined)
  assert.doesNotMatch(f.runtime.rereadInstructions(),/静态冲突/)
  assert.equal(JSON.parse((await f.read(a)).output).assertionReview,undefined)
  // New explicit user request, new reads and authorizations. No retry in
  // the previous turn and no reuse of its test result or mismatch.
  f.runtime.beginFileTurn(task.request)
  assert.equal(JSON.parse((await f.read(a)).output).assertionReview.phase,'before')
  assert.equal((await change(a,'local ? staged : remote')).effectStatus,'confirmed')
  assert.equal(JSON.parse((await f.read(a)).output).assertionReview,undefined)
  assert.ok((await f.read(b)).ok)
  assert.equal((await change(b,'(staged === false ? remote : local)')).effectStatus,'confirmed')
  assert.equal(JSON.parse((await f.read(b)).output).assertionReview,undefined)
  assert.deepEqual(f.receipt().codeReview,{verified:2,total:2})
  assert.ok(f.receipt().outputs.every(row=>row.readback==='same'&&!row.assertionMismatch))
  assert.doesNotMatch(f.runtime.rereadInstructions(),/静态冲突|测试未通过|test failed/)
  assert.ok(receipt.outputs[0].assertionMismatch)
}
async function main() {
  const selectedSources=branches()
  const assertionLinks=links()
  evidence()
  historical()
  const scenarios=['revoked','stale','changed','late','confirmed']
  for(const mode of scenarios)await exercise(mode)
  console.log(JSON.stringify({staticCases:count,selectedSources,assertionLinks,maxBytes,malformed:malformed.length,scenarios,rendering:['zh','en']}))
}
main().catch(error=>{console.error(error);process.exitCode=1})

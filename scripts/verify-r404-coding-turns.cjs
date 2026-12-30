'use strict'
// Delay real local file operations at deterministic turn boundaries. The
// existing harness owns temporary files, mock approvals and a disposable Run.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const { join } = require('node:path')
const { writeFileSync, renameSync } = require('node:fs')
require('tsx/cjs')

const native = join('main','native-tool-runtime.ts')
const load = Module._load
let onTool
Module._load = function (name,parent,...rest) {
  const original = load.call(this,name,parent,...rest)
  if (name === './openaiTools' && parent.filename.endsWith(native)) {
    return { ...original, executeCodingTool: (...args) => {
      const run = () => original.executeCodingTool(...args)
      return onTool ? onTool(run,args) : run()
    } }
  }
  return original
}
const { fixture } = require('./code-edit-review-required.cjs')
Module._load = load
const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry.ts')
const { updateSettings } = require('../src/main/settings.ts')
const text = '依次修复 a.js 和 b.js。每个文件只改 return 后的一行表达式。仅使用当前函数的形参。改后读回。'
const raw = 'function amount(v) {\n  return v;\n}\n'
const fix = {replacements:[{old_str:'  return v;',new_str:'  return v ?? 0;'}]}
const applied = raw.replace('return v;', 'return v ?? 0;')
const changed = raw.replace('return v;', 'return v + 10;')
const cases=[]
function delay(after = false) {
  const started = Promise.withResolvers(), resume = Promise.withResolvers()
  onTool = async run => {
    onTool = undefined
    const result = after ? await run() : undefined
    started.resolve()
    await resume.promise
    return after ? result : run()
  }
  return { started:started.promise, resume:resume.resolve }
}
async function check(label, body, request=text, source=raw) {
  const id='turn-'+cases.length
  const f = await fixture(id,source,request)
  try {
    await body(f,id)
    cases.push({label,ok:true})
  } catch (e) {
    console.error(label,e.message)
    cases.push({label,ok:false})
  } finally { onTool=undefined }
}
const onlyRead = f => {
  assert.equal(f.tools()[0]?.name,'read_file')
  assert.equal(f.receipt()?.reads ?? 0,0)
  assert.equal(f.receipt()?.confirmed ?? 0,0)
  assert.equal(f.receipt()?.failed ?? 0,0)
}
async function run() {
  await check('same run, late dispatch cannot count as the new read',async f=>{
    const old=f.read()
    f.runtime.beginFileTurn(text)
    const result=await old
    onlyRead(f)
    assert.equal(result.ok,false)
    assert(!result.output.includes('return v'))
    const attempt=await f.write('a.js',fix)
    assert.equal(attempt.ok,false)
    assert.equal(f.disk(),raw)
  })
  for (const after of [false,true]) {
    await check('read interrupted '+(after?'after reading':'at dispatch'),async f=>{
      const pause = delay(after)
      const old=f.read()
      await pause.started
      f.runtime.beginFileTurn(text)
      pause.resume()
      const result=await old
      onlyRead(f)
      assert.equal(result.ok,false)
      assert(!result.output.includes('return v'))
      assert.equal((await f.read()).ok,true)
      assert.equal(f.receipt().reads,1)
      assert.equal(f.tools()[0].name,'search_replace')
    })
  }
  await check('earlier failed read cannot reject a new source',async f=>{
    const late=f.read('b.js')
    f.runtime.beginFileTurn('请重新读取 a.txt，只读不写。')
    assert.deepEqual(f.runtime.pendingSourcePages(),[{path:'a.txt',page:1}])
    assert.equal((await late).ok,false)
    assert.equal((await f.read('a.txt')).ok,true)
    assert.deepEqual(f.runtime.pendingSourcePages(),[])
    assert.equal(f.runtime.fileReplyProblem(),undefined)
  },text,{'a.js':raw,'b.js':raw,'a.txt':'current'})
  await check('a late rejected read does not inherit another readback',async f=>{
    const pause=delay()
    const old=f.read()
    await pause.started
    f.runtime.beginFileTurn(text)
    assert.equal((await f.read()).ok,true)
    assert.equal((await f.write('a.js',fix)).ok,true)
    assert.equal(f.receipt().outputs[0].readback,undefined)
    pause.resume()
    await old
    assert.equal(f.receipt().outputs[0].readback,undefined)
    assert.equal(f.receipt().reads,1)
    assert.equal((await f.read()).ok,true)
    assert.equal(f.receipt().outputs[0].readback,'same')
  })
  await check('superseded before committing a write',async f=>{
    assert.equal((await f.read()).ok,true)
    const pause=delay()
    const old=f.write('a.js',fix)
    await pause.started
    f.runtime.beginFileTurn(text)
    pause.resume()
    const result=await old
    assert.equal(result.ok,false)
    assert.notEqual(result.effectStatus,'confirmed')
    assert.equal(f.disk(),raw)
    onlyRead(f)
  })
  await check('preserve a write already committed before supersession',async f=>{
    assert.equal((await f.read()).ok,true)
    const pause=delay(true)
    const old=f.write('a.js',fix)
    await pause.started
    assert.equal(f.disk(),applied)
    f.runtime.beginFileTurn(text)
    pause.resume()
    const result=await old
    assert.equal(result.effectStatus,'confirmed')
    assert.equal(result.codeEdit,undefined)
    onlyRead(f)
    assert.equal(f.disk(),applied)
  })
  await check('pending review belongs to the original turn only',async f=>{
    assert.equal((await f.read()).ok,true)
    const permission=Promise.withResolvers()
    const original=f.runtime.respondPermission.bind(f.runtime)
    f.runtime.respondPermission=id=>permission.resolve(id)
    const old=f.write('a.js',fix)
    const id=await permission.promise
    assert.equal(f.runtime.pendingPermissions().length,1)
    f.runtime.beginFileTurn(text+'写入前请让我确认。')
    const pending=f.runtime.pendingPermissions().length
    original(id,true)
    const result=await old
    assert.equal(pending,0)
    assert.equal(result.ok,false)
    assert.equal(f.disk(),raw)
    onlyRead(f)
    assert.equal((await f.read()).ok,true)
    assert.equal(f.tools()[0].name,'search_replace')
  },text+'写入前请让我确认。')
  await check('a rejected repair from the old turn cannot consume the next opportunity',async f=>{
    assert.equal((await f.read()).ok,true)
    const old=f.write('a.js',{replacements:[{old_str:'  return v;',new_str:'  return sibling(v);'}]})
    f.runtime.beginFileTurn(text)
    assert.equal((await old).ok,false)
    onlyRead(f)
    assert.equal((await f.read()).ok,true)
    assert.equal((await f.write('a.js',{replacements:[{old_str:'  return v;',new_str:'  return z;'}]})).ok,false)
    assert.equal((await f.write('a.js',fix)).ok,true)
    assert.equal(f.disk(),applied)
  })
  await check('external change before verification remains distinct',async f=>{
    await f.read()
    assert.equal((await f.write('a.js',fix)).ok,true)
    writeFileSync(join(f.cwd,'a.js'),changed)
    assert.equal((await f.read()).ok,false)
    assert.equal(f.receipt().outputs[0].readback,'different')
    assert.equal(f.receipt().codeReview.verified,0)
    assert.equal(f.disk(),changed)
  })
  await check('missing file after write is not a successful readback',async f=>{
    await f.read()
    assert.equal((await f.write('a.js',fix)).ok,true)
    renameSync(join(f.cwd,'a.js'), join(f.cwd,'moved.js'))
    assert.equal((await f.read()).ok,false)
    assert.equal(f.receipt().confirmed,1)
    assert.equal(f.receipt().outputs[0].readback,undefined)
    assert.equal(f.receipt().codeReview.verified,0)
    assert.match(f.runtime.fileReplyProblem(),/读回/)
  })
  for (const after of [false,true]) {
    await check('abort '+(after?'after reading':'before reading')+' cannot unlock a write',async f=>{
      const controller=new AbortController()
      const call=f.runtime.executeToolWithPermission.bind(f.runtime)
      f.runtime.executeToolWithPermission=(name,input,id)=>call(name,input,id,controller.signal)
      const pause=delay(after)
      const old=f.read()
      await pause.started
      controller.abort()
      f.runtime.executeToolWithPermission=call
      pause.resume()
      const result=await old
      assert.equal(result.ok,false)
      assert(!result.output.includes('return v'))
      onlyRead(f)
      assert.equal((await f.read()).ok,true)
      assert.equal(f.tools()[0].name,'search_replace')
    })
  }
  await check('a superseded Run cannot publish bytes within a turn',async (f,id)=>{
    const pause=delay(true)
    const old=f.read()
    await pause.started
    const run=taskRuntimeRegistry.get(id)
    taskRuntimeRegistry.set(id,{...run,id:run.id+'-new'})
    pause.resume()
    const result=await old
    assert.equal(result.ok,false)
    assert(!result.output.includes('return v'))
    onlyRead(f)
  })
  await check('turn ownership also applies with the limited file planner off',async f=>{
    updateSettings({limitedFileExecutionEnabled:false})
    f.runtime.beginFileTurn('读取 a.js')
    const pause=delay(true)
    const old=f.read()
    await pause.started
    f.runtime.beginFileTurn('读取 b.js')
    pause.resume()
    const result=await old
    assert.equal(result.ok,false)
    assert(!result.output.includes('return v'))
    assert.equal((await f.read('b.js')).ok,true)
  })
  await check('revocation during write preparation keeps the original bytes',async f=>{
    assert.equal((await f.read()).ok,true)
    const pause=delay()
    const old=f.write('a.js',fix)
    await pause.started
    f.revoke()
    pause.resume()
    const result=await old
    assert.equal(result.ok,false)
    assert.notEqual(result.effectStatus,'confirmed')
    assert.equal(f.disk(),raw)
  })
  const reread='重新读取 a.txt，只读不写。'
  await check('only new pages satisfy a paged reread',async f=>{
    const pages=JSON.parse((await f.read('a.txt')).output).pages
    assert(pages>=2)
    const pause=delay()
    const old=f.read('a.txt',2)
    await pause.started
    f.runtime.beginFileTurn(reread)
    assert.equal((await f.read('a.txt')).ok,true)
    pause.resume()
    assert.equal((await old).ok,false)
    assert.deepEqual(f.runtime.pendingSourcePages(),[{path:'a.txt',page:2}])
    for(let i=2;i<=pages;i++)assert.equal((await f.read('a.txt',i)).ok,true)
    assert.equal(f.runtime.fileReplyProblem(),undefined)
    assert.equal(f.receipt().reads,pages)
  },reread,{'a.txt':'more context\n'.repeat(800)})
  const decide='先读取 record.txt 和 rule.txt。生成 note.md，判断目前是否合格，保留原始数据和条件。每条结论旁注明原文件名。写完重读。'
  await check('decision index cannot borrow an excerpt from an earlier turn',async f=>{
    const pause=delay()
    const old=f.read('record.txt')
    await pause.started
    f.runtime.beginFileTurn(decide)
    assert.equal((await f.read('rule.txt')).ok,true)
    pause.resume()
    assert.equal((await old).ok,false)
    assert.equal(f.runtime.decisionCounts(),undefined)
    assert.deepEqual(f.runtime.pendingSourcePages(),[{path:'record.txt',page:1}])
    assert.equal((await f.read('record.txt')).ok,true)
    assert.deepEqual(f.runtime.decisionCounts(),[1,1])
  },decide,{'record.txt':'当前合格 12 件。','rule.txt':'最低要求 10 件。'})
  assert.equal(cases.length,18)
  console.log(JSON.stringify({total:cases.length,passed:cases.filter(test=>test.ok).length,cases}))
  if(cases.some(test=>!test.ok)) process.exitCode=1
}
const timer=setTimeout(()=>{console.error('Test did not reach a deterministic barrier');process.exit(1)},120000)
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timer))

'use strict'

// node --import tsx scripts/verify-r404-bindings-guards.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const Module = require('node:module')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const ts = require('typescript')
const sandbox = join(process.cwd(), 'tmp', 'r404')
fs.mkdirSync(sandbox, {recursive:true})
const root = fs.mkdtempSync(join(sandbox, 'binding-guards-'))
for (const key of ['TMP', 'TEMP', 'TMPDIR', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME']) process.env[key] = root
const { fixture } = require('./code-edit-review-required.cjs')
const { reviewReturnArguments } = require('../src/main/agent/return-argument-review.ts')
const { modelCodeEditOutput } = require('../src/main/agent/code-edit-output.ts')
const { anthropicToolResultBlock } = require('../src/main/anthropic-history.ts')
const shared = require('../src/shared/argument-moves.ts')
const { checkedArgumentMoves } = shared
const swap = [{target:[1],source:[2]}, {target:[2],source:[1]}]
const regular = 'function run(a,b) { return #; }'

// Only parse these strings. Do not evaluate the proposed functions.
function expression(wrapper, text) {
  const file = ts.createSourceFile('original.ts', wrapper.replace('#', text), ts.ScriptTarget.Latest, true)
  assert.deepEqual(file.parseDiagnostics, [])
  let found
  const visit = node => {
    if (ts.isReturnStatement(node)) found = node.expression
    else ts.forEachChild(node, visit)
  }
  visit(file)
  assert.ok(found)
  return found
}

const ast = [
  ['send(a,b)', 'send(b,a)', swap],
  ['envelope.send(a,b)', 'envelope.send(b,a)', swap],
  ['send(a,b)', 'send((b),(a))', swap],
  ['send(a.id,b.id)', 'send(b.id,a.id)', swap],
  ['send(a,b)', 'send(a,a)', [{target:[2],source:[1]}]],
  ['send({a,b})', 'send({b:a,a:b})', [{target:[1,1],source:[1,2]},{target:[1,2],source:[1,1]}]],
  ['send(a,b)', 'send(b,a)', swap, 'function run({input:{a},out:b}) { return #; }'],
  ['send(a,b)', 'send(b,a)', swap, 'function run(a=1,b=2) { return #; }'],
  ['send(a,b)', 'send(a,b)'],
  ['send(a,b)', 'send(b?.id,a)'],
  ['send(a,b)', 'send(b,a)', undefined, 'function run(a,b) { const c = b; return #; }'],
  ['send(a,b)', 'send(b,a)', undefined, 'function run(a,b) { { const b = a; return #; } }'],
  ['send(a,b)', 'send(b,a)', undefined, 'function run(a,b) { try {} catch (b) { return #; } }'],
  ['send(a,b)', 'send(b,a)', undefined, 'function run(a,b=next()) { return #; }'],
  ['send(a,b)', 'send(b,a)', undefined, 'function run(a,...b) { return #; }'],
  ['send(a,b)', 'send(b,a)', undefined, 'function run(a,{[key]:b}) { return #; }'],
  ['send(a,b)', 'send(b,a)', undefined, 'function run(a) { return #; }'],
  ['send(a,a,b)', 'send(a,a,a)'],
  ['send(a,b)', 'other(b,a)'],
  ['send(a,b)', 'send(b,a,a)'],
  ['send(a,b)', 'send?.(b,a)'],
  ['send<T>(a,b)', 'send<T>(b,a)'],
  ['next()(a,b)', 'next()(b,a)'],
  ['obj[send](a,b)', 'obj[send](b,a)'],
  ['send(a,b)', 'send(...b,a)'],
  ['send(a,b,load())', 'send(b,a,load())'],
  ['send(a,b,!!b)', 'send(b,a,b++)'],
  ['send(a,b)', 'send(b,(a=1))'],
  ['send(a,b)', 'send(b,() => a)'],
  ['send(a.id,b.id)', 'send(b["id"],a.id)'],
  ['send(a,b,a || b)', 'send(b,a,other() ?? b)'],
  ['send({a,b})', 'send({b,a})'],
  ['send({a,b})', 'send({b:a,z:b})'],
  ['send({a,b})', 'send({a:b,b:a,b})'],
  ['send({a,b})', 'send({[k]:b,b:a})'],
  ['send({a,b})', 'send({a:b,...b})'],
  ['send({a,b})', 'send({get a(){return b},b:a})'],
  ['send({a,b})', 'send({__proto__:b,b:a})'],
  ['send({w:{x:{y:{a,b}}}})', 'send({w:{x:{y:{a:b,b:a}}}})'],
  ['send(a,b)', 'send(' + ' '.repeat(4200) + 'b,a)'],
]
for (const [from,to,expected,wrapper=regular] of ast) {
  const result = reviewReturnArguments(expression(wrapper,from), expression(wrapper,to))
  assert.deepEqual(result, expected, from + ' => ' + to)
}

const bad = [null, {}, [], 'private', [{}], [{target:[2],source:['token']}],
  [{target:[0],source:[1]}], [{target:[13],source:[1]}], [{target:[0.5],source:[1]}],
  [{target:[NaN],source:[1]}], [{target:[1],source:[1]}], [{target:[2],source:[]}],
  [{target:[2],source:new Array(3)}], [{target:[1,1,1,1,1],source:[2]}],
  [swap[0],swap[0]], Array.from({length:7}, (_,i)=>({target:[i+1],source:[9]}))]
for (const item of bad) assert.equal(checkedArgumentMoves(item),undefined)
const extra = swap.map(m => ({ ...m, raw: 'secret_record' }))
assert.deepEqual(checkedArgumentMoves(extra),swap)

function renderReceipt(zh, receipt) {
  const path = join(__dirname,'../src/renderer/src/components/FileTurnReceiptView.tsx')
  const code = ts.transpileModule(fs.readFileSync(path,'utf8'), {
    fileName:path, compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
  }).outputText
  const mod = new Module(path)
  mod.require = name => {
    if (name === 'react/jsx-runtime' || name === 'lucide-react') return require(name)
    if (name === '../../../shared/argument-moves') return shared
    if (name === '../store') return { useStore: select => select({settings:{language:zh?'zh':'en'}}) }
    if (name === '../design-system') return { EGButton: 'button' }
    if (name === './DisclosureSummary') return { DisclosureSummary: 'summary' }
    if (name.endsWith('.css')) return {}
    assert.fail(name)
  }
  mod._compile(code,path)
  return renderToStaticMarkup(React.createElement(mod.exports.FileTurnReceiptView,{receipt}))
}

const prompt = '依次修复 a.js 和 b.js。每个文件只改一行 return 表达式。修改后完整读回。'
const before = 'function run(oneSource,otherSource) {\n  return send(oneSource,otherSource);\n}\n'
const from = before.split('\n')[1]
const to = '  return send(otherSource,oneSource);'
const input = {file_path:'a.js',replacements:[{old_str:from,new_str:to}]}
const call = {id:'local',name:'search_replace',input}
const after = before.replace(from,to)

async function guard(reason) {
  const f = await fixture('binding-'+reason, before, prompt)
  assert.ok((await f.read()).ok)
  if (reason === 'revoked') f.revoke()
  if (reason === 'stale') fs.writeFileSync(join(f.cwd,'a.js'),before+'// user\n')
  const edit = await f.write('a.js', {...input, ...(reason==='preview'?{dry_run:true}:{})})
  if (reason !== 'confirmed' && reason !== 'changed') {
    assert.equal(edit.ok,false)
    assert.equal(edit.codeEdit,undefined)
    assert.equal(f.receipt().outputs.length,0)
    assert.equal(f.disk(),reason === 'stale' ? before+'// user\n' : before)
    return
  }
  assert.equal(edit.effectStatus,'confirmed')
  assert.equal(f.disk(),after)
  assert.deepEqual(edit.codeEdit.argumentMoves,swap)
  assert.equal(f.receipt().outputs[0].readback,undefined)
  assert.match(f.runtime.rereadInstructions(),/read_file/)
  if (reason === 'changed') {
    fs.writeFileSync(join(f.cwd,'a.js'),before+'// user\n')
    assert.equal((await f.read()).ok,false)
    assert.equal(f.receipt().outputs[0].readback,'different')
    assert.ok(f.runtime.fileReplyProblem())
    assert.equal(f.disk(),before+'// user\n')
    return
  }
  assert.ok((await f.read()).ok)
  assert.ok((await f.read('b.js')).ok)
  assert.ok((await f.write('b.js',{replacements:[{old_str:from,new_str:'  return send((oneSource),otherSource);'}]})).ok)
  assert.ok((await f.read('b.js')).ok)
  assert.equal(f.runtime.fileReplyProblem(),undefined)
  assert.match(f.runtime.rereadInstructions(),/不能据此判定业务对错/)
  assert.deepEqual(f.tools(),[])
  const result = modelCodeEditOutput(call,edit)
  assert.deepEqual(JSON.parse(result).argumentMoves,swap)
  assert.equal(JSON.parse(result).testsRun,false)
  assert.equal(anthropicToolResultBlock(call,edit).content,result)
  assert.equal(modelCodeEditOutput(call,{...edit,ok:false}),edit.output)
  assert.equal(modelCodeEditOutput(call,{...edit,effectStatus:'waiting_reconciliation'}),edit.output)
  assert.equal(modelCodeEditOutput({...call,input:{...input,file_path:'b.js'}},edit),edit.output)
  assert.equal(modelCodeEditOutput({...call,input:{...input,dry_run:true}},edit),edit.output)
  const replay = argumentMoves => modelCodeEditOutput(call,{...edit,codeEdit:{...edit.codeEdit,argumentMoves}})
  for (const value of bad) assert.equal(JSON.parse(replay(value)).argumentMoves,undefined)
  assert.deepEqual(JSON.parse(replay(extra)).argumentMoves,swap)
  assert.doesNotMatch(replay(extra),/secret_record|oneSource|otherSource|send\(/)
  edit.codeEdit.argumentMoves[0].source[0]=9
  const receipt = f.receipt()
  assert.deepEqual(receipt.outputs[0].argumentMoves,swap)
  assert.equal(receipt.outputs[1].argumentMoves,undefined)
  assert.doesNotMatch(JSON.stringify(receipt),/oneSource|otherSource|send\(/)
  for (const zh of [true,false]) {
    const html = renderReceipt(zh,receipt)
    assert.match(html,/data-file-receipt="record"/)
    assert.match(html,/data-argument-changes/)
    assert.match(html,zh?/第 1 次写入.*1 现使用原 2 的表达式.*未验证业务含义/:/Write 1.*1 now uses the expression from 2.*authorized test/)
    const legacy = structuredClone(receipt)
    delete legacy.outputs[0].argumentMoves
    assert.doesNotMatch(renderReceipt(zh,legacy),/data-argument-changes/)
    legacy.outputs[0].argumentMoves=bad[5]
    assert.doesNotMatch(renderReceipt(zh,legacy),/data-argument-changes|token/)
  }
  f.runtime.beginFileTurn(prompt)
  assert.equal(f.receipt(),undefined)
  assert.doesNotMatch(f.runtime.rereadInstructions(),/参数来源位置/)
}

async function main() {
  const scenarios = ['confirmed','revoked','stale','preview','changed']
  for (const reason of scenarios) await guard(reason)
  console.log(JSON.stringify({ast:ast.length, malformed:bad.length, scenarios, rendering:['zh','en']}))
}
main().catch(error=>{console.error(error);process.exitCode=1})

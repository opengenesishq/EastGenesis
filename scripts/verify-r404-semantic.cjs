'use strict'
// node --import tsx scripts/verify-r404-semantic.cjs
// Only compile the fixed, generated grammar below. No code from disk, a
// project, a model, the command line or a handoff fixture enters vm.Script.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')
const { createHash } = require('node:crypto')
const { fixture } = require('./code-edit-review-required.cjs')
const { inspectSingleReturn, returnReviewProblem } = require('../src/main/agent/return-expression-review.ts')
const context = vm.createContext(Object.create(null), {codeGeneration:{strings:false, wasm:false}})
const hash = source => createHash('sha256').update(source).digest('hex')
const initialSeed = 4040107
let seed = initialSeed
const pick = size => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % size
const line = expression => '  return ' + expression + ';'
const body = (args, expression) => 'function action(' + args + ') {\n' + line(expression) + '\n}\n'
const compile = (args, expression) => new vm.Script('(' + body(args, expression) + ')')
const apply = (args, expression) => compile(args, expression).runInContext(context)
const marker = 'SENSITIVE_LITERAL_GENERATED'
const domain = [false, true, null, undefined, -0, 0, 1, -1, NaN, Infinity, 0n, 1n, '', '0', marker,
  Symbol('local'), Object.freeze({}), Object.freeze({})]
const totals = {cases:0, generated:0, expectedSame:0, expectedDifferent:0, comparisons:0, warnings:0,
  unsafeWarnings:0, examples:0, nativeSyntaxErrors:0, syntaxRejected:0, legalSyntax:0, abstentions:0}
const failures = []
async function check(id, run) {
  totals.cases++
  try { await run() } catch (e) { failures.push({id, reason:e.message.slice(0,110)}) }
}
async function review(folder, args, original, proposal, extension='js', wrap=source=>source) {
  const source = wrap(body(args, original))
  const file_path = 'generated.' + extension
  fs.writeFileSync(join(folder, file_path), source)
  const replacements = [{old_str:line(original), new_str:line(proposal)}]
  return inspectSingleReturn(folder, {file_path, replacements}, hash(source), true, true, true)
}

function generated(i) {
  const words = ['level', 'factor', 'limit', 'state', 'raw', 'index', 'base', 'step']
  const order = Array.from({length:3}, () => words.splice(pick(words.length),1)[0] + '_' + i)
  const names = [...order]
  const [a,b,c] = Array.from({length:3}, () => names.splice(pick(names.length),1)[0])
  const defaults = ['0', 'null', 'false', 'true', '""', '"'+marker+'"', String(100 + pick(90))]
  const bind = (name) => order.map(k => k===name ? k+'='+defaults[pick(defaults.length)] : k).join(', ')
  // Same spelling can occupy any role and any argument position. Labels
  // record a property to verify. The independent JS engine checks every one.
  return [
    ['or', bind(a), a+' || '+b, a+' ? '+a+' : '+b, true],
    ['and-null', bind(c), a+' && ('+b+' ?? '+c+')', a+' ? ('+b+' ?? '+c+') : '+a, true],
    ['null', bind(b), a+' ?? '+b, a+' === null ? '+b+' : ('+a+' ?? '+b+')', true],
    ['strict', bind(c), a+' === '+b+' ? '+a+' : '+c, b+' !== '+a+' ? '+c+' : '+a, true],
    ['self', order, a+' !== '+a+' ? '+b+' : '+c, a+' === '+a+' ? '+c+' : '+b, true],
    ['chain', order, a+' === '+b+' && '+b+' === '+c, a+' === '+b+' ? '+b+' === '+c+' : false', true],
    ['nested', bind(a), a+' === '+b+' ? ('+b+' ?? '+c+') : ('+c+' && '+a+')',
      b+' !== '+a+' ? ('+c+' && '+a+') : ('+b+' ?? '+c+')', true],
    ['literal', bind(b), a+' === "'+marker+'" ? '+c+' : '+b, a+' !== "'+marker+'" ? '+b+' : '+c, true],
    ['original', order, a+' || '+b, a+' ? '+a+' : '+b, true],
    ['signed-zero', order, a+' === '+b+' ? '+a+' : '+b, b, false],
    ['nan', order, a+' === '+a, 'true', false],
    ['zero-literal', bind(b), a+' === 0 ? 0 : '+a, a, false],
    ['fallback', bind(c), a+' || '+b, a+' ?? '+b, false],
    ['null-only', bind(b), a+' === null ? '+b+' : '+a, a+' ?? '+b, false],
    ['type', bind(c), a+' === "0" ? '+a+' : '+b, a+' === 0 ? '+a+' : '+b, false],
    ['operand', bind(a), a+' && '+b, b+' && '+a, false],
    ['identity', order, a+' === '+b+' ? '+a+' : '+c, a+' === '+c+' ? '+a+' : '+c, false],
    ['pair-filter', bind(c), a+' === '+b+' ? ('+a+' || '+c+') : '+b,
      b+' !== '+a+' ? '+b+' : ('+a+' ?? '+c+')', false]
  ]
}

async function compare(folder, i, [name,args,original,proposal,same]) {
  totals.generated++
  if (same) totals.expectedSame++
  else totals.expectedDifferent++
  const before = apply(args, original), after = apply(args, proposal)
  let different = false
  for (const a of domain) for (const b of domain) for (const c of domain) {
    if (!Object.is(before(a,b,c), after(a,b,c))) different = true
    totals.comparisons++
  }
  assert.equal(different, !same, 'generator expectation contradicted by native JavaScript')
  const result = await review(folder, args, original, proposal, ['js','cjs','mjs'][i%3])
  assert.equal(result.kind, 'valid')
  if (result.sameSelection) {
    totals.warnings++
    if (different) totals.unsafeWarnings++
  }
  assert.equal(!!result.sameSelection, same, name)
  if (!same) {
    assert.equal(returnReviewProblem(result, true, true), undefined)
    return
  }
  assert.equal(returnReviewProblem(result, false, false), undefined)
  for (const zh of [true,false]) {
    const message = returnReviewProblem(result, zh, true)
    assert.match(message, zh ? /静态核对.*重试一次.*未执行代码或测试/ : /Static comparison.*Retry once.*No code or tests ran/)
    assert(!message.includes(marker) && !message.includes('_'+i) && !message.includes('action('))
    const match = /\(([^()]*)\) → (true|false|0|1|null|"")/.exec(message)
    assert(match, 'no bounded example')
    const values = JSON.parse('['+match[1]+']'), target = JSON.parse(match[2])
    assert.equal(values.length, 3)
    assert(Object.is(before(...values),target) && Object.is(after(...values),target))
  }
  totals.examples++
}

const invalid = [
  ['target','m?.value = n'], ['target','m?.value++'], ['target','++m?.value'], ['target','(m || n) = m'],
  ['target','(m ? n : m) += n'], ['target','m?.[n].field ||= n'], ['target','(m?.value) ??= n'],
  ['target','1 = m'], ['prototype','({__proto__:m, "__proto__":n})'],
  ['parameters','((m,m)=>m)(m,n)'], ['parameters','(function (x, x=0) {return x})(m,n)'],
  ['parameters','(({value:q},q)=>q)(m,n)'], ['parameters','({step(x,x){return x}}).step(m,n)'],
  ['parameters','(function (x,x){"use strict"; return x})(m,n)'],
  ['strict','(function (x=0){"use strict"; return x})(m)'],
  ['strict','((...x)=>{"use strict"; return x})(m)'],
  ['strict','(({x})=>{"use strict"; return x})(m)'],
  ['redeclaration','((m)=>{let m; return m})(n)'],
  ['redeclaration','(({field:x})=>{const {key:x}=n; return x})(m)'],
  ['redeclaration','((x)=>{class x {}; return x})(m)']
]
const legal = [
  'm?.value ?? n', '(m?.value).x = n', 'm.value = n?.field', 'm[n]++', '++m.x', 'delete m?.value',
  '({x:m}=n)', '[m = n] = n', '({__proto__:m,__proto__:n}=m)', '[{__proto__:m,__proto__:n}] = m',
  '({__proto__:m, ["__proto__"]:n})', '({__proto__:m, __proto__(){return n}})',
  '(function (x,x){return x})(m,n)', '((m)=>{var m; return m})(n)',
  '(function (x,x){"use str\\x69ct"; return x})(m,n)', '(function (x=0){"note"; return x})(m)',
  '((m)=>{{let m=n} return m})(n)', '(({q:x},q)=>x+q)(m,n)', '((x=n)=>x)(m)',
  'm?.map(q => q === null ? n : q)', 'm ?? (n || m)', '(m && n) ?? m', 'm && (n ?? m)'
]

async function syntax(folder) {
  // Only parse these expressions. Some intentionally contain writes or calls.
  for (const [i,[issue,expression]] of invalid.entries()) await check('syntax/'+i, async () => {
    assert.throws(() => compile('m,n', expression), SyntaxError)
    totals.nativeSyntaxErrors++
    const result = await review(folder, 'm,n', 'm || n', expression)
    assert.equal(result.kind,'syntax')
    assert.equal(result.issue,issue)
    totals.syntaxRejected++
    for (const zh of [false,true]) {
      const initial = returnReviewProblem(result,zh,true), final = returnReviewProblem(result,zh,false)
      assert.match(initial, zh ? /语法.*重试一次/ : /syntax.*Retry once/)
      assert.match(final, zh ? /本轮停止/ : /Stopped/)
      assert.doesNotMatch(initial, /__proto__|value|field|step\(/)
    }
  })
  for (const [i,expression] of legal.entries()) await check('legal/'+i, async () => {
    compile('m,n', expression)
    totals.legalSyntax++
    const result = await review(folder, 'm,n', 'm || n', expression)
    assert.equal(result.kind,'valid', 'legal '+i+' classified as '+result.kind)
  })
  const duplicate = '(function (x,x){return x})(m,n)'
  const inner = prologue=>s=>s.replace('{\n','{\n  '+prologue+'\n')
  const contexts = [
    [s=>'"use strict";\n'+s,true],
    [s=>'"use str\\x69ct";\n'+s,false],
    [s=>'0; "use strict";\n'+s,false],
    [inner("'earlier'; 'use strict';"),true],
    [inner('"use str\\x69ct";'),false],
    [inner('{"use strict";}'),false],
    [s=>'class Local {\n'+s.replace('function ','')+'}',true],
    [s=>'const container = {\n'+s.replace('function ','')+'}',false]
  ]
  for (const [i,[wrap,strict]] of contexts.entries()) await check('context/'+i,async()=>{
    const parse = ()=>new vm.Script(wrap(body('m,n',duplicate)))
    if (strict) {
      assert.throws(parse,SyntaxError)
      totals.nativeSyntaxErrors++
    } else {
      parse()
      totals.legalSyntax++
    }
    const result = await review(folder,'m,n','m || n',duplicate,'js',wrap)
    assert.equal(result.kind,strict?'syntax':'valid')
    if (strict) {
      assert.equal(result.issue,'parameters')
      totals.syntaxRejected++
    }
  })
}

const skip = [
  ['m,n=(m=1)','m || n','m ? m : n'],
  ['m,n=m','m || n','m ? m : n'],
  ['m,n=(()=>1)()','m || n','m ? m : n'],
  ['{m},n','m || n','m ? m : n'],
  ['m,...n','m || n','m ? m : n'],
  ['m,n','m.value || n','m.value ? m.value : n'],
  ['m,n','m() || n','m() ? m() : n'],
  ['m,n','m + n','n + m'],
  ['m,n','m < n ? m : n','n > m ? m : n'],
  ['m,n','m == null ? n : m','m != null ? m : n'],
  ['m,n','m || n','m || (n=1)'],
  ['m,n','m === n','(m===n) || (false && m())'],
  ['m,n,k','m===n && n===k && k===m','m===n ? (n===k && k===m) : false'],
  ['m,n,k','m || n','!'.repeat(22)+'m ? m : n'],
  ['m,n,k,x','m || n','m ? m : n'],
  ['m=0,n','m || n','m ? m : n','ts'],
  ['m,n','m === n ? m : n','m !== n ? n : m','tsx'],
  ['m,n','m === n ? m : n','m !== n ? n : m','jsx'],
  ['m: number,n: number','m || n','(m as number) || n','ts'],
  ['m,n','m || n','m ? m : n as number','mts']
]

;(async () => {
  const sandbox = await fixture('semantic-generated', {'generated.js':body('m,n','m || n')})
  for (let i=0;i<20;i++) for (const row of generated(i))
    await check(i+'/'+row[0], () => compare(sandbox.cwd, i, row))
  await syntax(sandbox.cwd)
  for (const [i,[args,original,proposal,extension]] of skip.entries()) await check('unknown/'+i, async () => {
    const result = await review(sandbox.cwd,args,original,proposal,extension)
    assert.equal(result.kind,'valid')
    assert.equal(result.sameSelection,undefined)
    assert.equal(returnReviewProblem(result,true,true),undefined)
    totals.abstentions++
  })
  assert.equal(totals.generated,360)
  assert.equal(totals.comparisons,360*domain.length**3)
  console.log(JSON.stringify({suite:'r404-semantic',seed:initialSeed,domain:domain.length,...totals,
    passed:totals.cases-failures.length,failed:failures.length,firstFailures:failures.slice(0,8)}))
  if (failures.length) process.exitCode=1
})().catch(e=>{console.error(e);process.exitCode=1})

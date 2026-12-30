'use strict'
// node --import tsx scope-audit.cjs <isolated build> <new-report-name>
// No candidate is executed. The file planner only reads temporary fixtures.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { hash } = require('./score.cjs')
const base = fs.realpathSync(process.argv[2])
const filename = process.argv[3]
assert(/^[a-z0-9-]+\.json$/.test(filename))
const source = name => path.join(base,name)
const manifest = require(source('manifest.json'))
const imports = ['scripts/code-edit-review-required.cjs','src/main/agent/return-expression-review.ts',
  'src/main/agent/return-parameter-review.ts','src/main/agent/tools/search-replace.ts','src/main/native-tool-runtime.ts']
const fingerprints = Object.fromEntries(imports.map(name => [name,hash(fs.readFileSync(source(name)))]))
for (const name of imports) assert.equal(fingerprints[name],manifest.files[name])
const { fixture } = require(source(imports[0]))
const { reviewSingleReturn } = require(source(imports[1]))
const { onlyParametersRequested } = require(source(imports[2]))
const { spec } = require('./fixture.cjs')
const stock = require('../challenge/task.json')
const activation = {canvas:onlyParametersRequested(spec.prompt),stock:onlyParametersRequested(stock.prompt)}
assert.deepEqual(activation,{canvas:true,stock:false})
const cases = []
const root = 'function f(item, i) {'
const cls = 'class Bag { #value = 1; get(item, i) {'
const check = (name,expected,expr,head=root,tail='}',ext='ts') =>
  cases.push({name,expected,expr,file:'lib/'+name+'.'+ext,text:head+'\n  return item;\n'+tail+'\n'})
check('private-member','valid','item.#value + i',cls,'}}','js')
check('private-static-name','valid','#value in item ? i : 0',cls,'}}','js')
check('private-receiver','scope','other.#value + i',cls,'}}','js')
check('optional-computed','valid','item?.[i]?.size')
check('property-index','scope','item?.[unbound]?.size')
check('object-label','valid','({external: item, i})')
check('computed-unbound','scope','({[missing]: item, i})')
check('callback-shadow','valid','item.map(({sum: i}) => i * 2)')
check('callback-capture','valid','item.map(({sum: val}) => val + i)')
check('callback-sibling','scope','item.map(k => k + i).map(j => j + k)')
check('callback-binding','scope','item.map(({sum: val}) => sum + i)')
check('function-local','valid','item.map(function read(val) { return val * i })')
check('catch-binding','valid','(() => { try { return item() } catch (err) { return err } })()')
check('param-binding','valid','i + item','const fn = ({pair: [item, i]}) => {')
check('param-binding-alias','scope','pair + item','const fn = ({pair: [item, i]}) => {')
check('rest-binding','valid','item + i[0]','function f(item, ...i) {')
check('defaults','valid','item + i','function f(item, i = 2) {')
check('assertion','valid','(item as USD).amount','type USD = {amount:number};\n'+root)
check('type-query','valid','item as typeof model','declare const model: string;\n'+root)
check('generic-call','valid','item.get<USD>(i)','type USD = number;\n'+root)
check('template','valid','`label ${item} #${i}`')
check('template-unbound','scope','`label ${missing}`')
check('regex','valid','/unknown/.test(item)')
check('jsx-literal','valid','<span title={item}>{i}</span>',root,'}','tsx')
check('jsx-component','scope','<External title={item} />',root,'}','tsx')
check('explicit-outer','scope','item + factor','const factor = 2;\n'+root)
check('unicode','valid','item + 价格','function f(item, 价格) {')
check('escaped','valid',String.raw`item + \u0069`)
check('implicit-arguments','scope','arguments[0] + i')
check('instance-access','scope','this.#value + i',cls,'}}','js')
check('private-typo','scope','item.#missing + i',cls,'}}','js')
check('base-access','scope','super.key + i','class P {}\nclass Bag extends P { get(item, i) {','}}','js')
async function inspect() {
  const fixtureData = Object.fromEntries(cases.map(row=>[row.file,row.text]))
  const f = await fixture('boundary',fixtureData)
  const results = []
  for (const row of cases) {
    const proposal = {file_path:row.file,replacements:[{old_str:'  return item;',new_str:'  return '+row.expr+';'}]}
    const before = hash(row.text)
    const actual = await reviewSingleReturn(f.cwd,proposal,before,true,true)
    const plain = await reviewSingleReturn(f.cwd,proposal,before,true,false)
    assert.equal(hash(f.disk(row.file)),before)
    results.push({name:row.name,expected:row.expected,actual,plain,matched:row.expected===actual})
  }
  const unexpected = results.filter(c=>!c.matched)
  const report = {createdAt:new Date().toISOString(),scope:'Isolated source planner only. Strict interpretation for parameters and private names, including boundary observations.',
    manifest:hash(fs.readFileSync(source('manifest.json'))),desktop:manifest.outputs['out/main/desktop.js'],
    fingerprints,probe:hash(fs.readFileSync(__filename)),activation,results,total:results.length,matched:results.length-unexpected.length}
  fs.writeFileSync(path.join(__dirname,filename),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log({total:results.length,matched:report.matched,unexpected})
}
inspect().catch(error => {console.error(error);process.exitCode=1})

'use strict'

// Static React strings only. No DOM, Electron, real store, network or window.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const Module=require('node:module')
const React=require('react')
const {renderToStaticMarkup}=require('react-dom/server')
const ts=require('typescript')
const legacy=process.argv.includes('--baseline')
const {WORKBENCH_TRANSLATIONS:text}=require('../src/renderer/src/i18n/workbenchTranslations.ts')
let tests,lang
const path=join(__dirname,'../src/renderer/src/components/workbench/TestPanel.tsx')
const code=ts.transpileModule(readFileSync(path,'utf8'),{fileName:path,compilerOptions:{
  target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
const mod=new Module(path)
mod.require=name=>{
  if (name==='react/jsx-runtime' || name==='lucide-react') return require(name)
  if (name==='../../i18n') return {useT:()=>key=>text[key]?.[lang]??key}
  if (name==='../../design-system') return {EGButton:()=>null,EGActionIcon:()=>null}
  if (name==='./PanelHeader') return {PanelHeader:()=>null,PanelRefresh:()=>null}
  if (name==='./useProjectTests') return {useProjectTests:()=>tests}
  assert.fail(name)
}
mod._compile(code,path)
const command={label:'npm run test:unit',id:'test-a',source:'package-script'}
const passed={status:'passed',...command,commandId:command.id,exitCode:0,evidenceId:'local-1',runId:'local-1',
  stdout:'verified <example>',stderr:'',durationMs:10}
const render=(result={},controller={})=>{
  tests={activeId:'local',commands:[command],stream:'stdout',result:{...passed,...result},...controller}
  return renderToStaticMarkup(React.createElement(mod.exports.default))
}
const issues=[
  [{},{stale:true}],[{},{commands:[]}],[{},{commands:[{...command,id:'other'}]}],
  [{evidenceError:'test inputs changed'}],[{evidenceId:''}],[{runId:'wrong'}],[{exitCode:null}],[{exitCode:1}]
]
const green=html=>html.includes('test-status-passed')
let misleading=0
for(lang of ['zh','en']) {
  for (const [result,controller] of issues) {
    const html=render(result,controller)
    assert.match(html,/verified &lt;example&gt;/)
    if(green(html)) misleading++
    if(!legacy) assert.match(html,/data-project-test-validity="unverified"/)
  }
  for(const status of ['failed','cancelled','timed_out','launch_failed','output_limit']) {
    const historical=render({status,exitCode:1},{stale:true})
    assert.ok(!green(historical))
    assert.ok(historical.includes(text['projectTestStatus_'+status][lang]))
  }
  const current=render()
  assert.ok(green(current))
  if(!legacy) {
    assert.match(current,lang==='zh'?/覆盖范围/:/coverage/)
    assert.match(current,/<bdi>npm run test:unit<\/bdi>/)
    assert.match(text.projectReviewTestsPassed[lang],lang==='zh'?/所选命令.*当时/:/Selected command.*at the time/)
  }
}
console.log(JSON.stringify({misleading,invalid:issues.length*2,otherStatuses:10,restored:2}))
assert.equal(misleading,legacy?issues.length*2:0)

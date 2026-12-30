'use strict'
// Execute only the actual before-quit listener from index.ts. Every lifecycle
// dependency including app.quit is an in-memory fake; never import Electron.
const ts = require('typescript')
const fs = require('node:fs')
const vm = require('node:vm')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { setImmediate: tick } = require('node:timers/promises')
const source = fs.readFileSync(join(__dirname,'../src/main/index.ts'),'utf8')
const ast = ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true)
const found = ast.statements.filter(s => ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) &&
  s.expression.expression.getText() === 'app.on' && s.expression.arguments[0]?.text === 'before-quit')
assert.equal(found.length,1)
const flags = ast.statements.filter(s => ts.isVariableStatement(s) &&
  s.declarationList.declarations.every(d => /^(quitting|quitCleanup\w*)$/.test(d.name.getText())))
assert(flags.length >= 2)
const program = ts.transpileModule([...flags, ...found].map(s => s.getText()).join('\n'), {
  compilerOptions:{ module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
const sync = ['unsubscribeTraySessionEvents','unsubscribeDesktopSettings','stopRoutineScheduler',
  'stopProjectConnectorAutoRefreshScheduler','stopDataRetentionExpiryScheduler',
  'stopProviderProfileWebDavAutoSync','stopProviderProfileS3AutoSync','disposeOfficeVisualPreviews',
  'disposeProjectTestRuns','disposeProjectDebuggers']
const serial = ['finishTemporaryTaskChildren','disposeRoutineSessionLifecycle','disposeAll']
const parallel = ['disposeProjectIndexers','disposeTypeScriptLanguageServers','stopProviderGateway']
const drain = 'flushProviderHealth'
const all = [...sync,...serial,...parallel,drain]
const rows = []
async function check(name, task) {
  try { await task(); rows.push({ name, ok:true }) }
  catch (error) {
    console.error('FAIL', name, error.name, error.message.split('\n')[0].slice(0,80))
    rows.push({ name, ok:false })
  }
}
function simulate({ hold, fault, owner=true } = {}) {
  const steps = [], errors = [], gate = Promise.withResolvers()
  let handler
  function quit() {
    let prevented = 0
    handler({ preventDefault() { prevented++ } })
    return prevented
  }
  const harness = {
    singleInstanceOwner:owner,
    console:{error(...args) { errors.push(args) }},
    app:{
      on(key, fn) { assert.equal(key,'before-quit'); handler = fn },
      quit() { steps.push('quit'); steps.push(quit() === 0 ? 'allowed' : 'blocked') }
    }
  }
  for (const key of all) {
    harness[key] = () => {
      steps.push(key)
      if (key === fault) {
        if (sync.includes(key)) throw Error(key)
        return Promise.reject(Error(key))
      }
      if (key === hold) return gate.promise.then(() => { steps.push(key+' done') })
      if (!sync.includes(key)) return Promise.resolve()
    }
  }
  harness.sessionManager = { disposeAll:harness.disposeAll }
  vm.runInNewContext(program,harness,{timeout:3000})
  return { quit, steps, errors, release:() => gate.resolve() }
}
function verify(state, errorCount) {
  for (const k of all) assert.equal(state.steps.filter(x => x === k).length,1,'count '+k)
  assert.deepEqual(state.steps.slice(-3),[drain,'quit','allowed'])
  assert.deepEqual(state.steps.filter(s => serial.includes(s)),serial)
  assert.equal(state.errors.length,errorCount)
}
async function run() {
  await check('not owner',async () => {
    const s = simulate({ owner:false })
    assert.equal(s.quit(),0)
    await tick()
    assert.deepEqual(s.steps,[])
  })
  await check('ordinary exit',async () => {
    const s = simulate()
    assert.equal(s.quit(),1)
    await tick()
    verify(s,0)
  })
  for (const hold of [...serial,...parallel,drain]) await check('repeat during '+hold,async () => {
    const s = simulate({hold})
    try {
      assert.equal(s.quit(),1)
      await tick()
      assert(s.steps.includes(hold))
      assert(!s.steps.includes('quit'))
      assert.equal(s.quit(),1)
      assert.equal(s.quit(),1)
      assert(!s.steps.includes('quit'))
      if (hold !== drain) assert(!s.steps.includes(drain))
    } finally { s.release() }
    await tick()
    assert.equal(s.steps.filter(k => k===hold+' done').length,1)
    s.steps.splice(s.steps.indexOf(hold+' done'),1)
    verify(s,0)
  })
  for (const fault of all) await check('other cleanup after '+fault,async () => {
    const s = simulate({fault})
    assert.equal(s.quit(),1)
    await tick()
    verify(s,1)
  })
  await check('index failure still waits for last gateway receipt', async () => {
    const s = simulate({hold:'stopProviderGateway',fault:'disposeProjectIndexers'})
    try {
      assert.equal(s.quit(),1)
      await tick()
      assert(!s.steps.includes(drain))
      assert(!s.steps.includes('quit'))
    } finally { s.release() }
    await tick()
    assert(s.steps.indexOf('stopProviderGateway done') < s.steps.indexOf(drain))
    verify(s,1)
  })
  const failures = rows.filter(r => !r.ok).map(r => r.name)
  console.log(JSON.stringify({passed:rows.length-failures.length,total:rows.length,failures}))
  if (failures.length) process.exitCode = 1
}
run().catch(error => {console.error(error);process.exitCode = 1})

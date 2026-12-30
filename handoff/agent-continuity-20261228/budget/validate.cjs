'use strict'
const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
const {spawnSync} = require('node:child_process')
const original = path.resolve(__dirname, '../../..')
if (process.cwd() === original) throw Error('Use an isolated source snapshot')
const out = path.resolve(process.argv[2])
fs.mkdirSync(out)
const source = [
  'src/main/budget/request-budget-types.ts','src/main/budget/request-budget-accounting.ts','src/main/budget/request-budget-store.ts',
  'src/main/budget/request-billing-deadline.ts','src/main/budget/canonical-request-budget.ts','src/main/budget/task-budget-projection.ts',
  'src/main/task/model-attempt-budget.ts','src/main/task/model-attempt-runtime.ts','src/main/model/native-request-budget.ts',
  'src/main/model/native-request-cost.ts','src/main/model/native-output-limit.ts','src/main/task/openai-model-attempt-runtime.ts',
  'src/main/task/anthropic-model-attempt-runtime.ts','src/main/openaiEngine.ts','src/main/anthropicEngine.ts',
  'src/main/agent/model-dag-decomposer.ts','src/main/agent/task-decomposer.ts','src/main/index.ts','src/main/sessionManager.ts',
  'scripts/model-attempt-usage-required.mjs','scripts/native-executor-receipt-required.mjs','scripts/request-budget-reconciliation-required.mjs',
  'scripts/council-runtime-required.mjs','scripts/goal-billing-deadline-required.cjs'
]
const digest = filename => crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')
const result = {scope:'Isolated workspace. Offline fixtures. No user data, public endpoints or live models.', started:new Date(),
  node:process.version, runs:[], hashes:Object.fromEntries(source.map(file => [file,digest(file)]))}
const save = () => fs.writeFileSync(path.join(out,'validation.json'),JSON.stringify(result,null,2)+'\n')
const env = {...process.env}
for (const key of Object.keys(env)) if (/^(CAOGEN_|OPENAI_|ANTHROPIC_|GEMINI_)/.test(key)) delete env[key]
const profile = fs.mkdtempSync(path.join(require('os').tmpdir(), 'eg-budget-checks-'))
Object.assign(env,{CAOGEN_TEST_USER_DATA:profile,CAOGEN_USER_DATA_DIR:profile,HOME:profile,USERPROFILE:profile})
save()
function run(id,args) {
  const begin=Date.now()
  const response = spawnSync(process.execPath,args,{env,encoding:'utf8',windowsHide:true,timeout:300000,maxBuffer:16*1024*1024})
  const ms = Date.now()-begin
  const record = {name:id,args:args.map(arg=>arg.replace(out,'.')),ms,exit:response.status,error:response.error?.message}
  const output = [response.stdout,response.stderr,record.error].filter(Boolean).join('\n').replace(/\x1b\[[0-9;]*m/g,'')
  fs.writeFileSync(path.join(out,id+'.log'),output)
  if (id==='context-pack' && !response.status) fs.copyFileSync('test-results/context-pack-electron-runtime/latest.json',path.join(out,'context-pack.json'))
  if (id==='outbound' && !response.status) fs.copyFileSync('test-results/outbound-context-policy/latest.json',path.join(out,'outbound.json'))
  result.runs.push(record); save()
  console.log(id,response.status,ms+'ms',output.trim().slice(response.status===0 ? -140 : -1300))
}
run('reconciliation',['scripts/request-budget-reconciliation-required.mjs',path.join(out,'reconciliation.json')])
run('canonical',['scripts/canonical-request-budget-required.mjs'])
run('deadline',['--import','tsx','scripts/goal-billing-deadline-required.cjs',path.join(out,'deadline.json')])
run('view',['--import','tsx','scripts/task-budget-projection-required.ts'])
run('ipc',['scripts/task-budget-ipc-required.mjs'])
run('receipt',['scripts/native-executor-receipt-required.mjs'])
run('usage',['scripts/model-attempt-usage-required.mjs',path.join(out,'usage.json')])
run('stream',['--import','tsx','scripts/openai-stream-termination-required.ts'])
run('council',['scripts/council-runtime-required.mjs'])
run('outbound',['scripts/outbound-context-policy-required.mjs'])
if (!process.argv.includes('--short')) {
  run('context-pack',['scripts/context-pack-electron-runtime-required.mjs'])
  run('context-projection',['scripts/context-source-projection-required.mjs',path.join(out,'projection')])
  for (const name of ['node','web']) run('tsc-'+name,['node_modules/typescript/bin/tsc','--noEmit','--incremental','false','-p','tsconfig.'+name+'.json'])
  run('build',['node_modules/electron-vite/bin/electron-vite.js','build'])
}
result.checkedAgainstWorkspace=new Date()
result.changedFiles=source.filter(file=>result.hashes[file]!==digest(path.resolve(original,file)))
result.passed=result.runs.every(task=>task.exit===0)
save()
console.log('exit',result.passed,'source changes',result.changedFiles)
if (!result.passed) process.exitCode=1

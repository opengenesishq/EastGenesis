'use strict'
// Run in an isolated source snapshot with a new output directory as the first parameter.
const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
const {spawnSync} = require('node:child_process')
if (process.cwd() === path.resolve(__dirname, '../../..')) throw Error('Use a separate source snapshot')
const out = path.resolve(process.argv[2])
fs.mkdirSync(out)
const result = {scope:'Isolated workspace. Offline fixtures. Compilation and Electron Vite build.', started: new Date(), node: process.version, runs:[]}
const save = () => fs.writeFileSync(path.join(out, 'validation.json'), JSON.stringify(result, null, 2) + '\n')
const source = [
  'src/main/model/provider-token-usage.ts','src/main/provider/providerUsageSummary.ts','src/main/provider/modelAttemptCost.ts',
  'src/main/provider/anthropicOpenAiGateway.ts','src/main/provider/providerGatewayResponse.ts',
  'src/main/task/openai-model-attempt-runtime.ts','src/main/task/anthropic-model-attempt-runtime.ts',
  'src/main/task/model-attempt-runtime.ts','src/main/task/model-attempt-schema.ts',
  'src/main/openaiEngine.ts','src/main/anthropicEngine.ts','src/main/anthropicMessagesAdapter.ts','src/main/googleGenAiAdapter.ts',
  'src/main/protocol-adapters/openai-compatible.ts','src/main/protocol-adapters/openai-compatible-stream.ts',
  'src/main/agent/model-dag-decomposer.ts','src/shared/provider-token-totals.ts','src/shared/model-attempt-types.ts',
  'src/shared/provider-usage-types.ts','src/renderer/src/components/settings/ProviderUsageDashboard.tsx',
  'src/renderer/src/components/settings/provider-usage-cost-view.ts','src/renderer/src/i18n/providerSetupTranslations.ts',
  'src/renderer/src/styles.css','scripts/model-attempt-usage-required.mjs'
]
const digest = filename => crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')
result.hashes = Object.fromEntries(source.map(file => [file, digest(file)]))
const env = {...process.env}
for (const key of Object.keys(env)) if (/^(CAOGEN_|OPENAI_|ANTHROPIC_|GEMINI_)/.test(key)) delete env[key]
const profile = fs.mkdtempSync(path.join(require('os').tmpdir(), 'eg-usage-checks-'))
Object.assign(env, { CAOGEN_TEST_USER_DATA: profile, CAOGEN_USER_DATA_DIR: profile, HOME: profile, USERPROFILE: profile })
save()
function run(id, args) {
  const begin = Date.now()
  const response = spawnSync(process.execPath,args, {env,encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:16*1024*1024})
  const ms = Date.now() - begin
  const record = {name:id, args:args.map(arg=>arg.replace(out,'.')),ms, exit:response.status, error:response.error?.message}
  const output = [response.stdout, response.stderr, record.error].filter(Boolean).join('\n').replace(/\x1b\[[0-9;]*m/g,'')
  fs.writeFileSync(path.join(out, id + '.log'),output)
  if (id === 'context-pack' && response.status === 0) fs.copyFileSync('test-results/context-pack-electron-runtime/latest.json',path.join(out,'context-pack.json'))
  result.runs.push(record)
  save()
  console.log(id, response.status, ms + 'ms', output.trim().slice(response.status === 0 ? -150 : -900))
}
run('usage', ['scripts/model-attempt-usage-required.mjs',path.join(out,'usage.json')])
run('stream', ['--import', 'tsx','scripts/openai-stream-termination-required.ts'])
run('receipt', ['scripts/native-executor-receipt-required.mjs'])
run('context-pack', ['scripts/context-pack-electron-runtime-required.mjs'])
run('context-projection', ['scripts/context-source-projection-required.mjs',path.join(out,'projection')])
for (const name of ['node','web']) run('tsc-' + name,['node_modules/typescript/bin/tsc','--noEmit','--incremental','false','-p','tsconfig.' + name + '.json'])
run('build',['node_modules/electron-vite/bin/electron-vite.js','build'])
result.checkedAgainstWorkspace = new Date()
result.changedFiles = source.filter(file => result.hashes[file] !== digest(path.resolve(__dirname,'../../..',file)))
result.passed = result.runs.every(task=>task.exit===0)
save()
console.log('exit', result.passed, 'source changes',result.changedFiles)
if (!result.passed) process.exitCode = 1

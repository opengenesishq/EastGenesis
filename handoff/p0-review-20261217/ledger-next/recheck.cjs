const {spawnSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const source = path.resolve(__dirname,'../../..')
const work = fs.mkdtempSync(path.join(__dirname,'fixture-'))
const checks = []
const files = [
  'scripts/write-build-log.mjs',
  'scripts/validate-build-uniqueness.mjs',
  'scripts/lib/update-manifest-common.mjs',
  'scripts/validate-windows-signing.mjs',
  'scripts/lib/release-provenance.cjs',
  'electron-builder.release.cjs',
  'electron-builder.windows-preview.cjs',
  'package.json',
  'resources/installer.nsh'
]

function save(file, contents) {
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, contents)
}

function snapshot(directory, includeLedger = false) {
  for (const file of files) {
    if (!includeLedger && /build-log|build-uniqueness|update-manifest/.test(file)) continue
    save(path.join(directory,file),fs.readFileSync(path.join(source,file)))
  }
}

function execute(cwd, name, expected, args) {
  const run = spawnSync(process.execPath,args,{cwd, encoding:'utf8', windowsHide:true})
  if (run.error) throw run.error
  const item = {name, expected, observed: run.status, correct: run.status === expected,
    stdout: run.stdout.trim().split(/\r?\n/g),stderr:run.stderr.trim()}
  checks.push(item)
  return item
}

snapshot(work,true)
function ledgerScenario(dir) {
  const base = path.join(work,dir)
  const history = path.join(base,'build-log.json')
  const write = (title,expected = 0) => execute(work,dir + '/' + title,expected,['scripts/write-build-log.mjs','--dir',dir])
  const check = (title,expected = 0) => execute(work,dir + '/' + title,expected,['scripts/validate-build-uniqueness.mjs','--platform','win','--dist',dir])
  const artifact = (version,content) => save(path.join(base,'EastGenesis Setup ' + version + '.exe'),content)
  const read = () => JSON.parse(fs.readFileSync(history,'utf8'))
  const replace = data => save(history,data)
  artifact('0.1.9','sample A')
  write('initial')
  return {base,check,write,artifact,read,replace}
}

const overwrite = ledgerScenario('overwrite')
overwrite.write('repeat').records = overwrite.read().length
overwrite.check('clean')
overwrite.artifact('0.1.9','sample B')
overwrite.check('same name before recording',1)
overwrite.write('record changed artifact')
overwrite.check('same name after recording',1)

for (const [name, data] of [['broken-syntax','[{'],['broken-record','[{}]']]) {
  const test = ledgerScenario(name)
  test.replace(data)
  test.artifact('0.1.9','sample B')
  test.check('validate',1)
  test.write('refuse to overwrite',1)
}

const renamed = ledgerScenario('renamed')
fs.renameSync(path.join(renamed.base,'EastGenesis Setup 0.1.9.exe'),path.join(renamed.base,'EastGenesis Setup 0.1.9 x64.exe'))
save(path.join(renamed.base,'EastGenesis Setup 0.1.9 x64.exe'),'sample B')
renamed.check('same version changed name before recording',1)

const separate = ledgerScenario('coexist')
save(path.join(work,'package.json'),JSON.stringify({version:'0.1.10'}))
separate.artifact('0.1.10','sample B')
separate.write('upgrade').records = separate.read().map(r=>[r.version,r.artifact])
separate.check('new and old versions')

const installer = 'dist/EastGenesis Setup 0.1.9.exe'
const app = 'dist/win-unpacked/EastGenesis.exe'
for (const [name,expected,testFiles] of [
  ['empty',1,{}],
  ['only-app',1,{[app]:'valid'}],
  ['only-setup',1,{[installer]:'valid'}],
  ['both',0,{[app]:'valid',[installer]:'valid'}],
  ['invalid-app',1,{[app]:'invalid',[installer]:'valid'}],
  ['invalid-setup',1,{[app]:'valid',[installer]:'invalid'}],
  ['multiple',1,{[app]:'valid',[installer]:'invalid','dist/EastGenesis Setup 0.1.10.exe':'valid'}]
]) {
  const cwd = path.join(work,'sign-'+name)
  snapshot(cwd)
  for (const [file,state] of Object.entries(testFiles)) save(path.join(cwd,file),state)
  // Restrict the test double to inert text fixtures in a new node child.
  const args = name === 'empty' ? [] : ['--require',path.join(__dirname,'mock-signing.cjs')]
  const result = execute(cwd,'sign/'+name,expected,[...args,'scripts/validate-windows-signing.mjs'])
  result.fixture = testFiles
}
const sourceHash = Object.fromEntries(files.slice(0,4).map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(source,file))).digest('hex')]))
const report = {created:new Date().toISOString(),sandbox:path.basename(work),sourceHash,
  scope:'Isolated text fixtures only. Signature subprocesses simulated except the empty case. No executable started.',checks}
save(path.join(__dirname,'results.json'),JSON.stringify(report,null,2)+'\n')
for (const {name,observed,expected,correct} of checks) console.log(name,observed,expected,correct?'OK':'MISMATCH')
if (checks.some(item=>!item.correct)) process.exitCode = 1

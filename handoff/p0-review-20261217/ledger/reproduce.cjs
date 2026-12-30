// Run with node from this checkout. All writes, including gate reports, stay in a fresh sandbox beside this file.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const source = path.resolve(__dirname,'../../..')
const sandbox = fs.mkdtempSync(path.join(__dirname,'isolated-'))
const scripts = ['write-build-log.mjs','validate-build-uniqueness.mjs','lib/update-manifest-common.mjs']
fs.mkdirSync(path.join(sandbox,'scripts','lib'), {recursive:true})
for (const script of scripts) {
  fs.copyFileSync(path.join(source,'scripts',script),path.join(sandbox,'scripts',script))
}
const outcomes = []
function setVersion(version) {
  fs.writeFileSync(path.join(sandbox,'package.json'), JSON.stringify({version}))
}
function scenario(name, version = '0.1.9') {
  const dir = path.join(sandbox,name)
  fs.mkdirSync(dir)
  setVersion(version)
  function artifact(version, data) {
    // These .exe placeholders are inert, short text files, used only as hash inputs.
    fs.writeFileSync(path.join(dir,'EastGenesis Setup '+version+'.exe'),data)
  }
  function invoke(label, command, ...args) {
    const res = spawnSync(process.execPath, ['scripts/'+command+'.mjs', ...args], {cwd: sandbox, encoding: 'utf8'})
    if (res.error) throw res.error
    const log = path.join(dir,'build-log.json')
    let entries
    try {
      entries = JSON.parse(fs.readFileSync(log,'utf8')).map(r=>({artifact:r.artifact, version:r.version, sha512:r.sha512.slice(0,10)}))
    } catch(e) {
      entries = fs.existsSync(log) ? 'invalid JSON' : 'absent'
    }
    const files = fs.readdirSync(dir).filter(n=>n.endsWith('.exe')).map(n=>({artifact:n,sha512:createHash('sha512').update(fs.readFileSync(path.join(dir,n))).digest('base64').slice(0,10)}))
    outcomes.push({name, label, command,args, exit:res.status, entries,files, output: (res.stdout+res.stderr).trim()})
  }
  const record=label=>invoke(label,'write-build-log','--dir',name)
  const check=(label,...extra)=>invoke(label,'validate-build-uniqueness','--platform','win','--dist',name,...extra)
  return {dir, artifact,record,check}
}

const a=scenario('overwritten')
a.artifact('0.1.9','release A')
a.check('no history')
a.record('initial')
a.record('repeat')
a.check('unchanged')
a.artifact('0.1.9','release B')
a.check('same filename now different bytes, before recording')
a.record('record changed artifact')
a.check('changed, after recording')
const b=scenario('next-release')
b.artifact('0.1.9','release A')
b.record('initial')
setVersion('0.1.10')
b.artifact('0.1.10','release B')
b.record('record two separate installer versions with package 0.1.10')
b.check('different versions checked after writing')
const c=scenario('corrupt-log')
c.artifact('0.1.9','release A')
c.record('initial')
fs.appendFileSync(path.join(c.dir,'build-log.json'),']')
c.artifact('0.1.9','release B')
c.check('unreadable history')
c.record('re-record after corruption')
c.check('changed after recording on corrupt history')
const d=scenario('empty')
d.check('empty')
d.check('optional','--optional')
const report={runDate:'2026-12-17',note:'Only copied scripts with synthetic text samples; no release output modified',sandbox:path.basename(sandbox), outcomes}
fs.writeFileSync(path.join(__dirname,'results.json'),JSON.stringify(report,null,2))
for (const r of outcomes) console.log(r.name, r.label,r.exit,r.entries.length,r.output.slice(0,122))

const fs = require('node:fs')
const path = require('node:path')
const asar = require('@electron/asar')
const sha = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex')
const archive = path.join(__dirname, 'candidate/win-unpacked/resources/app.asar')
const contents = asar.listPackage(archive)
const files = fs.readdirSync(path.join(__dirname,'out'), {recursive:true, withFileTypes:true})
const checks = []
for (const file of files.filter(entry=>entry.isFile())) {
  const full = path.join(file.parentPath || file.path, file.name)
  const relative = path.relative(__dirname,full)
  const hash = sha(fs.readFileSync(full))
  const same = sha(asar.extractFile(archive,relative))===hash
  checks.push({relative,hash,same})
}
const pkg = JSON.parse(asar.extractFile(archive,'package.json'))
const extraFiles = contents.filter(p=>p.startsWith('\\out\\') && !fs.existsSync(path.join(__dirname,p)))
const result = {version:pkg.version,appAsarSha256:sha(fs.readFileSync(archive)),files:checks.length,
  different:checks.filter(c=>!c.same).length,extraFiles,checks}
fs.writeFileSync(path.join(__dirname,'verification.json'),JSON.stringify(result,null,2))
console.log({...result,checks:undefined,extraFiles:extraFiles.length})
if (result.different || extraFiles.length || !checks.length) process.exitCode=1

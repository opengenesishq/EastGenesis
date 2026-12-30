const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const dir = path.join(__dirname, 'signing-fixture')
for (const name of ['scripts/validate-windows-signing.mjs','scripts/lib/release-provenance.cjs','electron-builder.release.cjs','electron-builder.windows-preview.cjs','package.json','resources/installer.nsh']) {
  const dest = path.join(dir, name)
  fs.mkdirSync(path.dirname(dest), {recursive:true})
  fs.copyFileSync(name, dest)
}
const check=spawnSync(process.execPath,['scripts/validate-windows-signing.mjs'],{cwd:dir,encoding:'utf8'})
console.log(JSON.stringify({exit:check.status,stdout:check.stdout,stderr:check.stderr,hasDist:fs.existsSync(path.join(dir,'dist'))},null,2))

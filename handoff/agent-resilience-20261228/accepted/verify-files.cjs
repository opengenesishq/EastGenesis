// Offline, read-only. Default to this workspace. Supply an isolated build root as the first argument to compare out/ too.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const sha = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex')
const manifest = require('./manifest.json')
const root = path.resolve(process.argv[2] || path.join(__dirname, '../../..'))
function compare(expected, roots) {
  const actual = new Map()
  function visit(relative) {
    const file = path.join(root, relative)
    if (!fs.existsSync(file)) return
    const entry = fs.lstatSync(file)
    if (entry.isDirectory()) {
      for (const name of fs.readdirSync(file)) visit(relative + '/' + name)
    } else if (entry.isFile()) actual.set(relative, sha(fs.readFileSync(file)))
    else throw new Error('Unexpected file type in ' + relative)
  }
  for (const name of roots) visit(name)
  const differences = Array.from(new Set([...actual.keys(), ...Object.keys(expected)])).filter(name=>actual.get(name)!==expected[name])
  assert.deepEqual(differences, [])
  return actual.size
}
assert.equal(sha(JSON.stringify(manifest.files)), manifest.inputRootSha256)
const inputs = compare(manifest.files, ['src','scripts','resources','package.json','package-lock.json','electron.vite.config.ts','tsconfig.node.json','tsconfig.web.json'])
const outputs = process.argv[2] ? compare(manifest.output, ['out']) : 'skipped'
const results = require('./runs.json')
assert.equal(results.length, 41)
for (const command of results) {
  assert.equal(command.code, 0, command.id)
  assert.equal(command.signal, null, command.id)
  if (command.groups) assert.deepEqual(command.invoked, command.groups, command.id)
}
console.log(JSON.stringify({inputs, outputs, existingRunRecords: results.length}))

'use strict'
// Read the ASAR as data only. Never require any module from inside the archive.
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { strict: assert } = require('node:assert')

async function main() {
  const [frozen, file] = process.argv.slice(2)
  const project = path.join(frozen, 'package.json')
  const expected = JSON.parse(fs.readFileSync(project, 'utf8'))
  const outputs = JSON.parse(fs.readFileSync(0, 'utf8'))
  const modulePath = createRequire(project).resolve('@electron/asar')
  const asar = await import(pathToFileURL(modulePath).href)
  const pkg = JSON.parse(asar.extractFile(file, 'package.json'))
  for (const key of ['version', 'name', 'main', 'productName']) assert.equal(pkg[key], expected[key])
  const entry = pkg.main.replace(/^\.\//, '')
  assert(Object.hasOwn(outputs, entry))
  const files = asar.listPackage(file)
    .map(item => item.replaceAll('\\', '/').replace(/^\/+/, ''))
    .filter(item => item.startsWith('out/'))
    .filter(item => {
      const info = asar.statFile(file, path.normalize(item), false)
      assert(!info.link && !info.unpacked)
      return !info.files
    })
  assert.deepEqual(files.sort(), Object.keys(outputs).sort())
  for (const [name, hash] of Object.entries(outputs)) {
    const data = asar.extractFile(file, path.normalize(name))
    assert.equal(createHash('sha256').update(data).digest('hex'), hash)
  }
  process.stdout.write(JSON.stringify({ matchedOutputs: files.length, main: entry, version: pkg.version }))
}

// Parent deliberately consumes only the exit code and the success projection.
main().catch(() => { process.exitCode = 1 })

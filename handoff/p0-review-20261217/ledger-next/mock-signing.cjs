const {readFileSync} = require('node:fs')
const {basename,relative} = require('node:path')
const childProcess = require('node:child_process')
const {syncBuiltinESMExports} = require('node:module')
if (!process.cwd().startsWith(__dirname + require('node:path').sep + 'fixture-')) {
  throw new Error('This fixture is restricted to test output directories')
}
const original = childProcess.spawnSync
childProcess.spawnSync = (cmd,args,options) => {
  if (cmd === 'cmd') return {status:0,stdout:'',stderr:''}
  if (basename(cmd).toLowerCase().startsWith('signtool')) {
    const target = args.at(-1)
    if (relative(process.cwd(),target).startsWith('..')) throw new Error('Expected a test fixture')
    const expected = readFileSync(target,'utf8')
    if (!['valid','invalid'].includes(expected)) throw new Error('Inert text fixtures only')
    console.log('[MOCK] ' + relative(process.cwd(),target) + ' ' + expected)
    return {status:expected === 'valid' ? 0 : 1,stdout:'',stderr:''}
  }
  return original(cmd,args,options)
}
syncBuiltinESMExports()

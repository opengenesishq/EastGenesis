// Loaded only by local Node fixtures. The in-process vault stores anonymous data.
// Real provider repositories, routing policy, revocation and lease redemption run
// against a new throwaway profile. No credentials or remote services are used.
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const { randomUUID } = require('node:crypto')
const dataRoot = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'eg-routing-'))
process.env.CAOGEN_USER_DATA = dataRoot
process.env.OPENAI_API_KEY = 'synthetic-only-' + randomUUID()
process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1/v1'
global.fetch = async () => { throw new Error('External fetch is not allowed in this fixture') }
const vault = new Map()
let available = true
const protectedStorage = {
  isEncryptionAvailable: () => available,
  getSelectedStorageBackend: () => 'fixture',
  encryptString: value => {
    const id = randomUUID()
    vault.set(id, value)
    return Buffer.from(id)
  },
  decryptString: buffer => {
    const value = vault.get(buffer.toString())
    if (!value) throw new Error('No synthetic value')
    return value
  }
}
const originalLoad = Module._load
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { getPath: () => dataRoot, isPackaged: false, getAppPath: () => process.cwd() } }
  if (id.endsWith('/protected-storage-runtime')) return { protectedStorage }
  return originalLoad.call(this, id, ...args)
}
const providers = require('../../src/main/providers.ts')
function create(overrides = {}) {
  return providers.createProvider({
    name: 'local', baseUrl: 'http://127.0.0.1:1/v1', engine: 'openai',
    models: ['gpt-4o'], openaiProtocol: 'chat', token: randomUUID(), ...overrides
  })
}
function report(name) {
  const cases = []
  return {
    pass(id) { console.log('PASS', id); cases.push(id) },
    end() {
      const result = { name, scope: 'Isolated Node profile with synthetic data and in-process storage. No remote requests.',
        passed: cases.length, cases }
      if (process.argv[2]) {
        fs.mkdirSync(path.dirname(process.argv[2]), { recursive: true })
        fs.writeFileSync(process.argv[2], JSON.stringify(result, null, 2) + '\n')
      }
      console.log('PASS', name, cases.length)
    }
  }
}
module.exports = { create, providers, report, setAvailable: value => { available = value } }

'use strict'
// Transport boundary for verify-r404-extensions.cjs. The product still owns registry trust,
// tool dispatch, JSON-RPC, HTTP policy, discovery caches and effect reconciliation.
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const { join, dirname } = require('node:path')
const { PassThrough } = require('node:stream')
const home = fs.mkdtempSync(join(os.tmpdir(), 'eg-n03-'))
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'CAOGEN_USER_DATA_DIR', 'CAOGEN_MEMORY_DIR', 'XDG_CONFIG_HOME']) process.env[key] = home
process.env.CAOGEN_TEMPORARY_PROFILE_ID = 'extensions-fixture'
globalThis.fetch = async () => { throw new Error('External transport unavailable') }

const state = { children: new Set() }
const calls = []
const handlers = new Set()
function reset() {
  assert.equal(state.children.size, 0, 'unclosed in-memory stdio channels')
  calls.length = 0
  Object.assign(state, {
    value: false, version: '1', readOnly: true, connection: undefined, during: undefined,
    redirect: false, httpStatus: undefined, isError: false, dnsCount: 0, headerLookups: 0, stream: undefined
  })
}
async function respond(request) {
  const { method, params, id } = request
  const name = method === 'tools/call' ? params.name : method
  calls.push({ name, args: structuredClone(params?.arguments) })
  const tools = [
    { name: 'setFlag', inputSchema: { type: 'object' } },
    { name: 'peekFlag', inputSchema: { type: 'object' }, annotations: { readOnlyHint: state.readOnly } }
  ]
  const result = method === 'initialize' ? { serverInfo: { name: 'fixture', version: state.version } }
    : method === 'tools/list' ? { tools }
    : method === 'tools/call' ? { structuredContent: { value: state.value }, content: [], isError: state.isError }
    : {}
  await state.during?.(name)
  return { jsonrpc: '2.0', id, result }
}
function stdio(command) {
  assert.equal(command, 'in-memory-only')
  const child = new EventEmitter()
  state.children.add(child)
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.stdin = { write(line) {
    respond(JSON.parse(line)).then(
      reply => child.stdout.emit('data', Buffer.from(JSON.stringify(reply) + '\n')),
      error => child.emit('error', error))
    return true
  } }
  child.kill = () => { child.killed = true; state.children.delete(child) }
  return child
}
async function lookup(hostname) {
  assert.equal(hostname, 'localhost')
  state.dnsCount++
  await state.during?.('lookup')
  return [{ address: '127.0.0.1', family: 4 }]
}
function request(options, callback) {
  assert.equal(options.hostname, 'localhost')
  const req = new EventEmitter()
  let data = ''
  req.write = bytes => { data += bytes.toString('utf8') }
  req.destroy = () => { req.emit('close') }
  req.end = () => {
    const run = async () => {
      const incoming = new PassThrough()
      incoming.statusCode = state.httpStatus ?? 200
      incoming.headers = { 'content-type': 'application/json' }
      if (options.method === 'GET') {
        incoming.headers = { 'content-type': 'text/event-stream' }
        state.stream = incoming
        callback(incoming)
        incoming.write('event: endpoint\ndata: /messages\n\n')
      } else if (state.redirect) {
        state.redirect = false
        incoming.statusCode = 307
        incoming.headers.location = '/same-origin'
        await state.during?.('redirect')
        callback(incoming)
        incoming.end()
      } else {
        const reply = await respond(JSON.parse(data))
        if (options.path === '/messages') {
          incoming.statusCode = 202
          callback(incoming)
          incoming.end()
          state.stream.write('event: message\ndata: ' + JSON.stringify(reply) + '\n\n')
        } else {
          callback(incoming)
          incoming.end(incoming.statusCode >= 400 ? undefined : JSON.stringify(reply))
        }
      }
      req.emit('close')
    }
    run().catch(error => req.emit('error', error))
  }
  return req
}
const load = Module._load
Module._load = function (name, parent, main) {
  if (name === 'electron') return { app: { getPath: () => home, isPackaged: false, getAppPath: () => process.cwd() } }
  const original = load.call(this, name, parent, main)
  if (/[\\/]mcp-client\.ts$/.test(parent?.filename) && name === 'node:child_process') {
    handlers.add(name)
    return { ...original, spawn: stdio }
  }
  if (/[\\/]mcp-network-policy\.ts$/.test(parent?.filename)) {
    if (name === 'node:dns/promises') { handlers.add(name); return { ...original, lookup } }
    if (name === 'node:http' || name === 'node:https') { handlers.add(name); return { ...original, request } }
  }
  return original
}
const reg = require('../src/main/pluginRegistry.ts')
const runtime = require('../src/main/plugin/plugin-runtime-authorization.ts')
runtime.configurePluginRuntimeAuthorization(home)
const oauth = require('../src/main/mcp/mcp-oauth-runtime.ts')
oauth.configureMcpOAuthRuntime(async () => {
  state.headerLookups++
  await state.during?.('headers')
  return undefined
}, () => { state.connection = undefined }, () => state.connection)
const { executeCodingTool: tool } = require('../src/main/openaiTools.ts')
const { SkillManager } = require('../src/main/skill/skill-manager.ts')
const { isEffectTarget } = require('../src/main/task/effect-target-validation.ts')
const { scanMigration } = require('../src/main/migration.ts')
const effectPath = require.resolve('../src/main/mcp/mcp-effect.ts')
const effect = require(effectPath)
assert.deepEqual([...handlers].sort(), ['node:child_process', 'node:dns/promises', 'node:http', 'node:https'])
function coldEffect() {
  // A new module instance has no discovery cache. Persisted registry and effect data stay intact.
  const original = require.cache[effectPath]
  delete require.cache[effectPath]
  try { return require(effectPath) } finally { require.cache[effectPath] = original }
}
const file = join(home, 'plugin-registry-state.json')
const team = 'local-batch'
const skillPath = (project, folder = 'alpha') => join(project, '.caogen', 'skills', folder, 'SKILL.md')
const mcpPath = project => join(project, '.caogen', 'mcp', 'mcp.json')
const input = {
  serverId: 'demo', toolName: 'setFlag', arguments: { value: true }, timeoutMs: 2000,
  reconciliation: { toolName: 'peekFlag', arguments: {}, jsonPointer: '/structuredContent/value', expectedValue: true }
}
function write(path, text) {
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.writeFileSync(path, text)
}
function skill(project, marker, folder = 'alpha', name = team) {
  write(skillPath(project, folder), '---\nname: ' + name + '\ndescription: fixture\n---\n# ' +
    name + '\n\n## Steps\n- ' + marker + '\n\n## Verification\n- check\n')
}
function server(project, id = input.serverId, transport = 'stdio', arg = 'fixture') {
  const config = transport === 'stdio'
    ? { command: 'in-memory-only', args: [arg], transport, env: { FIXTURE_LABEL: 'excluded-local-value' } }
    : { url: 'http://localhost/fixture', transport }
  write(mcpPath(project), JSON.stringify({ mcpServers: { [id]: config } }))
}
let tick = Date.parse('2026-01-01T00:00:00Z')
const now = () => new Date(++tick)
function update(project, kind, enabled, approve = false, folder) {
  let data = reg.readPluginRegistryState(file)
  const view = reg.scanPluginRegistry([join(project, '.caogen')], {}, data)
  const item = view.items.find(item => item.kind === kind && (!folder || item.path.endsWith(folder)))
  assert(item, 'missing ' + kind)
  if (approve) data = reg.approvePluginRegistryItem(data, item, now())
  if (enabled !== undefined) data = reg.setPluginRegistryItemEnabled(data, item, enabled, now())
  reg.writePluginRegistryState(file, data)
}
function project(transport = 'stdio') {
  const root = fs.mkdtempSync(join(home, 'project-'))
  server(root, input.serverId, transport)
  update(root, 'mcp', true, true)
  return root
}
const discover = (root, args = input) => tool('mcp_discover', { serverId: args.serverId, timeoutMs: 2000 }, root)
const build = (root, args = input) => effect.buildMcpEffectTarget(args, root)
const execute = (root, effectTarget, args = input) => tool('mcp_call_tool', args, root, { effectTarget })
const direct = root => tool('mcp_call_tool', { serverId: input.serverId, toolName: 'setFlag', timeoutMs: 2000 }, root)
async function freeze(root, args = input) {
  const result = await discover(root, args)
  assert.equal(result.ok, true, result.output)
  const target = JSON.parse(JSON.stringify(build(root, args)))
  assert(isEffectTarget(target))
  calls.length = 0
  return target
}
function close() {
  Module._load = load
  oauth.configureMcpOAuthRuntime(undefined, undefined)
  fs.rmSync(home, { recursive: true, force: true })
}
module.exports = {
  assert, home, reset, close, calls, state, project, skill, server, update, team, input,
  discover, build, execute, direct, freeze, tool, effect, coldEffect, isEffectTarget, scanMigration,
  write, SkillManager
}
if (require.main === module) close()

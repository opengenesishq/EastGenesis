'use strict'
// Collect the two real retrieval projections before opening the answer key.
// No model, live connector, local HTTP receiver, Electron runtime or installed browser.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { Module, createRequire } = require('node:module')
const { compileFunction } = require('node:vm')
const { execFileSync } = require('node:child_process')
const { join, resolve } = path
const repo = resolve(__dirname, '..')
const groups = { '--focus': 'C', '--absence': 'D', '--relations': 'E' }
const flags = process.argv.slice(2).filter(flag => Object.hasOwn(groups, flag))
assert.ok(flags.length <= 1, 'Choose only one independent library per process')
const group = groups[flags[0]] ?? 'B'
const [name, base] = {
  B: ['blind', '77e9d92c87a137770c23765306b787395fcc3e1f'],
  C: ['focus', 'e106ef00a9ec304fd009387dcfaebe4a9b12161f'],
  D: ['absence', '3ca905483ccb1f7031ff23181842d01e13a8d4e8'],
  E: ['relations', '5d4c1188218ea1b74a042ffd16b9c2f38354c2a7']
}[group]
const before = process.argv.includes('--before')
const temp = join(repo, 'tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const work = fs.realpathSync(fs.mkdtempSync(join(temp, 'knowledge-' + name + '-')))
assert.equal(path.dirname(work), fs.realpathSync(temp))
assert.equal(fs.realpathSync(temp), temp)
for (const key of ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'CAOGEN_USER_DATA_DIR', 'CAOGEN_USER_DATA', 'ELECTRON_OVERRIDE_DIST_PATH']) process.env[key] = work
process.env.GOMAXPROCS = '1'
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
require('tsx/cjs')
const sessions = join(work, 'sessions')
const projects = join(work, 'projects')
fs.mkdirSync(sessions)
fs.mkdirSync(projects)

const rejectedReads = []
let network = 0
global.fetch = require('node:net').Socket.prototype.connect = () => {
  network++
  throw Error('No network permitted in this fixture')
}
const original = join(__dirname, 'fixtures', 'r404-knowledge-blind')
const fixtures = join(__dirname, 'fixtures', 'r404-knowledge-' + name)
const sha = text => createHash('sha256').update(text).digest('hex')
const hashes = {
  B: {
    'library.json': '54cdac458316af6c3c222e1bedf9f8fa42c521378e35b6504e9952413d80ff60',
    'questions.json': '7a3abf41ef484a0778a50120e879f56067db861b42bc99ee5a78343469a689c0',
    'protocol.md': 'c1aa855a4d79454abea74f62d003297cec3bbfe95613a097c33f1374f9aebdb9',
    'gold.json': '9ca7ac520f18e89b70be4cab6cde4d9cfa16bb0d1dc79cd928db2629e444170e'
  },
  C: {
    'library.json': 'd17b95fe763792c0bd5c0389e70e7b5ae43ed34ab60230534e98ab61b5726ef5',
    'questions.json': 'db62f6bc589bc292cf62e93b402f4a56b6b1d22e3b625c64df39ad68cd396ec5',
    'protocol.md': '8521973c3a094f6b1e7da3f6480299e73c3231ca5aada871bf795f94603d4212',
    'gold.json': '725b0fd1149ce40af09508bb3acd895026cae256fa618a723eb190edb642af81'
  },
  D: {
    'library.json': '4659c9960cbc08a4b54d64bbfbc41fe0e0469d5b8ef4dfcfeb0427a48c9a494a',
    'questions.json': 'baec278358a857f7ee0b4e9dc4923a99921a68a077bfe6f35da24be59bd6b06e',
    'protocol.md': 'e684c502dd705f923f83776061ef0cd52375433700c72df0c1bcfcf5e937a0c2',
    'gold.json': '95796da59ec6c502930d4a7a072012a68cb4a9b20c599d58e4249d93df5fe58e'
  },
  E: {
    'library.json': '523334f2c8a9cc3d80672ace646abad498d788189cb3f84452ebf0277fc1edae',
    'questions.json': '7aaa09caf8ccba29469c58e3c0b83d5da5698178bdb382d83d4c1c0ef05b8462',
    'protocol.md': '1504b27936e04829674f69f6649d0e213231134fd07762ba5cac192befc3bc7a',
    'gold.json': '7a121c100aabcebfaaa4423f9ce8a5a4f765bd488b8a9df44391f051f2186e1d'
  }
}
const pins = { ...hashes[group], 'score.cjs': 'c997989323669225a99feaa80bdced615e0f7605d97b0fc47d333562a551ab62' }
function verify(name) {
  const file = join(name === 'score.cjs' ? original : fixtures, name)
  assert.equal(sha(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')), pins[name], name)
  return file
}
const docs = require(verify('library.json'))
const questions = require(verify('questions.json'))
verify('protocol.md')
const shared = docs.filter(d => d.scope === 'open')
const isolated = docs.filter(d => d.scope !== 'open')
assert.equal(shared.length, 20)
assert.equal(isolated.length, 2)
const pathFor = d => join(work, 'files', d.id, d.source)
const forbidden = new Set(isolated.map(pathFor))

const modules = new Set(['src/shared/knowledge-passages.ts', 'src/shared/knowledge-corpus.ts',
  'src/main/project-workspace/project-knowledge-search.ts'])
if (!before || group !== 'B') modules.add('src/shared/knowledge-selectors.ts')
if (!before || group === 'D' || group === 'E') modules.add('src/shared/knowledge-focus.ts')
if (!before || group === 'E') {
  modules.add('src/shared/knowledge-facts.ts')
  modules.add('src/shared/knowledge-query.ts')
}
if (!before) modules.add('src/shared/knowledge-relations.ts')
const seen = {}
const ts = Module._extensions['.ts']
Module._extensions['.ts'] = (mod, file) => {
  const key = path.relative(repo, file).split(path.sep).join('/')
  if (!modules.has(key)) return ts(mod, file)
  const source = before
    ? execFileSync('git', ['show', base + ':' + key], { cwd: repo, encoding: 'utf8', windowsHide: true })
    : fs.readFileSync(file, 'utf8')
  seen[key] = sha(source.replace(/\r\n/g, '\n'))
  if (!before) return ts(mod, file)
  mod._compile(require('esbuild').transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
}

const read = fs.readFileSync
fs.readFileSync = function (file, ...args) {
  if (typeof file === 'string' && forbidden.has(resolve(file))) {
    rejectedReads.push(file)
    throw Error('Attempted to read unauthorized document')
  }
  return read.call(this, file, ...args)
}
const save = (name, value) => fs.writeFileSync(join(work, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const handlers = new Map()
const sent = []
function mock(dependency, exports) {
  const id = require.resolve(dependency)
  require.cache[id] = { id, filename: id, loaded: true, exports }
}
mock('electron', { app: { getPath: () => sessions }, BrowserWindow: { fromWebContents: sender => sender },
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } })
mock('../src/main/desktop-window-registry', { desktopWindowRole: () => 'task' })
mock('../src/main/task-window', { taskSessionForWindow: sender => sender.owner })
mock('../src/main/sessionManager', { sessionManager: {
  whenInitialized: async () => {},
  get: id => ({ meta: { id, status: 'idle', createdAt: 12345, workspaceId: id } }),
  send: async (id, { text }) => { sent.push({ id, text }); return true }
} })
require('../src/main/ipc/knowledge-handlers').registerKnowledgeIpc()
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
const { searchProjectKnowledge } = require('../src/main/project-workspace/project-knowledge-search')
const { listWorkflowEvidence } = require('../src/main/task/workflow-ledger-api')
const invoke = (name, owner, id, ...args) => handlers.get('knowledge:' + name)(
  { sender: { owner, isDestroyed: () => false } }, id, ...args)

async function setup() {
  const store = await openProjectWorkspaceStore(projects)
  const resources = docs.map(doc => {
    const file = pathFor(doc)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, doc.content, { flag: 'wx' })
    return { id: doc.id, kind: 'knowledge_base', path: file, ...(doc.scope === 'deny' && { egressPolicy: 'deny' }) }
  })
  for (const [id, list] of [['shared', shared], ['other', isolated]]) {
    const payload = list.map(({ scope, ...rest }) => rest)
    assert.equal((await invoke('store', id, id, payload)).stored, list.length)
    const authorized = resources.filter((r, i) => (docs[i].scope === 'other') === (id === 'other'))
    await store.createWorkspace({ id, name: id, kind: 'office', resources: authorized })
  }
  await assert.rejects(invoke('ask', 'shared', 'other', 'GLASSNAVE'), /无法访问其他任务/)
  await assert.rejects(invoke('ask', 'other', 'shared', 'Saltmarsh'), /无法访问其他任务/)
  assert.equal(sent.length, 0)
}

async function collect({ id, query }) {
  const cursor = sent.length
  const reply = await invoke('ask', 'shared', 'shared', query, { limit: 3 })
  assert.equal(reply.accepted, reply.hitCount > 0)
  assert.equal(sent.length, cursor + Number(reply.accepted))
  const prompt = sent[cursor]?.text
  let rows = []
  if (reply.accepted) {
    assert.equal(sent[cursor].id, 'shared')
    const ending = '\n\n用户问题:' + query
    assert.ok(prompt.endsWith(ending))
    rows = prompt.split('【参考资料】\n').at(-1).slice(0, -ending.length).split('\n')
  }
  assert.equal(reply.hitCount, rows.length)
  assert.equal(reply.citations.length, rows.length)
  assert.equal(reply.citationSources?.length ?? 0, rows.length)
  const session = rows.map((line, n) => {
    const tag = '[' + (n + 1) + '] '
    assert.ok(line.startsWith(tag))
    const source = reply.citationSources[n]
    const doc = shared.find(d => d.id === source.docId)
    assert.ok(doc)
    assert.deepEqual(source, { docId: doc.id, title: doc.title, source: doc.source })
    assert.equal(reply.citations[n], tag + '「' + doc.title + ' · ' + doc.source + '」')
    return { number: n + 1, ...source, snippet: line.slice(tag.length) }
  })
  assert.deepEqual(reply.sources.map(s => s.docId), [...new Set(session.map(s => s.docId))])
  const result = await searchProjectKnowledge(projects, { projectId: 'shared', query, limit: 3 })
  assert.equal(result.connectors.length + result.connectorErrors.length, 0)
  const project = result.results.map((r, n) => {
    const doc = shared.find(d => d.id === r.resourceId)
    assert.ok(doc)
    assert.equal(r.path, pathFor(doc))
    assert.equal(r.source, r.path)
    assert.equal(r.version, 'sha256:' + sha(doc.content))
    assert.equal(r.contentDigest, r.version)
    return { number: n + 1, docId: r.resourceId, path: path.relative(work, r.path), version: r.version,
      evidenceId: r.evidenceId, snippet: r.snippet }
  })
  return { id, query, reply, prompt, session, project }
}

async function run() {
  await setup()
  const rows = []
  for (const q of questions) rows.push(await collect(q))
  const ledger = await listWorkflowEvidence({ projectId: 'shared' }, projects)
  for (const row of rows) {
    for (const item of row.project) {
      assert.ok(ledger.some(e => e.evidenceId === item.evidenceId &&
        'sha256:' + e.contentDigest === item.version && e.metadata?.resourceId === item.docId &&
        e.metadata?.queryDigest === 'sha256:' + sha(row.query)))
    }
  }
  for (const d of isolated) assert.ok(!JSON.stringify({ rows, ledger }).includes(d.content), d.id)
  assert.deepEqual(rejectedReads, [])
  assert.equal(network, 0)
  assert.equal(Object.keys(seen).length, modules.size)
  save('raw.json', { pins, seen, rows, ledger })
  verify('gold.json')
  const scorer = verify('score.cjs')
  // Every set uses the unmodified B evaluator. Only relative fixture paths differ.
  const binding = {}
  if (group !== 'B') compileFunction(fs.readFileSync(scorer, 'utf8'), ['require', 'module'], { filename: scorer })(
    createRequire(join(fixtures, 'questions.json')), binding)
  const score = group !== 'B' ? binding.exports : require(scorer)
  const session = score(rows, 'session')
  const project = score(rows, 'project')
  save('scores.json', { session, project })
  const errors = result => result.evaluated.filter(row => row.expected && !row.quotes).map(row => row.id)
  console.log(JSON.stringify({ status: 'measured', before, group,
    falseEmpty: { session: errors(session), project: errors(project) }, work: path.relative(repo, work), queries: rows.length,
    sends: sent.length, evidence: ledger.length, network, rejectedReads: rejectedReads.length,
    session: session.summary, project: project.summary }))
}

run().catch(error => { console.error(work, error); process.exitCode = 1 })

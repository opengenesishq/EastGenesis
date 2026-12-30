// Offline project search, connector cache and session citations. Each run uses a fresh
// temporary profile. Only the connector transport, desktop window and model dispatch are fake.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkRenderer } from './fixtures/desktop-renderer.mjs'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))
const digest = data => createHash('sha256').update(data, 'utf8').digest('hex')

// Isolate substitutions in the child processes. Use real project storage, evidence,
// connector policy, cache files, session indexes, IPC handlers and retrieval.
function substitute(moduleName, exports) {
  const id = require.resolve(moduleName)
  require.cache[id] = { id, filename: id, loaded: true, exports }
}

async function projects(base, seed) {
  const { createProjectConnectorReadResult, connectorEvidenceDigest } = require('../src/main/project-workspace/connector-resource')
  const source = 'https://example.invalid/readme'
  const content = 'pearl checkpoint，离线样本 "MN56"\n'
  let reads = 0
  substitute('../src/main/project-workspace/project-connector-read-adapter', {
    readProjectConnector: async (project, id) => {
      reads++
      return createProjectConnectorReadResult(project, id, { source, version: 'v1', data: content })
    }
  })
  const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
  const { searchProjectKnowledge } = require('../src/main/project-workspace/project-knowledge-search')
  const { listWorkflowEvidence } = require('../src/main/task/workflow-ledger-api')
  const { mutateProjectConnector } = require('../src/main/project-workspace/project-connector-lifecycle')
  const { readProjectConnectorCache } = require('../src/main/project-workspace/project-connector-cache')
  const store = await openProjectWorkspaceStore(base)
  const local = []
  for (const [projectId, marker, other] of [['alpha', 'ALPHA42', 'BETA57'], ['beta', 'BETA57', 'ALPHA42']]) {
    const path = join(base, projectId + '.md')
    const resourceId = projectId + '-resource'
    if (seed) {
      writeFileSync(path, 'project memo orchid priority ' + marker + '\n', { flag: 'wx' })
      await store.createWorkspace({ id: projectId, name: projectId, kind: 'office', resources: [
        { id: resourceId, kind: 'knowledge_base', path }
      ] })
    }
    const result = await searchProjectKnowledge(base, { projectId, query: 'orchid priority' })
    assert.equal(result.results.length, 1)
    const [row] = result.results
    assert.equal(row.resourceId, resourceId)
    assert.ok(row.snippet.includes(marker) && !row.snippet.includes(other))
    assert.equal(row.version, row.contentDigest)
    const evidence = await listWorkflowEvidence({ projectId }, base)
    assert.ok(evidence.some(e => e.evidenceId === row.evidenceId && 'sha256:' + e.contentDigest === row.version))
    assert.ok(!JSON.stringify(evidence).includes(marker))
    assert.equal((await searchProjectKnowledge(base, { projectId, query: other })).results.length, 0)
    local.push({ projectId, version: row.version, evidenceId: row.evidenceId })
  }

  const projectId = 'pearls', resourceId = 'reference'
  if (seed) {
    const connector = {
      schemaVersion: 1, connectorId: 'generic', version: 'v1', usage: ['knowledge_source'],
      capabilities: ['resource:read'], dataDirection: 'read',
      authorization: { subject: 'personal', principalId: 'fixture', scopes: ['read'], status: 'active' },
      revocation: { behavior: 'deny_new_operations', purgeCachedData: true },
      writePolicy: { effect: 'required', reconciliation: 'manual_only' }
    }
    await store.createWorkspace({ id: projectId, name: projectId, kind: 'office', resources: [
      { id: resourceId, kind: 'connector', uri: source, connector }
    ] })
  }
  const expected = digest(content)
  const lookup = async () => {
    const result = await searchProjectKnowledge(base, { projectId, query: 'pearl checkpoint' })
    assert.deepEqual(result.connectorErrors, [])
    assert.equal(result.results.length, 1)
    const [row] = result.results
    assert.equal(row.contentDigest, 'sha256:' + expected)
    assert.equal(row.resourceId, resourceId)
    assert.ok(row.snippet.includes('MN56'))
    return row.evidenceId
  }
  const initial = await lookup()
  assert.equal(await lookup(), initial)
  assert.equal(reads, seed ? 1 : 0, 'cache hit must not re-read the connector')
  if (seed) {
    const refreshed = await mutateProjectConnector(base, projectId, resourceId, { kind: 'request_refresh' })
    const lifecycle = refreshed.resources[0].connector.lifecycle
    assert.equal(lifecycle.refresh.status, 'succeeded')
    assert.equal(lifecycle.cache.status, 'ready')
    assert.equal(reads, 2, 'one read plus one manual refresh')
  }
  const after = await lookup()
  assert.equal(reads, seed ? 2 : 0)
  const cache = await readProjectConnectorCache(base, projectId, resourceId)
  assert.equal(cache.data, content)
  assert.equal(cache.citation.contentDigest, 'sha256:' + expected)
  const evidence = await listWorkflowEvidence({ projectId }, base)
  for (const id of [initial, after]) assert.ok(evidence.some(e => e.evidenceId === id))
  assert.ok(evidence.some(e => e.evidenceId.startsWith('connector-refresh:')))
  assert.ok(evidence.every(e => e.contentDigest === expected))
  assert.ok(!JSON.stringify(evidence).includes('MN56'))
  for (const value of [expected, 'sha256:' + expected.slice(1), 'sha256:' + expected + '0', 'sha256:' + 'z'.repeat(64)]) {
    assert.throws(() => connectorEvidenceDigest(value), /contentDigest/)
  }
  return { local, cachedEvidence: after, cacheDigest: cache.citation.contentDigest }
}

async function sessions(base, seed) {
  const routes = new Map(), sent = []
  substitute('electron', {
    app: { getPath: () => base },
    BrowserWindow: { fromWebContents: w => w },
    ipcMain: { handle: (key, handler) => routes.set(key, handler) }
  })
  substitute('../src/main/desktop-window-registry', { desktopWindowRole: () => 'task' })
  substitute('../src/main/task-window', { taskSessionForWindow: w => w.session })
  substitute('../src/main/sessionManager', { sessionManager: {
    whenInitialized: async () => {},
    get: () => ({ meta: { status: 'idle' } }),
    send: async (id, request) => { sent.push({ id, text: request.text }); return true }
  } })
  require('../src/main/ipc/knowledge-handlers').registerKnowledgeIpc()
  const invoke = (action, id, ...args) => routes.get('knowledge:' + action)(
    { sender: { isDestroyed: () => false, session: id } }, id, ...args
  )
  const first = { id: 's', title: 'Scattered', source: 'notes/scattered.md', content: 'alpha and gamma or beta. alpha and gamma or beta.' }
  const exact = { id: 'p', title: 'Exact', source: 'notes/exact.md', content: 'alpha beta gamma. verified phrase.' }
  const second = { id: 's', title: 'Secondary', source: 'notes/second.md', content: 'alpha beta gamma. South only.' }
  const multiple = { id: 'd', title: 'Two passages', source: 'notes/chunks.md',
    content: 'canary first ' + 'filler '.repeat(82) + '\n\ncanary second ' + 'marker '.repeat(82) }
  if (seed) {
    await Promise.all([
      invoke('store', 'north', [first]), invoke('store', 'north', [exact]),
      invoke('store', 'south', [second]), invoke('store', 'multi', [multiple])
    ])
    assert.equal((await invoke('store', 'north', [exact])).stored, 2)
  }
  const north = await invoke('ask', 'north', 'alpha beta gamma')
  const south = await invoke('ask', 'south', 'alpha beta gamma')
  const multi = await invoke('ask', 'multi', 'canary')
  const miss = await invoke('ask', 'north', 'inexistentword')
  assert.deepEqual(sent.map(s => s.id), ['north', 'south', 'multi'])
  assert.ok(!miss.accepted && !miss.hitCount && !miss.citations.length)
  assert.ok(sent[0].text.includes('[1] alpha beta gamma. verified phrase.') && !sent[0].text.includes('South only'))
  assert.ok(sent[1].text.includes('South only') && !sent[1].text.includes('verified phrase'))
  assert.ok(sent[2].text.includes('[2]'))
  for (const [reply, docs] of [[north, [exact, first]], [south, [second]], [multi, [multiple, multiple]]]) {
    assert.ok(reply.accepted)
    assert.equal(reply.hitCount, docs.length)
    assert.deepEqual(reply.sources.map(s => s.docId), [...new Set(docs.map(d => d.id))])
    assert.deepEqual(reply.citationSources, docs.map(({ id, title, source }) => ({ docId: id, title, source })))
    assert.deepEqual(reply.citations, docs.map((d, i) => '[' + (i + 1) + '] 「' + d.title + ' · ' + d.source + '」'))
  }
  return { north, south, multi }
}

// Replay recorded IPC responses in the production panel. Include a pre-upgrade
// response with only distinct sources to lock down renderer compatibility.
async function renderer(result) {
  const source = `
    import { createRoot } from 'react-dom/client'
    import './src/renderer/src/styles.css'
    import KnowledgePanel from './src/renderer/src/components/knowledge/KnowledgePanel'
    const root = createRoot(document.getElementById('root'))
    window.forbidden = []
    window.calls = []
    window.agentDesk = new Proxy({
      knowledgeAsk: async (id, query) => {
        window.calls.push([id, query])
        return window.replies[id]
      }
    }, { get: (o,k) => k in o ? o[k] : () => window.forbidden.push(String(k)) })
    window.mount = id => root.render(<KnowledgePanel sessionId={id} active={true}/>)
  `
  const plugin = {
    name: 'knowledge-replay',
    setup(build) {
      build.onResolve({ filter: /knowledge-evidence\.jsx$/ }, () => ({ path: 'entry', namespace: 'test' }))
      build.onResolve({ filter: /^\.\.\/\.\.\/store$/ }, () => ({ path: 'store', namespace: 'test' }))
      build.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => ({
        resolveDir: root, loader: 'jsx',
        contents: path === 'store' ? 'export const useStore=read=>read({settings:{language:"zh"}})' : source
      }))
    }
  }
  const { citationSources, ...legacy } = result.replies.south
  const samples = [
    ['north', 'alpha beta gamma', ['Exact', 'Scattered']],
    ['south', 'alpha beta gamma', ['Secondary']],
    ['multi', 'canary', ['Two passages', 'Two passages']],
    ['legacy', 'alpha beta gamma', ['Secondary']]
  ]
  await checkRenderer('knowledge-evidence.jsx', async ({ report, page, settle, check, shot }) => {
    report.scope = 'Real local stores in fresh Node processes. Simulated connector and session dispatch. Offline React replay.'
    report.projects = result.projects
    report.observed = []
    await page.evaluate(replies => { window.replies = replies }, { ...result.replies, legacy })
    for (const [id, query, titles] of samples) {
      await page.evaluate(key => window.mount(key), id)
      await settle()
      check(await page.$eval('textarea', el => !el.value && !document.querySelector('.knowledge-result')),
        id + ' clears stale drafts and citations')
      await page.type('textarea', query)
      if (id === 'south' || id === 'legacy') await page.click('.knowledge-actions button')
      else {
        await page.keyboard.down('Control')
        await page.keyboard.press('Enter')
        await page.keyboard.up('Control')
      }
      await settle()
      const rows = await page.$$eval('.knowledge-citations li', items => items.map(el => [
        el.querySelector('.knowledge-citation-tag').textContent, el.querySelector('.knowledge-citation-title').textContent
      ]))
      const expected = titles.map((title, i) => ['[' + (i + 1) + ']', title])
      report.observed.push({ id, rows, expected })
      check(JSON.stringify(rows) === JSON.stringify(expected), id + ' displays every citation in prompt order')
      await shot(id)
    }
    const calls = await page.evaluate(() => window.calls)
    check(JSON.stringify(calls) === JSON.stringify(samples.map(([id, query]) => [id, query])),
      'keyboard and mouse submit exactly once in the selected session')
  }, [plugin])
}

if (process.argv[2] === '--knowledge-child') {
  const [, , , phase, base] = process.argv
  assert.ok(['seed', 'reopen'].includes(phase))
  const seeded = phase === 'seed'
  const records = await projects(base, seeded)
  const replies = await sessions(base, seeded)
  process.stdout.write(JSON.stringify({ projects: records, replies }))
} else {
  const base = mkdtempSync(join(tmpdir(), 'knowledge-fixture-'))
  const run = phase => JSON.parse(execFileSync(process.execPath, [
    '--import', 'tsx', fileURLToPath(import.meta.url), '--knowledge-child', phase, base
  ], { cwd: root, windowsHide: true, timeout: 60000, encoding: 'utf8' }))
  const initial = run('seed')
  const reopened = run('reopen')
  assert.deepEqual(reopened, initial, 'search and citations must survive a fresh process')
  console.log('PASS project isolation, connector cache and refresh, session IPC and restart')
  await renderer(reopened)
}

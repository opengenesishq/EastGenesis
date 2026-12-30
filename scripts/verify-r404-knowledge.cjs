// Additional synthetic examples, separate from the frozen evidence-lab questions.
require('./verify-r404-knowledge-offline.cjs')
require('tsx/cjs')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const { dirname, join } = require('node:path')
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
const { buildProjectResourceContext } = require('../src/main/project-workspace/resource-context')
const { previewProjectKnowledge } = require('../src/main/project-workspace/project-knowledge-preview')
const ledgerId = require.resolve('../src/main/task/workflow-ledger-api')
const ledger = require(ledgerId)
let afterEvidence
require.cache[ledgerId].exports = {
  ...ledger,
  async createWorkflowEvidence(...args) {
    const receipt = await ledger.createWorkflowEvidence(...args)
    if (afterEvidence) await afterEvidence()
    return receipt
  }
}
const { searchProjectKnowledge } = require('../src/main/project-workspace/project-knowledge-search')
const { listWorkflowEvidence } = ledger
const { chunkDocument, buildCorpusStats, buildAnswerSkeleton, buildCitation, retrieve, rerankQuery } =
  require('../src/shared/knowledge-corpus')

const results = join(__dirname, '../test-results/r404-knowledge')
fs.mkdirSync(results, { recursive: true })
const work = fs.mkdtempSync(join(results, 'scope-'))
const files = join(work, 'sources')
const root = join(work, 'store')
const source = (name, text) => {
  const path = join(files, name)
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.writeFileSync(path, text, { flag: 'wx' })
  return path
}
const resource = (id, path, options) => ({ id, kind: 'knowledge_base', path, ...options })
const first = source('selected.txt', 'first parcel heliogram')
const second = source('docs/second.md', 'second parcel astrolabe')
const sibling = source('README.md', 'neighbourcobalt')
const notes = source('notes/private.md', 'privatecobalt')
const rules = source('special.rst', 'rulescobalt')
const forbidden = source('knowledge/hidden.txt', 'restrictedcobalt')
const readme = resource('neighbour', sibling)
const search = (projectId, query, limit) => searchProjectKnowledge(root, { projectId, query, limit })

async function inspect(id, resources) {
  const store = await openProjectWorkspaceStore(root)
  await store.createWorkspace({ id, name: id, kind: 'office', resources, rulesRef: rules })
  const context = await buildProjectResourceContext({ workspaceId: id }, root)
  const preview = await previewProjectKnowledge(root, id)
  return { context, paths: preview.sources.map(item => item.path).sort() }
}

test('a single registered file grants no sibling README, docs, notes or rulesRef', async () => {
  const { context, paths } = await inspect('exclusive', [resource('selected', first)])
  assert.deepEqual(paths, [first])
  assert.match(context.prompt, /heliogram/)
  assert.doesNotMatch(context.prompt, /cobalt|astrolabe/)
  for (const query of ['neighbourcobalt', 'privatecobalt', 'rulescobalt', 'astrolabe']) {
    assert.deepEqual((await search('exclusive', query)).results, [])
  }
  assert.deepEqual(await listWorkflowEvidence({ projectId: 'exclusive' }, root), [])
  assert.equal((await search('exclusive', 'heliogram')).results[0].path, first)
})

test('separate file registrations preserve both references and their respective owners', async () => {
  const { context, paths } = await inspect('pair', [resource('one', first), resource('two', second)])
  assert.deepEqual(paths, [first, second].sort())
  assert.match(context.prompt, /heliogram/)
  assert.match(context.prompt, /astrolabe/)
  assert.equal((await search('pair', 'heliogram')).results[0].resourceId, 'one')
  assert.equal((await search('pair', 'astrolabe')).results[0].resourceId, 'two')
})

test('directory grants keep conventional discovery and in-scope project rules', async () => {
  const { context, paths } = await inspect('whole', [resource('dir', files, { kind: 'directory' })])
  assert.deepEqual(paths, [sibling, second, notes, forbidden, rules].sort())
  assert.match(context.prompt, /rulescobalt/)
  assert.equal((await search('whole', 'privatecobalt')).results[0].path, notes)
})

test('a directory cannot re-admit denied, disabled, revoked or S3 files through another root', async () => {
  const blocked = [sibling, notes, rules, forbidden]
  const reads = []
  const read = fs.readFileSync
  fs.readFileSync = function (path, ...args) {
    if (blocked.includes(path)) reads.push(path)
    return read.call(this, path, ...args)
  }
  try {
    const { context, paths } = await inspect('restricted', [
      { ...readme, metadata: { disabled: true } },
      resource('secret', forbidden, { dataClass: 'S3' }),
      resource('notes', dirname(notes), { metadata: { revokedAt: 1 } }),
      resource('rules', rules, { egressPolicy: 'deny' }),
      resource('all', files, { kind: 'directory' })
    ])
    assert.deepEqual(paths, [second])
    assert.doesNotMatch(context.prompt, /cobalt/)
    assert.deepEqual((await search('restricted', 'restrictedcobalt')).results, [])
    assert.deepEqual(reads, [], 'restricted bytes must never be read')
  } finally {
    fs.readFileSync = read
  }
})

test('overlapping folder registrations do not broaden an explicit local-only file', async () => {
  const { context, paths } = await inspect('local', [
    resource('private', second, { egressPolicy: 'local_only' }),
    resource('dir', files, { kind: 'directory' })
  ])
  assert.equal(paths.filter(path => path === second).length, 1)
  assert.deepEqual(context.items.filter(item => item.resourceId === 'private').map(item => item.egressPolicy), ['local_only'])
  assert.equal((await search('local', 'astrolabe')).results[0].resourceId, 'private')
})

test('a project changed while evidence is committed cannot return the old snapshot', async () => {
  const store = await openProjectWorkspaceStore(root)
  const selected = resource('reference', first)
  await inspect('withdrawn', [selected])
  let changed = false
  afterEvidence = async () => {
    await store.updateWorkspace('withdrawn', { resources: [{ ...selected, egressPolicy: 'deny' }] })
    changed = true
  }
  try {
    await assert.rejects(search('withdrawn', 'heliogram'), /changed during search/)
    assert.ok(changed)
  } finally {
    afterEvidence = undefined
  }
  assert.deepEqual((await search('withdrawn', 'heliogram')).results, [])
})

const corpus = contents => {
  const chunks = contents.flatMap((content, i) => chunkDocument({ id: 'sample' + i, content }))
  return { chunks, stats: buildCorpusStats(chunks) }
}
const ask = (contents, query, options) => {
  const { chunks, stats } = corpus(contents)
  return rerankQuery(query, chunks, retrieve(query, chunks, stats, options))
}
const clean = text => text.replace(/\s+/g, ' ').trim()

test('original offsets, headings, repeated paragraphs, hard length caps and Unicode at chunk boundaries', () => {
  const paragraph = '🧭简报'.repeat(23) + '\r\n## Distinct heading\r\n' + '𠀀🌸'.repeat(25)
  const content = ' \r\n' + [paragraph, paragraph, paragraph].join('\r\n\r\n') + '\n  '
  for (const chunkSize of [64, 81, 120, 202]) {
    for (const overlap of [0, 12, chunkSize - 1]) {
      const chunks = chunkDocument({ id: 'source', content }, { chunkSize, overlap })
      const included = new Set()
      for (const [i, chunk] of chunks.entries()) {
        assert.ok(chunk.text.length > 0 && chunk.text.length <= chunkSize && chunk.text.isWellFormed())
        assert.ok(!i || chunk.startOffset > chunks[i - 1].startOffset)
        assert.equal(content.slice(chunk.startOffset, chunk.startOffset + chunk.text.length), chunk.text)
        for (let j = chunk.startOffset; j < chunk.startOffset + chunk.text.length; j++) included.add(j)
      }
      for (let j = 0; j < content.length; j++) assert.ok(/\s/.test(content[j]) || included.has(j))
    }
  }
  assert.equal(chunkDocument({ id: 'source', content }, { chunkSize: 64, maxChunks: 3 }).length, 3)
  assert.ok(ask([content], 'distinct heading')[0].snippet.includes('## Distinct heading'))
})

test('later dense occurrence wins even if all earlier terms occur separately', () => {
  const gap = 'pad '.repeat(16)
  const text = 'café ' + gap + 'raven ' + gap + 'symbol ' + gap + 'CAFE\u0301 RAVEN SYMBOL = 914. ' + gap
  const [hit] = ask([text], 'Café Raven Symbol', { snippetLength: 45 })
  assert.match(hit.snippet, /CAFE\u0301 RAVEN SYMBOL = 914/)
  assert.ok(clean(text).includes(hit.snippet.replace(/^…|…$/g, '')))
  assert.equal(ask([text], 'ravenous symbol').length, 0)
  for (let n = 0; n < 16; n++) {
    const dense = 'İ'.repeat(n) + '🎒'.repeat(30) + '𠀀終点 峰值 662' + '🚩'.repeat(30)
    const [quote] = ask([dense], '𠀀終点 峰值', { snippetLength: 22 + n })
    assert.ok(quote.snippet.isWellFormed() && quote.snippet.includes('𠀀終点 峰值 662'))
  }
})

test('overlap does not duplicate one anchor and distinct passages from one chunk retain their own numbers', () => {
  const overlap = 'x '.repeat(258) + 'sextant ' + 'y '.repeat(112)
  assert.equal(ask([overlap], 'sextant').length, 1)
  const content = 'Cedar arrival lane Orchid. ' + 'x '.repeat(170) + 'Cedar departure lane Rowan.'
  const data = corpus([content])
  assert.equal(data.chunks.length, 1)
  const question = 'Cedar arrival departure lane'
  const answer = buildAnswerSkeleton(question, data)
  assert.deepEqual(answer.citations, ['[1] 「未命名文档」', '[2] 「未命名文档」'])
  assert.equal(answer.hitCount, 2)
  assert.ok(answer.answer.includes('Orchid') && answer.answer.includes('Rowan'))
  for (const line of answer.answer.split('\n')) {
    assert.ok(content.includes(line.slice(4).replace(/^…|…$/g, '')))
  }
  assert.equal(ask([content], question, { limit: 1 }).length, 1)
  assert.equal(ask([content], 'Cedar departure lane').length, 1)
  assert.equal(ask([content], 'Cedar departure lane')[0].snippet.includes('Orchid'), false)
})

test('English conversational wording, a missing attribute and repeated obsolete topic noise', () => {
  const entries = ['Crystal oven capacity 27 litres.'.repeat(18), 'Current crystal oven capacity 61 litres.']
  assert.deepEqual(ask(entries, 'What is the current Crystal oven capacity?').map(h => h.docId), ['sample1'])
  assert.deepEqual(ask(entries, 'Crystal oven manufacturing cost'), [])
  assert.deepEqual(ask(entries, 'Oven colour'), [])
  assert.equal(ask(entries, 'Crystal oven capacity').length, 2)
  assert.equal(ask(['得分 891'], '分布').length, 0)
  assert.equal(buildCitation({ docId: 'private-key', docTitle: '\u202E', source: '   ' }), '「未命名文档」')
})

test('project quotations cite the original version, observe the passage limit and never persist text', async () => {
  const content = 'Cedar arrival lane Orchid. ' + '間隔'.repeat(260) + 'Cedar departure lane Rowan.'
  const file = source('transfer-guide.md', content)
  await inspect('transfer', [resource('guide', file)])
  const question = 'Cedar arrival departure lane'
  const { results } = await search('transfer', question)
  assert.equal(results.length, 2)
  const [one, two] = results
  assert.equal(one.evidenceId, two.evidenceId)
  assert.equal(one.contentDigest, two.contentDigest)
  assert.notEqual(one.snippet, two.snippet)
  for (const { snippet } of results) {
    assert.ok(content.includes(snippet.replace(/^\.\.\.|\.\.\.$/g, '')))
    assert.ok(snippet.includes('Orchid') !== snippet.includes('Rowan'))
  }
  assert.equal((await search('transfer', question, 1)).results.length, 1)
  assert.equal((await search('transfer', 'Cedar lane insurance fee')).results.length, 0)
  assert.equal((await search('transfer', 'sources')).results.length, 0)
  assert.equal((await search('transfer', 'transfer-guide.md')).results.length, 1)
  assert.doesNotMatch(JSON.stringify(await listWorkflowEvidence({ projectId: 'transfer' }, root)), /Orchid|Rowan|Cedar/)
})

function sessionFixture() {
  const handlers = new Map()
  const sent = []
  const state = { session: 'alpha', role: 'task', isDestroyed: () => false }
  const substitute = (dependency, exports) => {
    const id = require.resolve(dependency)
    require.cache[id] = { id, filename: id, loaded: true, exports }
  }
  substitute('electron', {
    app: { getPath: () => join(work, 'sessions') },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    BrowserWindow: { fromWebContents: sender => sender }
  })
  substitute('../src/main/desktop-window-registry', { desktopWindowRole: sender => sender.role })
  substitute('../src/main/task-window', { taskSessionForWindow: sender => sender.session })
  substitute('../src/main/sessionManager', { sessionManager: {
    whenInitialized: async () => state.gate,
    get: () => ({ meta: { status: 'idle' } }),
    send: async (id, turn) => {
      sent.push({ id, text: turn.text })
      state.started?.resolve()
      await state.delivery
      return true
    }
  } })
  require('../src/main/ipc/knowledge-handlers').registerKnowledgeIpc()
  const invoke = (action, ...args) => handlers.get('knowledge:' + action)({ sender: state }, 'alpha', ...args)
  return { invoke, state, sent }
}
const { invoke, state, sent } = sessionFixture()
const memo = content => [{ id: 'opaque-note', title: 'Memo', content }]

test('session clear and search follow pending stores in invocation order', async () => {
  await Promise.all([invoke('store', memo('violetwind')), invoke('clear')])
  assert.equal((await invoke('ask', 'violetwind')).accepted, false)
  const [, answer] = await Promise.all([invoke('store', memo('birchwind')), invoke('ask', 'birchwind')])
  assert.equal(answer.hitCount, 1)
  assert.equal(sent.length, 1)
  assert.match(sent[0].text, /birchwind/)
})

test('a task that changed owners during initialization cannot ask, replace, or clear notes', async () => {
  await invoke('store', memo('frostwind'))
  const before = sent.length
  for (const [name, ...args] of [['ask', 'frostwind'], ['store', memo('otherwind')], ['clear']]) {
    const gate = Promise.withResolvers()
    state.gate = gate.promise
    const pending = invoke(name, ...args)
    state.session = 'beta'
    gate.resolve()
    try {
      await assert.rejects(pending, /无法访问其他任务/)
    } finally {
      state.session = 'alpha'
      state.gate = undefined
    }
  }
  assert.equal(sent.length, before)
  assert.equal((await invoke('ask', 'frostwind')).hitCount, 1)
  assert.equal((await invoke('ask', 'otherwind')).hitCount, 0)
})

test('pending dispatch holds no write lock and cannot deliver citations to a different task', { timeout: 3000 }, async () => {
  await invoke('store', memo('oakwind'))
  const gate = Promise.withResolvers()
  state.started = Promise.withResolvers()
  state.delivery = gate.promise
  const asking = invoke('ask', 'oakwind')
  try {
    await state.started.promise
    await invoke('clear')
    state.session = 'beta'
    gate.resolve()
    await assert.rejects(asking, /无法访问其他任务/)
  } finally {
    gate.resolve()
    state.started = state.delivery = undefined
    state.session = 'alpha'
  }
  assert.equal((await invoke('ask', 'oakwind')).hitCount, 0)
})

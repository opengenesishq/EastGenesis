'use strict'
// node --import tsx scripts/verify-r404-resource-budget.cjs
// Real files, connector cache, policy evaluation, payload assembly and three
// request bodies captured before transport. No remote connector or provider.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { syncBuiltinESMExports } = require('node:module')
const { join, basename } = require('node:path')
const { createHash } = require('node:crypto')
const { policy, ProjectWorkspaceStore, profile, root, cwd, providers, model, normalizeSendPayload,
  verifiedResourceDigest, normalizeStableMessagePayload, requests, intercept, network } = require('./verify-r404-project-preview.cjs')
const { buildProjectResourceContext } = require('../src/main/project-workspace/resource-context')
const { previewProjectKnowledge } = require('../src/main/project-workspace/project-knowledge-preview')
const { recordOutboundResponse } = require('../src/main/agent/outbound-response')
const { connectorAuthorizationDigest, createProjectConnectorReadResult } = require('../src/main/project-workspace/connector-resource')
const { writeProjectConnectorCache } = require('../src/main/project-workspace/project-connector-cache')
const { completeProjectConnectorRefresh } = require('../src/main/project-workspace/project-connector-lifecycle')
const hash = text => createHash('sha256').update(text).digest('hex')
const digest = text => 'sha256:' + hash(text)
const results = []
const prompt = 'Summarize visible sources.'
const header = '# EastGenesis Project Resources'
const scrub = text => text.replace(/^(# EastGenesis Project Resources\nProject: .+\nRetrieved at: )[^\n]*/, '$1CLOCK')
function context(project) { return buildProjectResourceContext({ workspaceId: project.id }, profile) }
function source(project, name, text) {
  const dir = join(root, project)
  fs.mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  fs.writeFileSync(path, text, { flag: 'wx' })
  return path
}
const file = (id, path, extra) => ({ id, kind: 'knowledge_base', label: 'Book ' + id, path, dataClass: 'S1', ...extra })
const url = { id: 'url-metadata', label: 'Link', kind: 'url', uri: 'https://example.invalid/manual?marker=FORBIDDEN_QUERY#FRAGMENT' }
function find(view, resourceId) { return view.items.find(item => item.resourceId === resourceId) }
function sameProjection(preview, ctx) {
  for (const source of preview.sources) {
    const item = ctx.items.find(x => x.resourceId === source.resourceId && x.digest === 'sha256:' + source.digest)
    assert(item)
    assert(['full', 'partial', 'omitted'].includes(source.promptCoverage))
    assert.equal(item.promptCoverage, source.promptCoverage)
    assert.equal(item.promptContentBytes, source.promptContentBytes)
    assert.equal(source.bytes, item.bytes)
    assert(!Object.hasOwn(source, 'content') && !Object.hasOwn(item, 'path') && !Object.hasOwn(item, 'content'))
  }
}
function metaFor(provider, project) {
  return { id: 'budget-' + provider.id, cwd, workspaceId: project.id, projectId: project.id,
    createdAt: 1, title: 'Budget test', model, providerId: provider.id, engine: provider.engine,
    routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default', status: 'idle',
    contextTokens: 0, costUsd: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 } }
}
async function submit(meta, view) {
  const raw = normalizeSendPayload(meta.id, { text: prompt, outboundPreviewDigest: view.outboundPreviewDigest })
  const binding = await policy.verifyOutboundDraft(meta, profile, raw)
  policy.assertOutboundDraftCurrent(meta, raw, binding)
  const payload = normalizeStableMessagePayload(raw)
  payload[verifiedResourceDigest] = binding
  return payload
}
async function check(name, fn) {
  try { await fn(); results.push({ name, ok: true }) }
  catch (error) {
    results.push({ name, ok: false })
    console.error('FAIL', name, error.message.slice(0, 150), error.stack?.split('\n').find(l => l.includes(__filename)))
  }
}
function strings(value) {
  if (typeof value === 'string') return [value]
  return value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []
}
function coverage(item, kind, bytes) {
  assert.equal(item.promptCoverage, kind)
  assert.equal(item.promptContentBytes, bytes)
}
async function small(store) {
  const first = 'A short source. 🐾\nRetrieved at: fixed in the source\n证据甲'
  const path = source('basic', 'README.md', first)
  const project = await store.createWorkspace({ id: 'basic', name: 'One', kind: 'office', resources: [file('a', path), url] })
  const ctx = await context(project)
  const preview = await previewProjectKnowledge(profile, project.id)
  await check('short prompt retains complete original layout', () => {
    const expected = [header, 'Project: One (basic)', 'Retrieved at: CLOCK',
      'Only the sources registered to this Project are listed here. Do not infer access to another Project or to an unlisted source.',
      '', '## README.md', 'source: ' + path, 'resourceId: a', 'resourceKind: knowledge_base',
      'version: ' + digest(first), 'modifiedAt: ' + new Date(fs.statSync(path).mtimeMs).toISOString(),
      'bytes: ' + Buffer.byteLength(first), '', first, '', '## Link', 'resourceId: url-metadata',
      'resourceKind: url', 'source: https://example.invalid/manual',
      'availability: registered metadata only; use the authorized connector runtime to retrieve content and preserve source/version/retrievedAt evidence.'
    ].join('\n')
    assert.equal(scrub(ctx.prompt), expected)
    assert.equal(ctx.promptDigest, digest(ctx.prompt))
    assert(!ctx.prompt.includes('FORBIDDEN_QUERY'))
  })
  await check('full content counts UTF-8 body only', () => coverage(find(ctx, 'a'), 'full', Buffer.byteLength(first)))
  await check('metadata is not body text', () => coverage(find(ctx, 'url-metadata'), 'metadata', 0))
  await check('local preview and message use the same file projection', () => sameProjection(preview, ctx))
  await check('content-only identity does not bind our clock', async () => {
    await new Promise(resolve => setTimeout(resolve, 10))
    const again = await context(project)
    assert.notEqual(again.promptDigest, ctx.promptDigest)
    assert.equal(again.sourceContentDigest, ctx.sourceContentDigest)
    assert.equal(again.sourceContentDigest, digest(ctx.prompt.replace(/\nRetrieved at: [^\n]*/, '')))
    assert(ctx.prompt.includes('Retrieved at: fixed in the source'))
  })
  await check('preview makes one source read during concurrent replacement', async () => {
    let reads = 0
    const original = fs.readFileSync
    try {
      fs.readFileSync = function (target, ...args) {
        const data = original(target, ...args)
        if (target === path && ++reads === 1) fs.writeFileSync(path, 'second version')
        return data
      }
      syncBuiltinESMExports()
      const read = await previewProjectKnowledge(profile, project.id)
      assert.equal(reads, 1)
      assert.equal(read.sources[0].digest, hash(first))
      assert.equal(read.sources[0].promptContentBytes, Buffer.byteLength(first))
    } finally { fs.readFileSync = original; syncBuiltinESMExports() }
  })
  const denied = await store.createWorkspace({ id: 'denied', name: 'Hidden', kind: 'office',
    resources: [file('secret', path, { dataClass: 'S3' })] })
  await check('only excluded material yields no project prompt', async () => {
    const c = await context(denied)
    assert.equal(c.prompt, '')
    assert.equal(c.items[0].decision, 'excluded')
    assert.equal(c.items[0].promptCoverage, undefined)
    assert.equal((await previewProjectKnowledge(profile, denied.id)).sources.length, 0)
  })
}
async function large(store) {
  const data = ['FIRST'.padEnd(11999, '甲') + '🧭end', 'SECOND'.padEnd(12000, 'B'),
    'THIRD'.padEnd(12000, '三'), 'FOURTH'.padEnd(14000, 'x'), 'MUST_STAY_LOCAL', 'MUST_STAY_DENIED']
  const files = data.map((text, index) => source('large', index + ' file.txt', text))
  const project = await store.createWorkspace({ id: 'wide', name: 'Project emoji 🧭', kind: 'software', resources: [
    ...files.map((path, i) => file('r' + i, path, i === 4 ? { egressPolicy: 'local_only', dataClass: 'S2' }
      : i === 5 ? { egressPolicy: 'deny' } : {})), url
  ] })
  const probe = await context(project)
  const start = probe.prompt.indexOf('FOURTH')
  assert(start > 36000 && start < 38500)
  const offset = 47999 - start
  data[3] = 'FOURTH'.padEnd(offset, 'x') + '🧭' + 'y'.repeat(14000 - offset - 4)
  fs.writeFileSync(files[3], data[3])
  const ctx = await context(project), preview = await previewProjectKnowledge(profile, project.id)
  await check('global clipping preserves both halves of a Unicode scalar', () => {
    assert.equal(ctx.prompt.length, 47999)
    assert(ctx.prompt.isWellFormed())
    assert.equal(ctx.prompt.slice(start), data[3].slice(0, offset))
    assert.equal(ctx.promptDigest, digest(ctx.prompt))
  })
  await check('per-source limit preserves Unicode', () => {
    assert(ctx.prompt.includes(data[0].slice(0, 11999)))
    assert(!ctx.prompt.includes('🧭end'))
    coverage(find(ctx, 'r0'), 'partial', Buffer.byteLength(data[0].slice(0, 11999)))
  })
  for (const i of [1, 2]) await check('exact 12000 file ' + i, () => coverage(find(ctx, 'r' + i), 'full', Buffer.byteLength(data[i])))
  await check('global prefix length in bytes', () => coverage(find(ctx, 'r3'), 'partial', offset))
  await check('late local file contributes no body or header', () => {
    coverage(find(ctx, 'r4'), 'omitted', 0)
    assert(!ctx.prompt.includes(basename(files[4])) && !ctx.prompt.includes(data[4]))
  })
  await check('omitted link not counted as metadata sent', () => {
    coverage(find(ctx, 'url-metadata'), 'omitted', 0)
    assert(!ctx.prompt.includes('url-metadata'))
  })
  await check('denied and omitted retain different semantics', () => {
    assert.equal(find(ctx, 'r5').decision, 'excluded')
    assert.equal(find(ctx, 'r4').decision, 'included')
    assert(!ctx.prompt.includes(data[5]))
    assert.equal(preview.sources.length, 5)
  })
  await check('projection includes each only once', () => {
    sameProjection(preview, ctx)
    assert.deepEqual(preview.sources.map(s => s.promptCoverage), ['partial', 'full', 'full', 'partial', 'omitted'])
    assert(!JSON.stringify(ctx.items).includes(files[0]))
  })
  for (const provider of providers) {
    const meta = metaFor(provider, project)
    const view = await policy.previewOutboundContext(meta, profile, { text: prompt })
    await check(provider.id + ' preserves policy for omitted material', () => {
      assert.equal(view.failoverAllowed, false)
      assert.equal(view.blocked, false)
      assert(view.dataClasses.includes('S2'))
      coverage(find(view, 'r4'), 'omitted', 0)
      assert(!JSON.stringify(view).includes(files[0]))
    })
    await check(provider.id + ' intercepted native request matches credited prompt exactly', async () => {
      const prior = requests.length
      await intercept(meta, provider, await submit(meta, view))
      assert.equal(requests.length, prior + 1)
      const blocks = strings(requests.at(-1)).filter(text => text.includes(header))
      assert.equal(blocks.length, 1)
      const text = blocks[0]
      assert(text.isWellFormed())
      assert(scrub(text.slice(text.indexOf(header))).includes(scrub(ctx.prompt)))
      for (const hidden of [data[4], data[5], 'FORBIDDEN_QUERY', 'url-metadata', 'promptContentBytes', 'promptCoverage']) {
        assert(!JSON.stringify(requests.at(-1)).includes(hidden), hidden)
      }
    })
    await check(provider.id + ' omitted source change still invalidates checked draft', async () => {
      const prior = requests.length
      const payload = await submit(meta, view)
      fs.writeFileSync(files[4], 'MUST_STAY_OTHER')
      try {
        await assert.rejects(intercept(meta, provider, payload), e => e.code === 'OUTBOUND_CONTEXT_STALE')
        assert.equal(requests.length, prior)
      } finally { fs.writeFileSync(files[4], data[4]) }
    })
  }
  await check('remote recipient is blocked even for omitted local material', async () => {
    const provider = providers[0], old = provider.baseUrl
    provider.baseUrl = 'https://example.invalid/v1'
    try {
      const view = await policy.previewOutboundContext(metaFor(provider, project), profile, { text: prompt })
      assert.equal(view.blocked, true)
      assert.equal(view.failoverAllowed, false)
      assert(view.blockReasons.some(reason => reason.includes('Book r4')))
    } finally { provider.baseUrl = old }
  })
  await check('response evidence excludes unsent categories', () => {
    const out = []
    recordOutboundResponse(event => out.push(event), { items: ctx.items, requestSources: { phase: 'request', history: 'none' },
      receiver: { providerId: 'example', providerName: 'Fixture' } }, 'example', model, 'http://localhost/v1', '{}', 200)
    assert.equal(out.length, 1)
    assert(out[0].outboundResponse.sources.includes('project_resource'))
    assert(!out[0].outboundResponse.sources.includes('project_resource_metadata'))
  })
  fs.writeFileSync(files[3], 'FOURTH'.padEnd(11997, 'x'))
  const partial = await context(project)
  await check('total cap alone marks the partially included file', () => {
    const body = partial.prompt.slice(partial.prompt.indexOf('FOURTH'))
    assert(partial.prompt.includes('bytes: 11997 (content truncated)\n\nFOURTH'))
    coverage(find(partial, 'r3'), 'partial', Buffer.byteLength(body))
    assert.equal(find(partial, 'r3').bytes, 11997)
    assert.equal(partial.prompt.length, 48000)
  })
  fs.writeFileSync(files[3], 'FOURTH'.padEnd(10400, 'x'))
  const base = await context(project)
  const fullHeader = base.prompt.indexOf('FOURTH')
  const limit = 47994 - fullHeader
  assert(limit >= 10000 && limit < 12000)
  const ending = 'FOURTH'.padEnd(limit - 6, 'x') + 'FINISH'
  fs.writeFileSync(files[3], ending)
  const tail = await context(project)
  await check('six remaining characters never split a following header', () => {
    assert.equal(tail.prompt.length, 47994)
    assert(tail.prompt.endsWith('FINISH'))
    coverage(find(tail, 'r3'), 'full', ending.length)
    coverage(find(tail, 'r4'), 'omitted', 0)
  })
}
async function connector(store) {
  const projectId = 'cached', resourceId = 'remote'
  const contract = {
    schemaVersion: 1, connectorId: 'generic', version: 'v1', usage: ['knowledge_source'], capabilities: ['resource:read'],
    dataDirection: 'read', authorization: { subject: 'personal', principalId: 'local', scopes: ['read'], status: 'active' },
    revocation: { behavior: 'deny_new_operations', purgeCachedData: true }, writePolicy: { effect: 'required', reconciliation: 'manual_only' }
  }
  const uri = 'https://example.invalid/files'
  const project = await store.createWorkspace({ id: projectId, name: projectId, kind: 'office',
    resources: [{ kind: 'connector', id: resourceId, label: 'Reference', uri, connector: contract }] })
  const data = 'ORIGIN'.padEnd(11999, '文') + '🧭END'
  const authorizationDigest = connectorAuthorizationDigest(project.resources[0])
  const read = createProjectConnectorReadResult(project, resourceId, { source: uri, version: 'v3', data })
  const cache = await writeProjectConnectorCache(profile, projectId, resourceId, read, { authorizationDigest })
  await completeProjectConnectorRefresh(profile, projectId, resourceId, { status: 'succeeded', citation: read.citation,
    cache: { ...cache, contentDigest: read.citation.contentDigest } })
  const ctx = await context(project)
  await check('connector bound cannot split surrogate pair', () => {
    assert(ctx.prompt.includes('contentDigest: ' + digest(data)))
    assert(ctx.prompt.endsWith(data.slice(0, 11999)))
    assert(ctx.prompt.isWellFormed())
  })
  await check('connector projection preserves original digest and actual byte count', () => {
    const item = find(ctx, resourceId)
    assert.equal(item.digest, digest(data))
    assert.equal(item.bytes, Buffer.byteLength(data))
    coverage(item, 'partial', Buffer.byteLength(data.slice(0, 11999)))
  })
  const p = await previewProjectKnowledge(profile, projectId)
  await check('knowledge preview reports connector prompt coverage without content', () => {
    coverage(p.connectors[0], 'partial', Buffer.byteLength(data.slice(0, 11999)))
    assert(!JSON.stringify(p).includes('ORIGIN'))
  })
}
async function main() {
  const store = await new ProjectWorkspaceStore(profile).open()
  await small(store)
  await large(store)
  await connector(store)
  const failures = results.filter(r => !r.ok).map(r => r.name)
  console.log(JSON.stringify({ passed: results.length - failures.length, total: results.length,
    requests: requests.length, network: network(), failures }))
  if (failures.length || network()) process.exitCode = 1
}
const timer = setTimeout(() => { throw Error('Resource fixture did not finish') }, 150000)
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => clearTimeout(timer))

'use strict'

// Four independent Node processes share one disposable profile on disk.
// Only Electron's app path is replaced. No app, network, provider or real profile.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { basename, dirname, join, resolve } = require('node:path')
const { Module } = require('node:module')
const stages = ['seed', 'resume', 'reopen', 'revocation']
const tmp = resolve(__dirname, '..', 'tmp')
assert.equal(process.versions.electron, undefined)

function main() {
  mkdirSync(tmp, { recursive: true })
  assert(lstatSync(tmp).isDirectory())
  const root = mkdtempSync(join(tmp, 'eg-memory-r404-'))
  try {
    const results = stages.map(stage => {
      const env = { ...process.env, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
        TMP: root, TEMP: root, TMPDIR: root, ELECTRON_OVERRIDE_DIST_PATH: root, CAOGEN_USER_DATA_DIR: root,
        CAOGEN_MEMORY_DIR: join(root, 'memory'), CAOGEN_LEARNING_DIR: join(root, 'learning') }
      delete env.CAOGEN_TEMPORARY_PROFILE_ID
      const child = spawnSync(process.execPath, [__filename, stage, root], {
        env, encoding: 'utf8', timeout: 45_000, windowsHide: true
      })
      if (child.error) throw child.error
      assert.equal(child.status, 0, child.stderr)
      const output = JSON.parse(child.stdout)
      assert.equal(output.stage, stage)
      assert(output.checks.length > 0)
      return output
    })
    const checks = results.flatMap(result => result.checks)
    const failed = checks.filter(check => !check.ok).map(check => check.name)
    console.log(JSON.stringify({ suite: 'r404-memory', synthetic: true, processes: stages.length,
      groups: checks.length, failed, results }, null, 2))
    if (failed.length) process.exitCode = 1
  } finally {
    if (dirname(root) === tmp && basename(root).startsWith('eg-memory-r404-')) rmSync(root, { recursive: true, force: true })
  }
}

async function run(stage, root) {
  assert(stages.includes(stage) && dirname(resolve(root)) === tmp && basename(root).startsWith('eg-memory-r404-'))
  assert.equal(root, process.env.CAOGEN_USER_DATA_DIR)
  assert(lstatSync(root).isDirectory())
  globalThis.fetch = async () => { throw new Error('Network disabled in memory checks') }
  const load = Module._load
  Module._load = function (name, ...args) {
    if (name === 'electron') return { app: { getPath: () => root, isPackaged: false } }
    return load.call(this, name, ...args)
  }
  require('tsx/cjs')
  const { addMemory, deleteMemory, searchMemories, updateMemory, vectorize } = require('../src/main/memory/memory-manager.ts')
  const { acceptMemoryDraft, deleteMemoryEntry, projectHash, proposeMemoryDraft, readProjectMemory,
    readLegacyProjectMemoryEntries } = require('../src/main/memoryStore.ts')
  const { writeExtractedMemory } = require('../src/main/memory/memory-writer.ts')
  const { shouldProposeMemory } = require('../src/main/memoryInject.ts')
  const { buildEffectiveMemoryPrompt } = require('../src/main/memory/memory-retriever.ts')
  const { taskMemoryScope } = require('../src/main/memory/task-memory-scope.ts')
  const { sweepMemoryRetention } = require('../src/main/memory/memory-retention.ts')
  const { createTrustedUserLearningDecision } = require('../src/main/learning/learning-security.ts')
  const { createLearningDraft, listLearningProject, rejectLearningDraft } = require('../src/main/learning/learning-lifecycle.ts')
  const { projectLearningNamespace } = require('../src/main/project-aggregate/project-memory-adapter.ts')
  const { withDataLifecycleMutation } = require('../src/main/data-lifecycle/data-lifecycle-mutation-lock.ts')
  const { augmentNativePayloadWithLayeredMemory } = require('../src/main/native-layered-prompt.ts')
  const { getSettings } = require('../src/main/settings.ts')
  getSettings().autoSkillLearningEnabled = false
  const memory = join(root, 'memory'), learning = join(root, 'learning')
  const cwd = join(root, 'shared-directory')
  const a = { projectId: 'project-a', projectRoot: cwd }, b = { ...a, projectId: 'project-b' }
  const meta = { id: 'resumed', taskMemorySessionId: 'original', workspaceId: a.projectId, cwd, status: 'idle' }
  const scope = await taskMemoryScope(meta, root)
  const authority = createTrustedUserLearningDecision('isolated-r404-fixture')
  const proposal = { kind: 'note', title: 'inventory convention', source: 'fixture-source', reason: 'fixture' }
  const propose = (target, body, supersedes) => proposeMemoryDraft(target, memory, { ...proposal, body, supersedes })
  async function approve(target, body, supersedes) {
    const draft = await propose(target, body, supersedes)
    return acceptMemoryDraft(target, memory, draft.id, authority)
  }
  const prompt = target => buildEffectiveMemoryPrompt({ rootDir: memory, ...target, query: 'inventory' })
  const native = task => augmentNativePayloadWithLayeredMemory({ text: 'inventory', images: [], documents: [] }, task, root)
  const checks = []
  function check(name, ok, observations) { checks.push({ name, ok: Boolean(ok), observations }) }
  const receipt = join(root, 'fixture-ids.json')
  const ids = stage === 'seed' ? {} : JSON.parse(readFileSync(receipt, 'utf8'))
  const save = () => writeFileSync(receipt, JSON.stringify(ids))
  const auto = { projectId: 'project-c', projectRoot: cwd }
  const extract = text => writeExtractedMemory({ ...auto, rootDir: memory, text, source: 'session:auto-extract' })
  const bucket = (project, kind) => join(memory, 'projects', projectHash(project), kind)
  const legacy = (id, body) => ({ ...proposal, id, body, createdAt: '2022-01-01T00:00:00Z', updatedAt: '2022-01-01T00:00:00Z' })

  if (stage === 'seed') {
    const item = { title: 'inventory', source: 'fixture', layer: 'working' }
    const [own] = await Promise.all([
      addMemory(memory, { ...item, ...a, sessionId: 'original', body: 'privatefirst' }),
      addMemory(memory, { ...item, ...a, sessionId: 'sibling', body: 'otherprivate' }),
      addMemory(memory, { ...item, ...b, sessionId: 'original', body: 'foreignprivate' }),
      addMemory(memory, { ...item, ...a, layer: 'project', body: 'sharedscope' }),
      addMemory(memory, { ...item, layer: 'user', body: 'userglobal' })
    ])
    ids.own = own.id
    ids.updated = own.updatedAt
    const tags = Array.from({ length: 20 }, (_, index) => 'category' + index)
    const indexed = await addMemory(memory, { ...item, ...a, layer: 'project', body: 'searchable', tags: [...tags, 'outofscope'] })
    check('only retained tag values are in the persisted vector', indexed.tags.length === 20 &&
      !Object.hasOwn(indexed.vector, 'outofscope'))
    // Simulate an old persisted row where the twenty-first tag was discarded
    // from visible fields but accidentally retained in the search index.
    const index = join(memory, 'memory-index.json')
    const data = JSON.parse(readFileSync(index, 'utf8'))
    const old = data.entries.find(row => row.id === indexed.id)
    data.entries.push({ ...old, id: 'oldstore', vector: vectorize([old.title, old.body, ...old.tags, 'ghosttag'].join(' ')) })
    writeFileSync(index, JSON.stringify(data))
    const unapproved = await propose(a, 'unreviewed')
    await assert.rejects(acceptMemoryDraft(a, memory, unapproved.id, {}), /trusted user/)
    await assert.rejects(acceptMemoryDraft(b, memory, unapproved.id, authority), /不存在/)
    check('untrusted and cross-project approvals denied', (await readProjectMemory(a, memory)).entries.length === 0)
    ids.v1 = (await approve(a, 'approvedfirst')).id
    await approve(b, 'foreignapproved')
    const v1 = await approve(cwd, 'pathvone')
    const v2 = await approve(cwd, 'pathvtwo', v1.id)
    const removed = await approve(cwd, 'removed')
    await deleteMemoryEntry(cwd, memory, removed.id, authority)
    const pending = await propose(cwd, 'notyetreviewed')
    const rejected = await propose(cwd, 'reject')
    await rejectLearningDraft(cwd, learning, rejected.id, authority)
    const expired = await createLearningDraft(cwd, learning, { kind: 'memory', source: 'fixture',
      expiresAt: '2001-01-01T00:00:00.000Z', payload: { type: 'memory', memoryKind: 'note',
        title: 'expiry', body: 'expired', reason: 'fixture' } })
    for (const kind of ['drafts', 'confirmed']) mkdirSync(bucket(cwd, kind), { recursive: true })
    ids.shadows = { superseded: v1.id, deleted: removed.id, pending: pending.id, rejected: rejected.id, expired: expired.id, active: v2.id }
    for (const [state, id] of Object.entries(ids.shadows)) {
      const item = legacy(id, 'stale-' + state)
      writeFileSync(join(bucket(cwd, 'confirmed'), id + '.json'), JSON.stringify(item))
      writeFileSync(join(bucket(cwd, 'drafts'), id + '.json'), JSON.stringify({ ...item, status: 'draft' }))
    }
    writeFileSync(join(bucket(cwd, 'confirmed'), 'untouched.json'), JSON.stringify(legacy('untouched', 'pathonly')))
    const denied = [
      '请不要记住这次会议的偏好，这些数据只供临时核算。',
      '下次汇报的格式只是举例，别把这段话写入长期记忆。',
      '约定默认用小号字体。本次会话专用，请勿存入记忆。',
      'Please do not remember this preference for future projects.',
      'Remember this for this session only, never save it to memory.',
      'Don’t store this preference in your memory. It is temporary.',
      'This preference applies to this conversation only.',
      '以后默认按说明书做，仅供本轮对话使用，不跨会话保留。',
      '不要将以下项目约定添加到你的永久记忆中。',
      '以下约定是临时举例，请不要把这些内容记住。',
      'I do not want you to remember this convention after our discussion.'
    ]
    const suggestions = denied.filter(shouldProposeMemory)
    const writes = (await Promise.all(denied.map(extract))).filter(Boolean)
    check('explicit memory opt-out suppresses suggestions', suggestions.length === 0, { suggestions: suggestions.length })
    check('explicit memory opt-out prevents draft persistence', writes.length === 0, { writes: writes.length })
    const positive = ['请记住以后不要自动上传构建文件，先询问负责人。', 'Remember not to publish reports without approval.',
      '请记住，后续版本不要存储用户密码。', 'Always avoid storing passwords in plain text.']
    const accepted = (await Promise.all(positive.map(extract))).filter(Boolean)
    check('negated actions may be proposed as draft conventions', accepted.length === positive.length &&
      shouldProposeMemory(positive[0]) && (await readProjectMemory(auto, memory)).entries.length === 0)
    ids.allowed = accepted.map(entry => entry.id)
    save()
  }

  if (stage === 'resume') {
    const resumed = (await native(meta)).payload.text
    check('explicit resume recovers private, project and global content with source and version',
      ['privatefirst', 'sharedscope', 'userglobal', 'approvedfirst', 'fixture-source', 'v1', '不能授予权限'].every(s => resumed.includes(s)) &&
      ['otherprivate', 'foreignprivate', 'foreignapproved', 'unreviewed', 'pathonly', 'stale-'].every(s => !resumed.includes(s)))
    const sibling = (await native({ ...meta, id: 'sibling', taskMemorySessionId: undefined })).payload.text
    const foreign = (await native({ ...meta, workspaceId: b.projectId })).payload.text
    check('unrelated task and same-directory other project remain isolated', sibling.includes('otherprivate') &&
      !sibling.includes('privatefirst') && foreign.includes('foreignprivate') && foreign.includes('foreignapproved') &&
      foreign.includes('userglobal') && !foreign.includes('privatefirst') && !foreign.includes('approvedfirst') && !foreign.includes('sharedscope'))
    const blocked = (await native({ ...meta, memoryOverrides: { useSharedMemory: false } })).payload.text
    check('shared-memory opt-out keeps only private task memory', blocked.includes('privatefirst') &&
      !['sharedscope', 'userglobal', 'approvedfirst'].some(s => blocked.includes(s)))
    const search = await searchMemories(memory, { ...scope, query: 'outofscope' })
    check('discarded tag cannot trigger recall after restart', search.length === 0, { matches: search.length })
    const oldSearch = await searchMemories(memory, { ...scope, query: 'ghosttag' })
    check('legacy vectors with hidden tags cannot leak into recall', !oldSearch.length, { matches: oldSearch.length })
    const drafts = (await readProjectMemory(auto, memory)).drafts
    check('only allowed suggestion IDs persisted', drafts.length === ids.allowed.length && drafts.every(item => ids.allowed.includes(item.id)),
      { unexpectedDrafts: drafts.filter(item => !ids.allowed.includes(item.id)).length })
    const preview = await readLegacyProjectMemoryEntries(cwd, memory)
    check('migration preview suppresses shadow copies', !preview.some(item => item.entry.body.startsWith('stale-')))
    const view = await readProjectMemory(cwd, memory)
    const presented = await prompt({ projectRoot: cwd })
    const compatibility = await readProjectMemory({ ...a, includeLegacyPathMemory: true }, memory)
    check('path-only approved legacy entries remain available alongside new records', presented.includes('pathvtwo') &&
      presented.includes('pathonly') && compatibility.markdown.includes('pathonly') && compatibility.markdown.includes('approvedfirst'))
    const leaked = Object.keys(ids.shadows).filter(state => presented.includes('stale-' + state))
    check('runtime never restores shadow copies over authoritative states', !leaked.length, { leaked })
    check('compatibility view and preserved originals observe the same authoritative states',
      !compatibility.markdown.includes('stale-') && Object.values(ids.shadows).every(id =>
        !JSON.parse(readFileSync(join(bucket(cwd, 'confirmed'), id + '.json'), 'utf8')).schemaVersion))
    const extra = view.drafts.filter(entry => entry.body.startsWith('stale-')).length
    check('draft inventory cannot restore rejected, deleted or active shadows', !extra, { extra })
    const malformed = join(root, 'mismatched')
    mkdirSync(bucket(malformed, 'drafts'), { recursive: true })
    const raw = JSON.stringify({ ...legacy('otherid', 'unexpected draft content'), status: 'draft' })
    const file = join(bucket(malformed, 'drafts'), 'selected.json')
    writeFileSync(file, raw)
    const readBlocked = await readProjectMemory(malformed, memory).then(() => false, () => true)
    const approvalBlocked = await acceptMemoryDraft(malformed, memory, 'selected', authority).then(() => false, () => true)
    check('mismatched draft identities cannot be rewritten or approved', readBlocked && approvalBlocked &&
      lstatSync(file, { throwIfNoEntry: false })?.isFile() && readFileSync(file, 'utf8') === raw,
      { readBlocked, approvalBlocked })

    // Force a read or automatic write to straddle an ownership change.
    async function queued(change, operation) {
      let enter, unlock
      const entered = new Promise(resolve => { enter = resolve })
      const wait = new Promise(resolve => { unlock = resolve })
      const lock = withDataLifecycleMutation(root, async () => { enter(); await wait })
      await entered
      const live = { ...meta }
      let action
      try {
        action = operation(live)
        await new Promise(resolve => setImmediate(resolve))
        Object.assign(live, change)
      } finally { unlock() }
      await lock
      return action
    }
    for (const [field, value] of Object.entries({
      taskMemorySessionId: 'sibling', workItemId: 'other-item', goalId: 'other-goal', id: 'another-session',
      status: 'closed', workspaceId: b.projectId, sourceCwd: join(root, 'replacement')
    })) {
      const blocked = await queued({ [field]: value }, live => native(live).then(
        result => !result.payload.text.includes('privatefirst'), error => /归属|任务|会话/.test(error.message)))
      check('live change blocks stale private context: ' + field, blocked)
    }
    const liveAllowed = await writeExtractedMemory({ ...a, sessionMeta: meta, rootDir: memory, source: 'fixture',
      text: '请记住，每次核算前都要核对仓库地址。' })
    check('a live owner can still propose a draft', liveAllowed?.status === 'draft')
    for (const [field, value] of Object.entries({
      workspaceId: b.projectId, taskMemorySessionId: 'sibling', memoryOverrides: { contributeSharedMemory: false }
    })) {
      const body = '请记住每次核算后核对仓库位置，批次编号 ' + field
      const blocked = await queued({ [field]: value }, live => writeExtractedMemory({
        ...a, sessionMeta: live, rootDir: memory, text: body, source: 'fixture'
      }).then(result => result === null, error => /归属|任务|会话|贡献/.test(error.message)))
      const ownerRecords = await readProjectMemory(a, memory)
      check('queued draft cannot outlive its authority: ' + field, blocked && !ownerRecords.drafts.some(row => row.body === body))
    }
    const revised = await updateMemory(memory, ids.own, { body: 'privatesecond', expectedUpdatedAt: ids.updated }, scope)
    await assert.rejects(updateMemory(memory, ids.own, { body: 'stale', expectedUpdatedAt: ids.updated }, scope), /已被修改/)
    await assert.rejects(deleteMemory(memory, ids.own, { ...scope, projectId: b.projectId }), /不属于/)
    check('revision and scoped mutation guards survive restart', revised.updatedAt !== ids.updated)
    const revision = await propose(a, 'approvedsecond', ids.v1)
    const stale = await propose(a, 'obsolete', ids.v1)
    await acceptMemoryDraft(a, memory, revision.id, authority)
    await assert.rejects(acceptMemoryDraft(a, memory, stale.id, authority), /changed or was removed/)
    ids.v2 = revision.id
    save()
  }
  if (stage === 'reopen') {
    const current = await prompt(scope)
    check('latest confirmed and private revisions survive second restart', ['approvedsecond', 'privatesecond', 'v2'].every(s => current.includes(s)) &&
      !['approvedfirst', 'privatefirst', 'obsolete'].some(s => current.includes(s)))
    const pending = await propose(a, 'cannotrestore', ids.v2)
    await assert.rejects(deleteMemoryEntry(a, memory, ids.v2, {}), /trusted user/)
    await deleteMemoryEntry(a, memory, ids.v2, authority)
    await assert.rejects(acceptMemoryDraft(a, memory, pending.id, authority), /changed or was removed/)
    check('trusted revocation blocks stale approvals and removes private memory', await deleteMemory(memory, ids.own, scope))
  }
  if (stage === 'revocation') {
    const future = await sweepMemoryRetention(memory, Date.now() + 3650 * 86_400_000)
    check('default retention preserves the profile at a ten-year sweep boundary',
      future.layeredCount === 0 && future.projectCount === 0)
    const current = (await native(meta)).payload.text
    check('third restart cannot revive revoked project or task content',
      !['approvedfirst', 'approvedsecond', 'privatesecond', 'cannotrestore', 'obsolete'].some(s => current.includes(s)) &&
      current.includes('sharedscope') && current.includes('userglobal'))
    const audit = await listLearningProject(projectLearningNamespace(a.projectId), learning)
    check('history and audit survive removal from recall', audit.history.some(row => row.id === ids.v1 && row.status === 'superseded') &&
      audit.history.some(row => row.id === ids.v2 && row.status === 'deleted') &&
      audit.audit.some(event => event.recordId === ids.v2 && event.action === 'deleted'))
    check('foreign project remains intact', (await prompt(b)).includes('foreignapproved'))
    process.env.CAOGEN_TEMPORARY_PROFILE_ID = 'temporary-fixture'
    check('temporary profiles cannot retrieve or auto-contribute', !(await native(meta)).hasMemoryContext &&
      !(await extract('请记住每次会议都必须由主持人确认新日期。')))
  }
  console.log(JSON.stringify({ stage, checks }))
}

if (process.argv.length === 2) main()
else run(process.argv[2], process.argv[3]).catch(error => { console.error(error); process.exitCode = 1 })

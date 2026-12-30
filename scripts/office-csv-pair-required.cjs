'use strict'
// Real Office writers, project, effect queue, acceptance ledger and recovery.
// The task arguments and revision approval are scripted for this synthetic project.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { executeCodingTool, OPENAI_CODING_TOOLS } = require('../src/main/openaiTools.ts')
const { normalizeSettingsDocument } = require('../src/main/settings.ts')
const { scopedFileTools } = require('../src/main/agent/scoped-file-tools.ts')
const { RunFileReads } = require('../src/main/agent/read-context.ts')
const { buildOfficeArtifactEffectTarget, reconcileOfficeArtifactEffectTarget } = require('../src/main/agent/tools/office-artifact.ts')
const { verifyCsvReportBlock } = require('../src/main/agent/tools/csv-report.ts')
const { inspectScopedOffice, prepareOfficeRevision } = require('../src/main/office-revision/plans.ts')
const { authorizeOfficeRevisionSend } = require('../src/main/office-revision/intent.ts')
const { finalizeOfficeRevisionToolResult } = require('../src/main/office-revision/producer.ts')
const { slideTextRevision } = require('../src/renderer/src/components/workbench/office-revision/office-revision-model.ts')
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store.ts')
const { createProjectWorkspaceCommandService } = require('../src/main/project-workspace/command-service.ts')
const { buildTaskSnapshot, saveTaskSnapshot, listTaskSnapshots } = require('../src/main/task/task-snapshot.ts')
const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry.ts')
const { prepareEffectExecution, markEffectExecutionStarted, completeEffectExecution } = require('../src/main/task/effect-runtime.ts')
const { effectRecordIntegrityMatches } = require('../src/main/task/effect-record-integrity.ts')
const { isEffectTarget } = require('../src/main/task/effect-target-validation.ts')
const { getPersistedArtifactLifecycle } = require('../src/main/task/artifact-lifecycle-api.ts')
const { saveWorkflowAcceptance, listPersistedWorkflowLedger, listWorkflowEvidence } = require('../src/main/task/workflow-ledger-api.ts')

const restart = process.argv[2] === '--restart'
const root = fs.realpathSync(restart ? process.argv[3] : fs.mkdtempSync(path.join(tmpdir(), 'eg-office-pair-')))
const cwd = path.join(root, 'workspace')
const meta = { id: 'csv-pair', createdAt: 1, cwd, status: 'idle', taskStrategy: 'execute', title: 'CSV 交付复验',
  providerId: 'fixture', model: 'fixture', engine: 'openai', permissionMode: 'default', costUsd: 0,
  usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0,
  workspaceId: 'csv-project', projectId: 'csv-project', goalId: 'csv-goal', workItemId: 'csv-work', childTaskId: 'csv-task' }
const context = { meta, rootDir: root }
const options = { sessionMeta: meta, userDataRoot: root }
const criteria = ['输出 DOCX 和 PPTX，PPTX 控制在两页，注明来源', '周报按进展、问题、计划编排，项目负责人看两页汇报']
const csv = ['区域,到账额（万元）,签收,备查额（万元）', '华东,14.20,已签收,14.20', '华南,19.25,已签收,19.25',
  '华东,-0.15,已签收,-0.15', '华北,88.70,待签收,88.70', ''].join('\r\n')
const source = path.join(cwd, 'weekly.csv')
const rule = { sheet: '本周签收', group_by: '区域', sum: '到账额（万元）', filter_column: '签收', filter_value: '已签收', total_label: '合计' }
const common = { source_refs: ['weekly.csv'], csv_summary: rule }
const doc = { ...common, path: 'weekly.docx', title: '签收周报（模拟数据）',
  headings: ['进展', '问题', '计划'], paragraphs: ['{{csv_summary}}', '华北尚未签收，未计入本周合计。', '下周由项目负责人复核华北签收状态。'] }
const deck = { ...common, path: 'review.pptx', title: '项目负责人周会（模拟数据）',
  slides: [{ title: '本周签收按区域汇总', body: '{{csv_summary}}' },
    { title: '华北仍待签收', body: '本周合计未计入华北。', bullets: ['下周由项目负责人复核签收状态。'] }] }
const expected = '「华东」 14.05，「华南」 19.25，「合计」 33.3。数据取自 weekly.csv，按「区域」汇总「签收」为「已签收」的记录的「到账额（万元）」。'
const runId = 'csv-run'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const getRun = () => taskRuntimeRegistry.get(meta.id)
const checks = []
function pass(name) { checks.push(name) }
const input = (toolUseId, toolName, toolInput, fileReadSha256) =>
  ({ rootDir: root, sessionId: meta.id, cwd, toolUseId, toolName, toolInput, fileReadSha256 })
async function seed() {
  fs.mkdirSync(cwd)
  fs.writeFileSync(source, csv, { flag: 'wx' })
  const store = await openProjectWorkspaceStore(root)
  await store.createWorkspace({ id: meta.workspaceId, name: 'CSV verification', kind: 'office' })
  const commands = createProjectWorkspaceCommandService(store, { rootDir: root })
  await commands.reconcileShadowProjection()
  await commands.createGoal({ id: meta.goalId, projectId: meta.workspaceId, title: '周报和汇报', objective: '签收汇总', status: 'verifying' })
  await commands.createWorkItem({ id: meta.workItemId, projectId: meta.workspaceId, goalId: meta.goalId,
    title: '两份可编辑文件', type: 'planning', status: 'verifying' })
  const initial = await saveWorkflowAcceptance({ id: 'csv-original', projectId: meta.projectId, goalId: meta.goalId,
    workItemId: meta.workItemId, criteria, status: 'pending', evidenceRefs: [], revision: 1, createdAt: 1, updatedAt: 1 }, root)
  const run = { schemaVersion: 1, id: runId, sessionId: meta.id, taskId: meta.childTaskId, status: 'executing',
    revision: 1, attempt: 1, recoveryCount: 0, createdAt: 1, updatedAt: 2, steps: [], toolExecutions: [], effects: [] }
  const saved = await saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created', now: 2 }), root)
  taskRuntimeRegistry.set(meta.id, saved.run)
  await saveWorkflowAcceptance({ ...initial, status: 'verifying', revision: 2, updatedAt: 2 }, root)
  const work = await store.getWorkItem(meta.workItemId)
  await commands.updateWorkItem(work.id, { runRefs: [run.id] }, { expectedRevision: work.revision })
}

async function dispatch(request, handle) {
  await markEffectExecutionStarted(handle, request)
  const result = await executeCodingTool(request.toolName, request.toolInput, cwd, {
    ...options, effectTarget: handle.target, toolUseId: request.toolUseId, fileReadSha256: request.fileReadSha256
  })
  assert(result.ok, result.output)
  const effect = await completeEffectExecution(handle, result)
  assert.equal(effect.status, 'confirmed')
  const finalized = await finalizeOfficeRevisionToolResult(result, effect, root)
  const output = JSON.parse(finalized.output)
  const artifactId = output.artifactId ?? 'artifact:office:' + effect.id
  const record = await getPersistedArtifactLifecycle(artifactId, root)
  assert.equal(record.digest, handle.target.expectedSha256)
  const bytes = fs.readFileSync(handle.target.workspacePath)
  assert.equal(record.digest, 'sha256:' + digest(bytes))
  const readback = await executeCodingTool('read_file', { path: handle.target.relativePath }, cwd, options)
  assert(readback.ok)
  assert.equal(JSON.parse(readback.output).sha256, record.digest)
  const snapshot = await inspectScopedOffice(context, artifactId, record.digest)
  assert(snapshot.coverage.complete && snapshot.editability.editable)
  return { effect, output, artifactId, record, bytes, snapshot }
}

async function checkPair(effects, revised) {
  const ledger = await listPersistedWorkflowLedger({ projectId: meta.projectId, limit: 500 }, root)
  assert.equal(ledger.acceptances.items.find(x => x.id === 'csv-original').status, 'verifying')
  const originals = effects.filter(e => e.target.kind === 'office_artifact' && e.status === 'confirmed')
  assert.equal(originals.length, 2)
  assert.equal(new Set(originals.map(e => e.target.csvReport.summaryDigest)).size, 1)
  assert.equal(new Set(originals.map(e => e.target.csvReport.textDigest)).size, 1)
  for (const effect of originals) {
    const target = effect.target, artifactId = 'artifact:office:' + effect.id
    assert(isEffectTarget(target) && effectRecordIntegrityMatches(effect))
    assert.equal(isEffectTarget({ ...target, csvReport: { ...target.csvReport, textDigest: 'invalid' } }), false)
    assert.equal(target.sourceSnapshots[0].sha256, 'sha256:' + digest(csv))
    assert.equal((await reconcileOfficeArtifactEffectTarget(target)).kind, 'confirmed')
    const evidence = await listWorkflowEvidence({ artifactId }, root)
    const proof = evidence.find(e => e.verifier === 'office-delivery')
    assert.equal(proof.contentDigest, target.expectedSha256.slice(7))
    assert.equal(proof.metadata.selfCheck.sourceTraceable, true)
    assert.deepEqual(proof.metadata.selfCheck.csvReport, target.csvReport)
    assert.equal(ledger.acceptances.items.find(x => x.id === 'acceptance:artifact:office:' + effect.id).status, 'passed')
    const report = evidence.find(e => e.verifier === 'office-request-requirements').metadata.report
    assert.equal(report.finalUserAcceptance, false)
    assert.equal(report.binding.acceptanceRevision, 1)
    const view = await inspectScopedOffice(context, artifactId, target.expectedSha256)
    assert.equal(view.artifact.latest, !revised || target.artifactKind === 'document')
    const texts = target.artifactKind === 'document' ? view.paragraphs : view.slideTexts
    assert.equal(texts.filter(t => t.editable && t.text === expected).length, 1)
    assert(!texts.some(t => /88\.7|备查额|csv_summary/.test(t.text)))
    if (target.artifactKind === 'presentation') {
      assert.equal(view.coverage.slideCount, 2)
      assert.equal(view.slideTexts.find(t => t.text === expected).slideId, view.slides[0].id)
      assert(view.slideTexts.some(t => t.slideId === view.slides[1].id && t.text.includes('华北仍待签收')))
    } else assert.deepEqual(texts.map(t => t.text), [doc.title, '进展', expected, '问题', doc.paragraphs[1], '计划', doc.paragraphs[2]])
  }
  if (!revised) return
  const revision = effects.find(e => e.target.kind === 'office_artifact_revision')
  assert(revision && effectRecordIntegrityMatches(revision))
  const v2Id = 'artifact:office-revision:' + revision.id
  const latest = await inspectScopedOffice(context, v2Id, revision.target.expectedSha256)
  assert.equal(latest.artifact.latest, true)
  assert.equal(latest.artifact.version, 2)
  assert.equal(latest.artifact.supersedesId, revision.target.baseArtifactId)
  const evidence = await listWorkflowEvidence({ artifactId: v2Id }, root)
  assert.equal(evidence.some(e => e.verifier === 'office-delivery' || e.metadata?.selfCheck?.csvReport), false)
  const requirements = evidence.find(e => e.verifier === 'office-request-requirements')
  assert.equal(requirements.contentDigest, revision.target.expectedSha256.slice(7))
  assert.equal(requirements.metadata.artifactVersion, 2)
  assert.equal(requirements.metadata.report.finalUserAcceptance, false)
  assert(latest.slideTexts.some(t => t.text === '本页签收金额待复核。'))
  assert(!latest.slideTexts.some(t => t.text === expected))
  const superseded = originals.find(e => e.target.artifactKind === 'presentation')
  assert.throws(() => verifyCsvReportBlock('presentation', fs.readFileSync(revision.target.workspacePath), superseded.target.csvReport), /未在指定位置/)
  await assert.rejects(prepareEffectExecution(input('stale-reuse', 'create_document', { ...doc, path: 'reuse.docx' }, digest(csv))), /已进入修订/)
  assert(!fs.existsSync(path.join(cwd, 'reuse.docx')))
}

async function main() {
  if (restart) {
    assert(!getRun())
    const saved = (await listTaskSnapshots(root)).find(row => row.sessionId === meta.id)
    assert.equal(saved.run.id, runId)
    taskRuntimeRegistry.set(meta.id, saved.run)
    await checkPair(saved.run.effects, true)
    console.log(JSON.stringify({ restored: true, effects: saved.run.effects.length, humanAcceptance: 'verifying' }))
    return
  }
  await seed()
  const rules = ['create_document', 'create_presentation'].map((toolPattern, i) => ({
    id: 'fixture' + i, toolPattern, pathPattern: i ? deck.path : doc.path, enabled: true, effect: 'allow',
    commandPattern: '', networkHostPattern: '', guiApplicationPattern: '', guiWindowPattern: '', mcpToolPattern: '',
    mcpArgumentPointer: '', mcpArgumentPattern: '', capabilityScope: ['workspaceWrite'], requirePostcondition: false, riskOperator: 'exact'
  }))
  const settings = { ...normalizeSettingsDocument({}), limitedFileExecutionEnabled: true, permissionRules: rules }
  const task = '读取 weekly.csv，按区域汇总已签收的到账额，生成 weekly.docx 周报和面向项目负责人的两页 review.pptx。'
  const tools = scopedFileTools(settings, meta, OPENAI_CODING_TOOLS, task, true)
  assert.deepEqual(tools.filter(t => t.function.parameters.properties?.csv_summary).map(t => t.function.name).sort(),
    ['create_document', 'create_presentation'])
  assert(!scopedFileTools(settings, meta, OPENAI_CODING_TOOLS, '读取 weekly.txt 生成 weekly.docx')
    .some(tool => tool.function.parameters.properties?.csv_summary))
  pass('仅对相应 CSV 汇总任务提供 Word 和 PPT 参数')
  const reads = new RunFileReads()
  const read = await executeCodingTool('read_file', { path: 'weekly.csv' }, cwd, {
    ...options, onFileRead: (file, hash, complete) => reads.record(runId, cwd, file, hash, complete)
  })
  assert(read.ok && read.output === csv)
  const hash = reads.get(runId, cwd, 'weekly.csv')
  assert.equal(hash, digest(csv))
  const a = input('doc', 'create_document', doc, hash)
  const b = input('deck', 'create_presentation', deck, hash)
  for (const bad of [{ paragraphs: [] }, { paragraphs: ['{{csv_summary}}', '{{csv_summary}}'] }, { source_refs: [] },
    { source_refs: ['weekly.csv', 'weekly.csv'] }, { csv_summary: { ...rule, headers: ['区域', '金额'] } }]) {
    await assert.rejects(buildOfficeArtifactEffectTarget('create_document', { ...doc, ...bad }, cwd))
  }
  assert(!fs.existsSync(path.join(cwd, doc.path)))
  pass('缺失或重复插入位置、空或多份来源和改名列均在写入前拒绝')
  const changed = csv.replace('88.70', '88.80')
  fs.writeFileSync(source, changed)
  await assert.rejects(prepareEffectExecution(a), /本轮读取的版本不符/)
  fs.writeFileSync(source, csv)
  pass('读取后 CSV 改变会使旧读取凭据失效')
  const conflict = input('conflict', 'create_presentation', { ...deck, csv_summary: { ...rule, filter_value: '待签收' } }, hash)
  const [primary, other] = await Promise.allSettled([prepareEffectExecution(a), prepareEffectExecution(conflict)])
  assert.equal(primary.status, 'fulfilled', primary.reason?.message)
  assert.equal(other.status, 'rejected')
  assert.match(other.reason.message, /同名报表/)
  assert(!fs.existsSync(path.join(cwd, deck.path)))
  pass('并发提交的同名报表筛选口径冲突，仅首份获得待执行记录')
  const word = await dispatch(a, primary.value)
  await assert.rejects(prepareEffectExecution(input('same-numbers', 'create_presentation',
    { ...deck, csv_summary: { ...rule, sum: '备查额（万元）' } }, hash)), /同名报表/)
  fs.writeFileSync(source, changed)
  assert.equal((await reconcileOfficeArtifactEffectTarget(word.effect.target)).kind, 'unresolved')
  await assert.rejects(prepareEffectExecution({ ...b, fileReadSha256: digest(changed) }), /同名报表/)
  fs.writeFileSync(source, csv)
  pass('即使合计相同，也拒绝更换求和列或更换未入选的数据版本')
  const slides = await dispatch(b, await prepareEffectExecution(b))
  for (const item of [word, slides]) {
    const verification = item.output.csvVerification
    assert.deepEqual([verification.matched, verification.scanned, verification.total, verification.blockVerified], [3, 4, 33.3, true])
    assert.equal(verification.summaryDigest, word.output.csvVerification.summaryDigest)
  }
  await checkPair(getRun().effects, false)
  pass('真实写入后逐项读回周报结构、两页幻灯片、金额、来源、筛选、审批摘要和证据')
  const selected = slides.snapshot.slideTexts.find(t => t.text === expected)
  const op = slideTextRevision(slides.snapshot, selected.slideId, selected.shapeId, '本页签收金额待复核。')
  const draft = { baseArtifactId: slides.artifactId, expectedDigest: slides.record.digest, operations: [op] }
  const plan = await prepareOfficeRevision(context, draft)
  const intent = { planId: plan.planId, planDigest: plan.planDigest, baseArtifactId: slides.artifactId, baseDigest: slides.record.digest }
  await authorizeOfficeRevisionSend({ meta, payload: { text: '改为待复核，保留原版本', officeRevisionIntent: intent }, run: getRun(), rootDir: root })
  const revision = input('revision', 'revise_office_artifact', intent)
  const amended = await dispatch(revision, await prepareEffectExecution(revision))
  await assert.rejects(prepareOfficeRevision(context, draft), /BASE_NOT_HEAD/)
  await checkPair(getRun().effects, true)
  pass('v2 按选区修订，原稿可回读，旧汇总核验不继承，旧预览不可重用，人工验收仍待定')
  const child = spawnSync(process.execPath, ['--import', 'tsx', __filename, '--restart', root],
    { encoding: 'utf8', timeout: 90000, windowsHide: true })
  assert.equal(child.status, 0, child.error?.message || child.stderr || child.stdout)
  const restored = JSON.parse(child.stdout.trim().split(/\r?\n/).at(-1))
  assert.deepEqual(restored, { restored: true, effects: 3, humanAcceptance: 'verifying' })
  pass('新进程恢复任务快照、三笔确认记录、同源汇总证据和原稿失效状态')
  const folder = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, 'review')
  fs.mkdirSync(folder, { recursive: true })
  const exports = { 'weekly.csv': Buffer.from(csv), 'weekly.docx': word.bytes, 'review.pptx': slides.bytes, 'review-v2.pptx': amended.bytes }
  const files = []
  for (const [file, bytes] of Object.entries(exports)) {
    const dest = path.join(folder, file)
    fs.writeFileSync(dest, bytes, { flag: 'wx' })
    assert.deepEqual(fs.readFileSync(dest), bytes)
    files.push({ file, bytes: bytes.length, sha256: digest(bytes) })
  }
  pass('逐字节核对 CSV、周报、初版及修订版幻灯片的导出副本')
  const report = { scenario: 'golden-office-delivery', scope: 'synthetic local engineering check', task, criteria, rule,
    humanDecision: 'pending', providerRequests: 0, checks, restored, files,
    outputs: [word, slides, amended].map(item => ({
      artifactId: item.artifactId, digest: item.record.digest, version: item.record.version, supersedesId: item.record.supersedesId,
      csvVerification: item.output.csvVerification, effect: item.effect.status, sourceHash: item.effect.target.sourceSnapshots?.[0].sha256
    })) }
  fs.writeFileSync(path.join(folder, 'summary.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify({ passed: checks.length, folder, restored, files }))
}
main().catch(error => { console.error(error); process.exitCode = 1 })

// Keep three distinct kinds of evidence: source-level matches, documented
// exceptions, and observed interactions. A source match is not a visual pass.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const hash = input => createHash('sha256').update(input).digest('hex')
const original = '35bf3d6bed863d156edeca05fb42afaf7f6540ac'
const csv = 'handoff/eastgenesis-r4-20261230/history/r403/control-sites.csv'
const renderer = 'src/renderer/src/'
const read = path => readFileSync(path, 'utf8')
const lines = source => source.split(/\r?\n/)
const group = ({ file, key }) => file + ':' + key
// An unchanged count can hide a changed control. Match a reviewed change
// only when both source lines are the ones actually inspected.
const labelChange = {
  from: 'd4e4be56c754747ddf03420ae755b746054e5e708ca46a2a2a3a12f882ee5a59',
  to: '0150781abb507db55fa37aaff8aaf46cec30e2f4e2e676f0b8bb2654c90f7489',
  note: 'SVG 经纬度的无障碍名称按当前语言排版，原 Enter 和空格处理保留。见 docs/r404/discovery.md'
}

function historicalSources(files) {
  const batch = execFileSync('git', ['cat-file', '--batch'], { windowsHide: true,
    input: files.map(file => original + ':' + file + '\n').join(''), maxBuffer: 32_000_000,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } })
  let cursor = 0
  const contents = new Map()
  for (const file of files) {
    const end = batch.indexOf('\n', cursor)
    const header = batch.toString('utf8', cursor, end)
    const match = header.match(/^[a-f0-9]+ blob (\d+)$/)
    assert.ok(match, file + ' missing in local baseline')
    cursor = end + 1 + Number(match[1])
    contents.set(file, lines(batch.toString('utf8', end + 1, cursor)))
    assert.equal(batch[cursor++], 10)
  }
  assert.equal(cursor, batch.length)
  return contents
}

function compareSites(inventory) {
  const archive = read(csv)
  assert.equal(hash(archive), 'c89fc2c71130049d6b1ca11a6f55ebfda2db193b6316a8df5ba54c28a25e8908')
  const prior = lines(archive.trim()).slice(1).map(row => {
    const parts = row.split(',')
    assert.equal(parts.length, 4)
    const [file, line, label, key] = parts
    assert.ok(file.startsWith(renderer) && !file.includes('..'))
    return { file, line: Number(line), label, key }
  })
  const files = [...new Set(prior.map(site => site.file))]
  assert.deepEqual([prior.length, files.length], [570, 120])
  const oldCode = historicalSources(files)
  const current = new Map(files.map(file => [file, lines(read(file))]))
  const exceptions = JSON.parse(read('scripts/fixtures/desktop-control-exceptions.json'))
  const available = Object.groupBy(inventory.allSites.map(s => ({ ...s, file: renderer + s.file })), group)
  const rows = prior.map(site => {
    const text = oldCode.get(site.file)[site.line - 1].trim()
    const candidates = available[group(site)] ?? []
    const currentText = s => current.get(site.file)[s.line - 1].trim()
    const changed = hash(text) === labelChange.from
    const index = candidates.findIndex(s => currentText(s) === text || (changed && hash(currentText(s)) === labelChange.to))
    const matched = index < 0 ? undefined : candidates.splice(index, 1)[0]
    const exception = exceptions[site.file.slice(renderer.length)]?.[site.key]
    return { ...site, source: hash(text), currentLine: matched?.line ?? null,
      currentSource: matched ? hash(currentText(matched)) : null,
      change: matched && currentText(matched) !== text ? labelChange.note : null,
      disposition: Array.isArray(exception) ? 'documented exception' : 'pending visual review',
      reason: Array.isArray(exception) ? exception[1] : null }
  })
  const unmatched = Object.values(available).flat()
  const summary = {
    historical: prior.length, current: inventory.allSites.length,
    exactLineMatches: rows.filter(row => row.source === row.currentSource).length,
    reviewedChanges: rows.filter(row => row.change).length,
    unmatchedCurrent: unmatched.length,
    documentedExceptions: rows.filter(row => row.reason).length,
    pendingVisualReview: rows.filter(row => !row.reason).length
  }
  return { original, csv, summary, rows, unmatched }
}

const confirms = [
  ['messageRevisionConfirm', 'rollback', '修订消息前核对工作区文件和事件影响'],
  ['providerAuthModeNoneDeleteKeysConfirm', 'destructive', '切换鉴权模式前核对已保存的密钥数量'],
  ['window.confirm(message)', 'destructive', '按标题关闭当前会话或删除历史条目'],
  ['Discard unsaved settings', 'discard', '返回应用前确认丢弃设置草稿'],
  ['providerDiscardDraft', 'discard', '离开厂商编辑器时保护未保存的连接配置'],
  ['closeDirtyFileConfirm', 'discard', '关闭文件页签前确认丢弃对应文件的未保存改动'],
  ['providerAuthorizationRevokeConfirm', 'revoke', '按厂商和账号撤销已有授权'],
  ['providerBillingRemoveConfirm', 'destructive', '移除本地对账记录前核对账单'],
  ['providerProfileRollbackConfirm', 'rollback', '预览后按时间确认恢复备份版本'],
  ['providerProfileBackupDeleteConfirm', 'destructive', '按时间确认删除本地备份'],
  ['providerNativeCodexRollbackConfirm', 'rollback', '按厂商确认撤销原生导入'],
  ['pluginRegistryUninstallConfirm', 'destructive', '卸载前确认插件名称'],
  ['删除计划任务', 'destructive', '删除前确认计划任务名称'],
  ['worktreeRemoveConfirm', 'destructive', '删除前核对分支和工作树路径'],
  ['worktreeApplyConfirm', 'rollback', '核对待应用的工作树和目标仓库']
]
const decisions = {
  'effect-resolution.ts': ['effect-review', '人工核实外部效果后勾选确认，不自动重放操作'],
  'mcp-oauth-handlers.ts': ['account', '连接前展示资源、授权方与范围，断开时说明本机和远端撤销的区别'],
  'local-dev-server-handlers.ts': ['command', '启动前核对原始命令、目录、地址及停止条件'],
  'task-charge-handlers.ts': ['charge-review', '逐笔核对账单后写入本机账目，无付款和重发']
}
function describe(file, method, call, code) {
  if (method === 'window.confirm') {
    const matches = confirms.filter(([marker]) => call.includes(marker))
    assert.equal(matches.length, 1, 'Unclassified ordinary confirmation in ' + file)
    const [operation, kind, reason] = matches[0]
    return { operation, kind, reason, retained: '保留原生同步取消路径，不授予工具或模型执行权' }
  }
  const title = call.match(/title:\s*'([^']+)'/)?.[1]
  if (method === 'dialog.showMessageBox') {
    const [kind, reason] = decisions[file.split('/').at(-1)] ?? []
    assert.ok(reason, 'Unclassified native decision in ' + file)
    const options = kind === 'effect-review' ? code : call
    for (const field of [/\bcancelId:\s*0\b/, /\bdefaultId:\s*0\b/]) assert.match(options, field)
    return { operation: title ?? (kind === 'charge-review' ? '核对单笔费用' : '确认外部效果状态'), kind, reason,
      retained: '保留主进程专用核实，默认与退出均选取消' }
  }
  assert.ok(['dialog.showOpenDialog', 'dialog.showSaveDialog'].includes(method))
  const operation = title ?? (file.endsWith('/ipc.ts') ? '选择工作目录' : file.endsWith('/composer-review-handlers.ts') ? '将超长草稿另存为文本' : '')
  assert.ok(operation, 'Unclassified path picker in ' + file)
  return { operation, kind: method === 'dialog.showSaveDialog' ? 'save-path' : 'open-path',
    reason: '由用户选择本次路径，保留系统目录导航和取消语义，不据此批准后续执行' }
}

function dialogSites(inventory) {
  const rows = []
  for (const root of ['src/main', 'src/renderer/src']) {
    for (const name of readdirSync(root, { recursive: true }).sort()) {
      if (!/\.tsx?$/.test(name)) continue
      const file = join(root, name).replaceAll('\\', '/')
      const code = read(file)
      if (!/\b(?:confirm|alert|prompt|showMessageBox|showOpenDialog|showSaveDialog|showErrorBox)\b/.test(code)) continue
      const ast = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
      function visit(node) {
        if (ts.isCallExpression(node)) {
          const method = node.expression.getText()
          if (/^(?:window\.(?:alert|prompt|confirm)|dialog\.show\w+)$/.test(method)) {
            const call = node.getText()
            const line = ast.getLineAndCharacterOfPosition(node.getStart()).line + 1
            rows.push({ file, line, method, source: hash(call), ...describe(file, method, call, code) })
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(ast)
    }
  }
  for (const { file, line } of inventory.allSites.filter(s => s.key === 'native:input-file')) {
    const operation = { 'components/Composer.tsx': '附件选择', 'components/settings/DesktopThemeSettings.tsx': '主题文件导入' }[file]
    assert.ok(operation)
    rows.push({ file: renderer + file, line, method: 'input[type=file]', kind: 'local-files', operation,
      reason: '公共按钮触发隐藏选择器，只返回用户主动选中的文件' })
  }
  const totals = Object.fromEntries(Object.entries(Object.groupBy(rows, r => r.method)).map(([name, list]) => [name, list.length]))
  assert.deepEqual(totals, { 'dialog.showMessageBox': 6, 'dialog.showOpenDialog': 11,
    'dialog.showSaveDialog': 13, 'window.confirm': 15, 'input[type=file]': 2 })
  return { scope: 'Direct calls and input sites in TS/TSX. No native dialogs opened.', totals, rows }
}

export function auditControls(inventory) {
  return { sites: compareSites(inventory), dialogs: dialogSites(inventory) }
}

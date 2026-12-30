'use strict'
// Render the two checked-in React components into strings. No browser,
// Electron, workspace, DOM events, focus changes or Git actions are needed.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props))
const state = { settings: {}, workbench: {}, activeId: 's', sessions: { s: { meta: { isolated: true } } } }
let confirming

function load(file, exports = '') {
  const path = join(__dirname, '../src/renderer/src/components', file)
  const code = ts.transpileModule(readFileSync(path, 'utf8') + exports, {
    fileName: path,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
  }).outputText
  const mod = new Module(path)
  mod.require = name => {
    if (name === 'react') return { ...React, useState: () => [confirming, assert.fail] }
    if (name === 'react/jsx-runtime' || name === 'lucide-react') return require(name)
    if (name.endsWith('/store')) return { useStore: select => select(state) }
    if (name.endsWith('/design-system')) return { EGButton: 'button', EGActionIcon: () => null }
    if (name === './DisclosureSummary') return { DisclosureSummary: 'summary' }
    return {}
  }
  mod._compile(code, path)
  return mod.exports
}

const { FileTurnReceiptView } = load('FileTurnReceiptView.tsx')
const { HunkHeader, hunkLines } = load('workbench/DiffPanel.tsx', '\nexport { HunkHeader, hunkLines }\n')
const receipt = {
  version: 1, reads: 2, pending: 0, failed: 0, confirmed: 1,
  outputs: [{ name: '<input>.js', bytes: 23, fingerprint: 'abcdefabcdef', readbackRequired: true, readback: 'same' }]
}
const show = (fields, sessionId = 's') => render(FileTurnReceiptView, { receipt: { ...receipt, ...fields }, sessionId })
const hunk = {
  patch: 'synthetic', header: '@@ -20,6 +20,7 @@', lines: [
    { type: 'context', oldLine: 20, newLine: 20 }, { type: 'delete', oldLine: 21 },
    { type: 'add', newLine: 21 }, { type: 'add', newLine: 22 },
    { type: 'context', oldLine: 22, newLine: 23 }, { type: 'delete', oldLine: 23 },
    { type: 'add', newLine: 24 }
  ]
}
const head = (status = 'modified', change = hunk) => render(HunkHeader, {
  file: { status, oldPath: 'x.js', newPath: status === 'deleted' ? '/dev/null' : 'x.js', reviewDigest: 'digest' },
  hunk: change, hunkKey: 'x'
})
for (const language of ['zh', 'en']) {
  state.settings.language = language
  const zh = language === 'zh'
  const partial = show({ codeReview: { verified: 1, total: 3 } })
  assert.match(partial, /<summary>.+data-review-progress="1\/3".+<\/summary>/)
  assert.match(partial, zh ? /部分文件未核实/ : /Some files unverified/)
  assert.match(partial, zh ? /本轮未运行项目测试/ : /No project tests ran/)
  assert.match(partial, zh ? /文件工具本轮未运行项目测试.*项目测试记录/ : /No project tests ran as part of these file operations.*project test history/)
  assert.doesNotMatch(partial, zh ? /。本轮未运行项目测试。/ : /No project tests ran in this turn\./)
  assert.match(partial, /data-review-current-diff/)
  assert.match(partial, /&lt;input&gt;\.js/)
  const completed = { confirmed: 2, codeReview: { verified: 2, total: 2 },
    outputs: [...receipt.outputs, { ...receipt.outputs[0], name: 'other.js' }] }
  assert.match(show(completed), /data-file-receipt="record"/)
  completed.outputs[1].unchangedSelection = true
  const warn = show(completed)
  assert.match(warn, /data-file-receipt="review"/)
  assert.match(warn, zh ? /请复核返回逻辑/ : /Review return logic/)
  assert.match(warn, zh ? /静态检查未发现/ : /Static analysis found no change/)
  assert.doesNotMatch(show({}, 'unrelated'), /data-review-current-diff|data-review-progress/)
  for (const bad of [{ verified: 2, total: 2 }, { verified: -1, total: 2 }, { verified: 1, total: 10 }])
    assert.doesNotMatch(show({ codeReview: bad }), /data-review-progress/)

  const suffix = zh ? '当前文件第 21–22、24 行，原文件第 21、23 行' : 'current lines 21–22, 24, original lines 21, 23'
  assert.equal(hunkLines(hunk, zh), suffix)
  assert.equal(hunkLines({ lines: [{ type: 'delete', oldLine: 8 }] }, zh), zh ? '原文件第 8 行' : 'original line 8')
  assert.equal(hunkLines({ lines: [{ type: 'add', newLine: 3 }] }, zh), zh ? '当前文件第 3 行' : 'current line 3')
  assert.equal(hunkLines({ lines: [{ type: 'add' }] }, zh), '')
  assert.match(hunkLines({ lines: Array.from({ length: 7 }, (_, i) => ({ type: 'add', newLine: 2 * i + 1 })) }, zh),
    zh ? /7 处/ : /7 ranges/)
  confirming = undefined
  assert.match(head(), /aria-expanded="false"/)
  assert.doesNotMatch(head(), /data-hunk-confirmation/)
  confirming = hunk
  const markup = head()
  assert(markup.includes('x.js' + (zh ? '，' : ', ') + suffix))
  assert.match(markup, /aria-expanded="true"/)
  assert.match(markup, /data-hunk-cancel.+data-hunk-confirm=/)
  const labelled = /role="group" aria-labelledby="([^"]+)"/.exec(markup)
  assert(labelled && markup.includes('id="' + labelled[1] + '"') && markup.includes('aria-controls="' + labelled[1] + '"'))
  assert.match(markup, zh ? /手工修改和他人的改动/ : /manual edits and changes by others/)
  assert.match(markup, zh ? /段外的其他改动保留/ : /Changes outside this hunk are preserved/)
  assert.match(head('added'), zh ? /将移除整个新增文件/ : /Remove the entire new file/)
  assert.match(head('deleted'), zh ? /将恢复已删除的文件/ : /Restore the deleted file/)
  assert.doesNotMatch(head('modified', { ...hunk }), /data-hunk-confirmation/)
  state.workbench.diffLoading = true
  assert.doesNotMatch(head(), /data-hunk-confirmation/)
  state.workbench.diffLoading = false
}
console.log('r404-coding-ui passed · zh/en · receipts, hunk ranges, revert warnings and accessible labels · static React only')

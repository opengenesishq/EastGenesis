// Render the production citation component to static HTML. No browser, CSS
// layout, keyboard events, accessibility tree or model behavior are simulated.
require('./verify-r404-knowledge-offline.cjs')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { compileFunction } = require('node:vm')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

const filename = join(__dirname, '../src/renderer/src/components/knowledge/KnowledgePanel.tsx')
const code = ts.transpileModule(readFileSync(filename, 'utf8') + '\nexport { Citations }\n', {
  fileName: filename,
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText
const panel = {}
compileFunction(code, ['exports', 'require'], { filename })(panel, id => {
  if (['react', 'react/jsx-runtime'].includes(id)) return require(id)
  if (id === 'lucide-react') return { BookOpen: () => null }
  if (['../../design-system', '../../store', './knowledge-panel.css'].includes(id)) return {}
  throw new Error('Unexpected renderer dependency ' + id)
})
const render = (result, zh) => renderToStaticMarkup(React.createElement(panel.Citations, { result, zh }))
const doc = (key, title = '交付手册', source) => ({ docId: 'internal-private-' + key, title, source })
const a = doc('alpha'), b = doc('beta'), c = doc('gamma', 'Other')
const pair = (title, source) => ['alpha', 'beta'].map(key => doc(key, title, source))
const distinct = [doc('alpha', a.title, 'public/x'), doc('beta', b.title, 'public/y')]
const rows = [
  ['same label', [a, b], [1, 2]],
  ['legacy', [a, b], [1, 2]],
  ['visible paths', distinct, [0, 0]],
  ['repeated', [a, a], [0, 0]],
  ['reordered', [b, a, b], [2, 1, 2]],
  ['mixed', [b, a, b, c], [2, 1, 2, 0]],
  ['separator', [doc('a', 'Manual · X'), doc('b', 'Manual', 'X')], [1, 2]],
  ['directional', [doc('a', 'Manual\u202e'), doc('b', 'Manual')], [1, 2]],
  ['right to left', pair('ספר הוראות'), [1, 2]],
  ['missing titles', pair(' '), [1, 2]],
  ['missing sources', [doc('a', 'Name', ' '), doc('b', 'Name')], [1, 2]],
  ['single untitled', [doc('a', '')], [0]],
  ['grouped', [a, b, a], [1, 2, 1]],
  ['one document', [b, b], [0, 0]],
  ['same path', pair('Same', 'archive/shared.md'), [1, 2]],
  ['long', pair('Very Long'.repeat(100), 'folder/'.repeat(120)), [1, 2]],
  ['markup', pair('<em>North</em>'), [1, 2]],
  ['whitespace', [doc('a', 'One    title'), doc('b', 'One title')], [1, 2]],
  ['unicode normalization', [doc('a', 'Résumé'), doc('b', 'Re\u0301sume\u0301')], [1, 2]],
  ['bidi path', [doc('a', 'Manual', 'a\u2068b'), doc('b', 'Manual', 'ab')], [1, 2]],
  ['empty legacy', [doc('a', ''), doc('b', ' ')], [1, 2]],
  ['one path only', [doc('a', 'Index', 'docs/one.md'), doc('b', 'Index')], [0, 0]]
]
const clean = text => (text || '').replace(/\p{Bidi_Control}/gu, '').trim().normalize('NFC').replace(/\s+/g, ' ')
const visible = html => clean(html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))
for (const zh of [true, false]) {
  for (const [name, entries, expected] of rows) {
    const sources = [...new Map(entries.map(item => [item.docId, item])).values()]
    const result = { accepted: true, hitCount: entries.length, sources, citations: [] }
    if (!name.includes('legacy')) result.citationSources = entries
    const html = render(result, zh)
    assert.doesNotMatch(html, /internal-private-|\p{Bidi_Control}|<em>/u, name)
    const list = [...html.matchAll(/<li>(.*?)<\/li>/gs)].map(match => visible(match[1]))
    assert.deepEqual(list, entries.map((item, i) => {
      const title = clean(item.title) || (zh ? '未命名文档' : 'Untitled document')
      const path = clean(item.source)
      let text = '[' + (i + 1) + '] ' + title + (path ? ' · ' + path : '')
      if (expected[i]) {
        text += ' · ' + (zh ? '本次文档 ' : 'Document in this answer ') + expected[i]
        if (!path) text += zh ? '（未注明来源）' : ' (source unavailable)'
      }
      return text
    }), name)
  }
  const missing = { accepted: false, hitCount: 0, sources: [], citations: [] }
  assert.match(render(missing, zh), zh ? /问题未发送/ : /question was not sent/)
  assert.match(render({ ...missing, hitCount: 1, sources: [a] }, zh), zh ? /会话未接受/ : /session did not accept/)
}
console.log('PASS', rows.length * 2, 'static citation cases and 4 no-match/dispatch distinctions')

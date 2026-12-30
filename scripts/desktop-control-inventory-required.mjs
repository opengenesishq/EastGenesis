// Compare the renderer with reviewed exceptions, independent of line numbers.
// A new bare button needs an explicit scenario. A reduction in old classes is OK.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const src = 'src/renderer/src'
const read = path => readFileSync(path, 'utf8')
const approved = JSON.parse(read(new URL('./fixtures/desktop-control-exceptions.json', import.meta.url)))
const totals = { buttons: 0, fields: 0, bare: 0, native: 0, custom: 0, legacyButtons: 0, legacyFields: 0, legacyStyles: 0 }
const counts = {}
const errors = []
const allSites = []
const legacyButton = /(?:^|[\s'"`])(?:btn(?:-[a-z-]+)?|icon-btn)(?=$|[\s'"`$])/
const legacyField = /(?:^|[\s'"`])(?:input|select)(?=$|[\s'"`$])/
for (const file of readdirSync(src, { recursive: true }).map(p => p.replaceAll('\\', '/')).sort()) {
  if (file.startsWith('design-system/') || !/\.(?:tsx?|css)$/.test(file)) continue
  const code = read(join(src, file))
  function track(kind, line, detail = '') {
    totals[kind]++
    const key = detail ? kind + ':' + detail : kind
    const row = counts[file] ??= {}
    row[key] = (row[key] ?? 0) + 1
    allSites.push({ file, line, key })
    const exception = approved[file]?.[key]
    const limit = Array.isArray(exception) ? exception[0] : exception
    if (['native', 'custom', 'bare'].includes(kind) && !exception?.[1]?.trim()) {
      errors.push(file + ':' + line + ' requires a documented scenario for ' + key)
    } else if (row[key] > (limit || 0)) errors.push(file + ':' + line + ' added ' + key)
  }
  if (file.endsWith('.css')) {
    // Count selectors only. Ignore comments and uses of the same words inside variable names.
    const css = code.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
    for (const match of css.matchAll(/[^{}]+(?=\{)/g)) {
      if (/\.(?:btn(?:-[\w-]+)?|icon-btn|input|select)(?![\w-])/.test(match[0])) {
        track('legacyStyles', css.slice(0, match.index + match[0].length).split('\n').length)
      }
    }
    continue
  }
  const ast = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
  const line = node => ast.getLineAndCharacterOfPosition(node.getStart()).line + 1
  const aliases = new Map()
  function visit(node) {
    if (ts.isImportSpecifier(node) && node.propertyName) aliases.set(node.name.text, node.propertyName.text)
    if (ts.isCallExpression(node) && /(^|\.)createElement$/.test(node.expression.getText()) &&
        node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && /^(button|input|select|textarea)$/.test(node.arguments[0].text)) {
      errors.push(file + ':' + line(node) + ' use a shared control instead of createElement')
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText()
      const name = aliases.get(tag) || tag.split('.').at(-1)
      const props = Object.fromEntries(node.attributes.properties.filter(ts.isJsxAttribute).map(prop =>
        [prop.name.getText(), prop.initializer ? ts.isStringLiteral(prop.initializer) ? prop.initializer.text : prop.initializer.getText() : 'true']))
      const classes = props.className || ''
      const named = props['aria-label'] || props['aria-labelledby']
      const fail = text => errors.push(file + ':' + line(node) + ' ' + text)
      if (name === 'EGButton') {
        totals.buttons++
        if (props.bare && props.bare !== '{false}') track('bare', line(node))
        if (legacyButton.test(classes)) track('legacyButtons', line(node))
        if (props.icon && ts.isJsxSelfClosingElement(node) && !named) fail('icon needs an accessible name')
        if (props.role === 'tab' && (!props['aria-selected'] || !props.tabIndex)) fail('tab needs selection and focus state')
      } else if (/^EG(?:Input|Textarea|Check|Radio|Switch|Select)$/.test(name)) {
        totals.fields++
        if (legacyField.test(classes)) track('legacyFields', line(node))
      } else if (/^(button|input|select|textarea)$/.test(name)) {
        track('native', line(node), name + '-' + (props.type ?? 'default'))
        if (props.type === 'range' && !named) fail('name the slider')
        if (props.type === 'file' && !props.hidden && props['aria-hidden'] !== 'true') fail('file picker needs a shared trigger')
        if (props.type === 'color' && !named && !props.id) fail('name the color picker')
      } else if (/^[a-z]/.test(tag) && !/^(a|label|summary)$/.test(name) &&
        (props.onClick || /^(button|checkbox|radio|switch|combobox)$/.test(props.role))) {
        track('custom', line(node), name + '-' + (props.role || 'click'))
        if (props.role === 'button' && (!named || !props.onKeyDown || !props.tabIndex)) fail('custom button needs name and keyboard access')
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
}
const report = { totals, counts, allSites, errors }
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify(totals))
assert.ok(totals.buttons && totals.fields, 'No renderer controls found')
assert.deepEqual(errors, [])

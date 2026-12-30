#!/usr/bin/env node
'use strict'

// 在项目根目录执行。保留静态调用点和来源位置，复合控件只列候选。
// 所有输出与本脚本同目录。--check 和 --self-test 均不写文件。
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const root = process.cwd()
const source = 'src/renderer/src'
const ds = 'design-system/'
const dir = path.join(root, source)
const nativeTags = ['button', 'input', 'select', 'textarea']
const primitives = new Set(['EGButton', 'EGInput', 'EGTextarea', 'EGSelect', 'EGCheck', 'EGRadio', 'EGSwitch'])
const flags = process.argv.slice(2)
if (flags.includes('--help')) {
  console.log('在项目根目录运行 node <脚本路径> [--check | --self-test]。默认更新同目录 JSON 和 CSV，--check 仅核对，--self-test 另做内存负例测试。')
  process.exit(0)
}
if (flags.some(f => !['--check', '--self-test'].includes(f))) {
  console.error('参数无效，请使用 --help。')
  process.exit(2)
}

const platform = [
  ['components/Composer.tsx', 'file', 'ref', 'fileInputRef', '附件文件选择'],
  ['components/InlineVisualization.tsx', 'range', 'value', 'variables[variable.id]', '可视化参数滑块'],
  ['components/settings/DesktopPreferences.tsx', 'range', 'value', 'draft.layout.sidebarWidth', '侧栏宽度'],
  ['components/settings/DesktopPreferences.tsx', 'range', 'value', 'draft.layout.workbenchSideWidth', '工具面板宽度'],
  ['components/settings/DesktopThemeSettings.tsx', 'color', 'value', 'resolved[key]', '主题取色'],
  ['components/settings/DesktopThemeSettings.tsx', 'file', 'ref', 'picker', '主题文件选择'],
  ['components/settings/TerminalPreferences.tsx', 'range', 'value', 'config.fontSize', '终端字号']
].map(([file, type, prop, binding, purpose]) => ({ file, tag: 'input', type, prop, binding, purpose }))

const rules = {
  click: ['键盘审阅', '核对 Escape、关闭按钮、焦点和事件冒泡，保留已有键盘路径。'],
  modal: ['EGModal', '核对顶层关闭、初始焦点、焦点恢复和嵌套关系。'],
  approval: ['EGApproval', '先核对真实请求、决定锁、拒绝与结算状态，保留现有权限边界。'],
  context: ['EGContextBar', '上下文计量需有可信分母，只有已用量时保留文字。'],
  notice: ['EGNotice', '核对提示等级、播报时机、重试和关闭入口。'],
  field: ['EGField', '核对标签和提示的关联，避免嵌套 label 或重复必填语义。'],
  badge: ['EGBadge', '核对计数、对比度和紧凑布局。'],
  tag: ['EGTag', '区分状态与可点击筛选，保留选中和键盘语义。'],
  card: ['EGCard', '仅考虑展示型容器，保留有专用焦点或选中行为的布局。'],
  tabs: ['页签组', '核对共享页签、方向键、焦点和面板关联。'],
  menu: ['菜单', '核对打开、选择、关闭和焦点回到触发器。'],
  oldButton: ['旧按钮样式', '对比移除 btn 或 btn-* 后的尺寸、颜色、焦点和禁用态。'],
  iconButton: ['旧图标样式', '核对 icon-btn 对尺寸与焦点的覆盖。'],
  bare: ['按钮宿主排版', '确认是否需要保留直接子元素、列表布局或选中态。'],
  oldField: ['旧输入样式', '对比 input、select 和块级类对高度、间距和焦点的覆盖。']
}
const slash = file => file.split(path.sep).join('/')
const pathKey = file => {
  const value = slash(path.resolve(file))
  return process.platform === 'win32' ? value.toLowerCase() : value
}
const pos = (sf, node) => {
  const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
  return { file: slash(path.relative(dir, sf.fileName)), line: line + 1, column: character + 1 }
}
const text = (sf, node) => node ? node.getText(sf).replace(/\s+/g, ' ').trim() : ''
const hash = data => createHash('sha256').update(data).digest('hex')
const counts = (list, select, keys = []) => {
  const result = Object.fromEntries(keys.map(k => [k, 0]))
  for (const item of list) {
    const key = select(item)
    result[key] = (result[key] || 0) + 1
  }
  return result
}

let ts
function filesUnder(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(folder, entry.name)
    if (entry.isDirectory()) return filesUnder(full)
    return entry.isFile() && /\.[cm]?[tj]sx?$/.test(entry.name) ? [full] : []
  })
}

function loadSources() {
  if (!fs.existsSync(path.join(dir, ds, 'index.ts'))) throw new Error('请从 EastGenesis 项目根目录执行。')
  ts = createRequire(path.join(root, 'package.json'))('typescript')
  const files = filesUnder(dir).sort()
  const options = {
    noEmit: true, noLib: true, types: [], allowJs: true, target: ts.ScriptTarget.Latest,
    jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler
  }
  const sources = new Map()
  const manifest = []
  for (const file of files) {
    const data = fs.readFileSync(file)
    const name = slash(path.relative(dir, file))
    manifest.push({ name, sha256: hash(data) })
    sources.set(pathKey(file), ts.createSourceFile(file, data.toString('utf8'), options.target, true))
  }
  // 只加载渲染器下的本地源码。用符号跟踪别名、命名空间和 re-export，排除同名本地组件。
  const host = ts.createCompilerHost(options)
  host.getSourceFile = file => sources.get(pathKey(file))
  host.fileExists = file => sources.has(pathKey(file))
  host.readFile = file => sources.get(pathKey(file))?.text
  host.resolveModuleNames = (names, from) => names.map(name =>
    name.startsWith('.') ? ts.resolveModuleName(name, from, options, host).resolvedModule : undefined)
  const program = ts.createProgram({ rootNames: files, options, host })
  const checker = program.getTypeChecker()
  const real = symbol => symbol && (symbol.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(symbol) : symbol
  const entry = sources.get(pathKey(path.join(dir, ds, 'index.ts')))
  const symbols = new Map()
  for (const item of checker.getExportsOfModule(checker.getSymbolAtLocation(entry))) {
    const resolved = real(item)
    if (/^EG[A-Z]/.test(item.name) && resolved?.declarations?.length && (resolved.flags & ts.SymbolFlags.Value)) {
      symbols.set(resolved, item.name)
    }
  }
  if (![...primitives].every(name => [...symbols.values()].includes(name))) throw new Error('公共组件导出解析失败，请检查 design-system/index.ts。')
  const component = tag => symbols.get(real(checker.getSymbolAtLocation(tag)))
  return { list: [...sources.values()], manifest, component, names: [...symbols.values()] }
}

function unbox(node) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node))) node = node.expression
  return node
}
function attrsOf(tag) {
  const attrs = new Map()
  let spread = false
  for (const prop of tag.attributes.properties) {
    if (ts.isJsxSpreadAttribute(prop)) { spread = true; continue }
    const value = prop.initializer
    attrs.set(prop.name.getText(), value && ts.isJsxExpression(value) ? unbox(value.expression) : value)
  }
  return { attrs, spread }
}
function literal(node) {
  if (node && ts.isStringLiteralLike(node)) return node.text
}
function mode(attrs, key) {
  if (!attrs.has(key)) return 'default'
  const value = attrs.get(key)
  if (!value || value.kind === ts.SyntaxKind.TrueKeyword) return key
  return value.kind === ts.SyntaxKind.FalseKeyword ? 'default' : 'dynamic'
}
// 仅枚举有限的静态表达式分支。不把 icon-btn、变量名或注释里的 btn 当成独立类名。
function variants(node) {
  const n = unbox(node)
  const unknown = ['<?>']
  if (!n) return ['']
  if (ts.isStringLiteralLike(n)) return [n.text]
  if (ts.isIdentifier(n) && n.text === 'undefined') return ['']
  if (n.kind === ts.SyntaxKind.NullKeyword || n.kind === ts.SyntaxKind.FalseKeyword) return ['']
  const join = (a, b) => a.length * b.length > 64 ? unknown : a.flatMap(x => b.map(y => x + y))
  if (ts.isConditionalExpression(n)) return [...new Set([...variants(n.whenTrue), ...variants(n.whenFalse)])].slice(0, 64)
  if (ts.isTemplateExpression(n)) return n.templateSpans.reduce((prev, span) =>
    join(prev, variants(span.expression)).map(x => x + span.literal.text), [n.head.text])
  if (ts.isBinaryExpression(n)) {
    if (n.operatorToken.kind === ts.SyntaxKind.PlusToken) return join(variants(n.left), variants(n.right))
    if (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return ['', ...variants(n.right)]
  }
  if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'trim') {
    return variants(n.expression.expression).map(x => x.trim())
  }
  return unknown
}
const tokens = n => [...new Set(variants(n).flatMap(s => s.split(/\s+/)).filter(x => x && !x.includes('<?>')))]

function nativeRecord(sf, node, tag, attrs, spread) {
  const type = literal(attrs.get('type')) ?? (attrs.has('type') ? 'dynamic' : '')
  const prop = ['ref', 'value'].find(key => attrs.has(key)) || ''
  return { ...pos(sf, node), tag, type, prop, binding: text(sf, attrs.get(prop)), spread }
}
function checkPlatform(entries, factories, exceptions = platform) {
  const expected = exceptions.map(item => ({ ...item, matches: [] }))
  const unexpected = []
  for (const item of entries) {
    const slot = !item.spread && expected.find(p => ['file', 'tag', 'type', 'prop', 'binding'].every(k => item[k] === p[k]))
    if (slot) slot.matches.push({ line: item.line, column: item.column })
    else unexpected.push(item)
  }
  const mismatch = expected.filter(x => x.matches.length !== 1)
  const ok = !unexpected.length && !mismatch.length && !factories.length
  return { ok, expected, unexpected, mismatch, factories }
}

function nativeFactory(sf, node, aliases) {
  if (!ts.isCallExpression(node)) return
  const callee = node.expression
  let name
  if (ts.isPropertyAccessExpression(callee)) name = callee.name.text
  if (ts.isIdentifier(callee)) name = aliases.get(callee.text) || callee.text
  if (!['createElement', 'createElementNS'].includes(name)) return
  const tag = literal(unbox(node.arguments[name === 'createElementNS' ? 1 : 0]))?.toLowerCase()
  if (nativeTags.includes(tag)) return { ...pos(sf, node), tag, via: text(sf, callee) }
}
function scanFile(sf, component) {
  const native = [], factories = [], calls = [], candidates = [], unknownNames = []
  const aliases = new Map()
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || literal(statement.moduleSpecifier) !== 'react') continue
    const bindings = statement.importClause?.namedBindings
    if (bindings && ts.isNamedImports(bindings)) {
      for (const elt of bindings.elements) if (elt.propertyName?.text === 'createElement') aliases.set(elt.name.text, 'createElement')
    }
  }
  function inspect(node) {
    const tag = node.tagName
    const written = text(sf, tag)
    const intrinsic = ts.isIdentifier(tag) && /^[a-z][a-zA-Z0-9]*$/.test(written)
    if (intrinsic && nativeTags.includes(written)) {
      const { attrs, spread } = attrsOf(node)
      native.push(nativeRecord(sf, node, written, attrs, spread))
      return
    }
    const eg = !intrinsic && component(tag)
    if (!intrinsic && !eg) {
      if (/(^|\.)EG[A-Z]/.test(written)) unknownNames.push({ ...pos(sf, node), written })
      return
    }
    const { attrs, spread } = attrsOf(node)
    const cls = attrs.get('className')
    const classes = tokens(cls)
    const role = tokens(attrs.get('role'))
    const classExpr = text(sf, cls)
    const matches = pattern => classes.some(c => pattern.test(c))
    const kinds = []
    let style = '', note = ''
    if (eg) {
      if (eg === 'EGButton' || eg === 'EGInput' || eg === 'EGCheck' || eg === 'EGRadio') {
        style = mode(attrs, 'bare')
      } else if (eg === 'EGSelect') style = mode(attrs, 'native')
      if (eg === 'EGButton' && style === 'default') style = 'full'
      if (eg === 'EGButton') {
        if (matches(/^btn(?:-|$)/)) kinds.push('oldButton')
        if (classes.includes('icon-btn')) kinds.push('iconButton')
        if (style === 'bare') kinds.push('bare')
      }
      if (['EGInput', 'EGSelect', 'EGTextarea', 'EGCheck', 'EGRadio'].includes(eg) && matches(/^(?:input|select)(?:-block)?$/)) kinds.push('oldField')
      calls.push({
        ...pos(sf, node), name: eg, written, style, ...spread && { spread },
        ...cls && { classExpr, classes, ...variants(cls).some(c => c.includes('<?>')) && { dynamicClass: true } }
      })
    } else {
      // 有自己 DOM 语义的节点、带地址的链接、摘要和关联标签不列作点击提示。
      const hasKey = ['onKeyDown', 'onKeyUp', 'onKeyPress', 'onKeyDownCapture', 'onKeyUpCapture', 'onKeyPressCapture'].some(k => attrs.has(k))
      const builtin = ['summary', 'label', 'option', 'details'].includes(written) || (['a', 'area'].includes(written) && attrs.has('href'))
      if (attrs.has('onClick') && !builtin && !hasKey) {
        kinds.push('click')
        if (text(sf, attrs.get('onClick')).includes('stopPropagation(')) note = '可能只阻止冒泡，确认该容器是否承担操作。'
        else if (matches(/(^|-)backdrop$/)) note = '遮罩点击关闭，检查 Esc 与显式关闭入口。'
        else if (classes.includes('session-card')) note = '会话行内含按钮，验证键盘触发冒泡后仅打开一次。'
      }
      if (written === 'dialog' || role.some(r => ['dialog', 'alertdialog'].includes(r)) || classes.includes('modal')) kinds.push('modal')
      if (classes.includes('permission-card') || matches(/(^|-)approval-card$/) || attrs.has('data-learning-approval-panel')) kinds.push('approval')
      if (classes.includes('status-item') && ts.isJsxElement(node.parent) &&
          node.parent.children.some(child => ts.isJsxExpression(child) && /\bcontextTokens\b/.test(text(sf, child)))) kinds.push('context')
      if (role.includes('alert') || classes.includes('notice')) kinds.push('notice')
      if (classes.includes('field-label') && (written === 'label' || written === 'legend')) kinds.push('field')
      if (matches(/(^|-)badge$/)) kinds.push('badge')
      if (matches(/(^|-)tag$/)) kinds.push('tag')
      if (matches(/(^|-)card$/) && !kinds.includes('approval')) kinds.push('card')
      if (role.includes('tablist')) kinds.push('tabs')
      if (role.includes('menu')) kinds.push('menu')
    }
    if (kinds.length) candidates.push({
      ...pos(sf, node), tag: written, ...eg && { component: eg }, style, kinds, role: role.join(' / '),
      classExpr, ...spread && { spread }, ...note && { note }
    })
  }
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) inspect(node)
    if (ts.isCallExpression(node)) {
      const item = nativeFactory(sf, node, aliases)
      if (item) factories.push(item)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { native, factories, calls, candidates, unknownNames }
}

function reportFor(sourceSet) {
  const { manifest, list, names, component } = sourceSet
  const business = manifest.filter(f => !f.name.startsWith(ds))
  const files = [], egCalls = [], native = [], factories = [], candidates = [], unknownNames = []
  for (const sf of list) {
    const file = slash(path.relative(dir, sf.fileName))
    if (sf.parseDiagnostics.length) {
      const d = sf.parseDiagnostics[0]
      throw new Error(file + ' 解析失败 ' + ts.flattenDiagnosticMessageText(d.messageText, ' '))
    }
    if (file.startsWith(ds)) continue
    const scan = scanFile(sf, component)
    egCalls.push(...scan.calls)
    native.push(...scan.native)
    factories.push(...scan.factories)
    candidates.push(...scan.candidates)
    unknownNames.push(...scan.unknownNames)
    files.push({ file, native: scan.native.length, calls: scan.calls.length,
      byComponent: counts(scan.calls, r => r.name), reviewRows: scan.candidates.length })
  }
  const gate = checkPlatform(native, factories)
  const components = Object.fromEntries(names.map(name => {
    const sites = egCalls.filter(call => call.name === name)
    return [name, { group: primitives.has(name) ? 'control' : 'composite', sites: sites.length,
      files: new Set(sites.map(x => x.file)).size, modes: counts(sites.filter(x => x.style), x => x.style) }]
  }))
  const buttons = egCalls.filter(row => row.name === 'EGButton')
  const legacy = (b, pattern) => !!b.classes?.some(c => pattern.test(c))
  const matrix = {}
  for (const style of ['full', 'bare', 'dynamic', 'all']) {
    const kept = buttons.filter(x => style === 'all' || x.style === style)
    const exact = kept.filter(b => legacy(b, /^btn$/)).length
    const prefixed = kept.filter(b => legacy(b, /^btn-/)).length
    const both = kept.filter(b => legacy(b, /^btn$/) && legacy(b, /^btn-/)).length
    const family = exact + prefixed - both
    matrix[style] = { total: kept.length, exactBtn: exact, prefixedBtn: prefixed,
      both, onlyExact: exact - both, onlyPrefixed: prefixed - both, family, neither: kept.length - family,
      iconBtn: kept.filter(b => legacy(b, /^icon-btn$/)).length,
      spread: kept.filter(b => b.spread).length, dynamicClass: kept.filter(b => b.dynamicClass).length }
  }
  const direct = files.filter(row => row.calls > 0)
  const unusedComposites = names.filter(name => !primitives.has(name) && !components[name].sites)
  const categories = Object.fromEntries(Object.entries(rules).map(([kind, [label, advice]]) =>
    [kind, { label, rows: candidates.filter(row => row.kinds.includes(kind)).length, advice }]))
  const summary = {
    passed: gate.ok,
    sourceFiles: counts(business, f => path.extname(f.name)),
    directConsumerFiles: direct.length,
    egSites: egCalls.length,
    controlSites: egCalls.filter(row => primitives.has(row.name)).length,
    compositeSites: egCalls.filter(row => !primitives.has(row.name)).length,
    components, unusedComposites, buttons: matrix,
    nativeSites: native.length, nativeFiles: files.filter(row => row.native).length,
    byNativeTag: counts(native, x => x.tag, nativeTags), inputTypes: counts(native.filter(x => x.tag === 'input'), x => x.type),
    nativeFactories: factories.length, candidateRows: candidates.length,
    candidateFiles: files.filter(row => row.reviewRows).length,
    clickReview: categories.click.rows, unresolvedEGNames: unknownNames.length
  }
  assert.equal(files.length, business.length)
  assert.ok(egCalls.length > 0, '未解析到 EG 组件，检查源码目录和模块解析。')
  assert.equal(matrix.all.total, matrix.full.total + matrix.bare.total + matrix.dynamic.total)
  assert.equal(matrix.all.family, categories.oldButton.rows)
  assert.equal(summary.egSites, summary.controlSites + summary.compositeSites)
  return {
    summary, gate, scope: {
      base: source, excluded: ds, lineAndColumn: '1-based', typescript: ts.version,
      scriptSHA256: hash(fs.readFileSync(__filename)), manifestSHA256: hash(JSON.stringify(manifest)),
      meaning: '以直接调用公共组件的 JSX 起始节点为单位。位置相对 base。候选可同时命中多个分类，不作为缺陷判定。'
    },
    directConsumers: direct.map(x => x.file), native, categories, candidates, egCalls,
    unidentifiedEGTags: unknownNames, files, manifest
  }
}

function csvFor(report) {
  const encode = cell => {
    const s = String(cell ?? '').replace(/[\r\n]+/g, ' ')
    return '"' + (/^\s*[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"'
  }
  const labels = { bare: '宿主排版', full: '完整样式', native: '原生事件', default: '默认', dynamic: '动态' }
  const rows = [['审阅类别', '文件（相对项目根）', '行', '列', '源码标签', 'EG 模式', '角色', 'className 表达式', '复查建议', '含属性展开']]
  const ordered = [...report.candidates].sort((a, b) => Object.keys(rules).indexOf(a.kinds[0]) - Object.keys(rules).indexOf(b.kinds[0]))
  for (const item of ordered) rows.push([
    item.kinds.map(k => rules[k][0]).join(' / '), source + '/' + item.file, item.line, item.column,
    item.tag, labels[item.style] || '', item.role, item.classExpr,
    item.kinds.map(k => k === 'click' && item.note ? item.note : rules[k][1]).join(' '), item.spread ? '是' : ''
  ])
  return '\uFEFF' + rows.map(r => r.map(encode).join(',')).join('\r\n') + '\r\n'
}

function selfTest(report, sourceSet) {
  let tested = 0
  const expect = (entries, factories, expected) => {
    assert.equal(checkPlatform(entries, factories).ok, expected)
    tested++
  }
  const sample = platform.map((item, i) => ({ ...item, line: i + 1, column: 1, spread: false }))
  expect(sample, [], true)
  expect(sample.slice(1), [], false)
  expect([...sample, sample[0]], [], false)
  for (const change of [{ file: 'components/Other.tsx' }, { type: 'range' }, { binding: 'otherRef' }, { spread: true }]) {
    expect([{ ...sample[0], ...change }, ...sample.slice(1)], [], false)
  }
  const fragment = code => scanFile(ts.createSourceFile(path.join(dir, 'in-memory.tsx'), code, ts.ScriptTarget.Latest, true), () => undefined)
  for (const code of ['<button />', '<input type="file" />', '<input type="text" />', '<select/>', '<textarea/>',
    "React.createElement('button')", "document.createElement('input')", "document.createElementNS('html','select')",
    "import { createElement as h } from 'react'; h('textarea')"]) {
    const scan = fragment(code)
    expect([...sample, ...scan.native], scan.factories, false)
  }
  const probe = fragment('const x = <><EGButton onClick={noop}/><Card onClick={noop}/><a href="/" onClick={noop}/><label onClick={noop}/><summary onClick={noop}/><div onClick={noop} onKeyDown={noop}/><div onClick={noop}/></>')
  assert.equal(probe.native.length, 0)
  assert.equal(probe.candidates.length, 1)
  assert.deepEqual(probe.candidates[0].kinds, ['click'])
  assert.equal(report.summary.egSites, report.files.reduce((n, f) => n + f.calls, 0))
  assert.equal(sourceSet.names.length, Object.keys(report.summary.components).length)
  console.log('内存自测通过，已检查 ' + tested + ' 个原生控件案例，以及点击线索与组件计数。')
}
try {
  const set = loadSources()
  const report = reportFor(set)
  if (flags.includes('--self-test')) selfTest(report, set)
  if (!flags.length) {
    fs.writeFileSync(path.join(__dirname, 'adoption.json'), JSON.stringify(report, null, 2) + '\n')
    fs.writeFileSync(path.join(__dirname, '残余复合组件与样式候选.csv'), csvFor(report))
  }
  const s = report.summary
  console.log('直接消费 EG 的业务文件 ' + s.directConsumerFiles + '，基础控件 ' + s.controlSites + '，复合组件 ' + s.compositeSites + '。')
  console.log('EGButton ' + s.buttons.all.total + '，完整样式 ' + s.buttons.full.total + '，bare ' + s.buttons.bare.total + '，动态 ' + s.buttons.dynamic.total + '。')
  console.log('旧类名 btn ' + s.buttons.all.exactBtn + '，btn 或 btn-* ' + s.buttons.all.family + '，点击线索 ' + s.clickReview + '。')
  console.log('原生 JSX ' + s.nativeSites + '，额外工厂调用 ' + s.nativeFactories + '，平台例外核对' + (s.passed ? '通过。' : '失败。'))
  if (!s.passed) {
    console.error(JSON.stringify({ unexpected: report.gate.unexpected, mismatch: report.gate.mismatch, factories: report.gate.factories }, null, 2))
    process.exitCode = 1
  }
} catch (error) {
  console.error('核对未能完成。' + error.message)
  process.exitCode = 2
}

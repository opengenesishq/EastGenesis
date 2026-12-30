#!/usr/bin/env node
'use strict'

// 仅在项目根目录运行。静态调用点、可枚举图标与相关样式候选。符号跟踪沿用第三批 adoption.cjs。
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


const postcss = createRequire(path.join(root,'package.json'))('postcss')
const out = (name,body) => fs.writeFileSync(path.join(__dirname,name),body)
const csv = (name,rows) => out(name,'\ufeff'+rows.map(r=>r.map(v=>'"'+String(v??'').replace(/^[+=@-]/,"'$&").replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n')
const {list,component} = loadSources()
const buttons=[],library=[],styles=[]
const glyph = v => (v||'').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).trim()
const opening = node => ts.isJsxSelfClosingElement(node)||ts.isJsxOpeningElement(node)
function each(sf) {
 const file=slash(path.relative(dir,sf.fileName))
 const icons=new Map()
 for(const statement of sf.statements){
   if(!ts.isImportDeclaration(statement)||literal(statement.moduleSpecifier)!=='lucide-react')continue
   for(const item of statement.importClause?.namedBindings?.elements||[])icons.set(item.name.text,item.propertyName?.text||item.name.text)
 }
 const val=(attrs,key)=>literal(attrs.get(key))??text(sf,attrs.get(key))
 function visit(n) {
   if(opening(n)&&component(n.tagName)==='EGButton') {
     const {attrs,spread}=attrsOf(n)
     const cls=attrs.get('className'),classes=tokens(cls),host=ts.isJsxOpeningElement(n)?n.parent:n
     const get=k=>val(attrs,k)
     const art=[],labels=[],symbols=new Set()
     function inside(m){
       if(m!==host&&ts.isJsxElement(m)&&component(m.openingElement.tagName)==='EGButton')return
       if(ts.isJsxText(m)||(ts.isStringLiteralLike(m)&&ts.isJsxExpression(m.parent))){
         const v=glyph(m.text)
         if(/^[×✕✖✗∙•+−–…⋯←→↻↺▾▸▴▶◀↑↓⌄⌃✎★☆⌕✚⚙✓⟳⨯]+$/u.test(v))symbols.add(v)
         else if(v)labels.push(v.slice(0,64))
       }
       if(opening(m)){
         const tag=text(sf,m.tagName), a=attrsOf(m).attrs
         const name=icons.get(tag)
         const sz=val(a,'size')||val(a,'width'),sw=val(a,'strokeWidth')
         if(name||tag==='svg'||tag==='HeaderIcon'||tag==='DisclosureChevron'||tag==='Icon'||tag==='LucideIcon') {
           const common={HeaderIcon:['16','1.8'],DisclosureChevron:['14','1.9']}[tag]
           art.push({name:name||tag,size:common?.[0]||sz||'未传',stroke:common?.[1]||sw||'未传',line:pos(sf,m).line})
         }
       }
       ts.forEachChild(m,inside)
     }
     if(attrs.get('icon'))inside(attrs.get('icon'))
     for(const child of host.children||[]) inside(child)
     const clues=[...new Set([...labels,...[...text(sf,host).matchAll(/\bt\(['"]([\w.-]+)['"]/g)].map(x=>x[1])])].slice(0,5).join(' / ')
     const modeName=mode(attrs,'bare')
     const style=modeName==='default'?'full':modeName
     ;(file.startsWith(ds)?library:buttons).push({...pos(sf,n),style,variant:get('variant'),size:get('size'),label:(get('aria-label')||get('title')||clues).slice(0,160),classes,classExpr:text(sf,cls),dynamic:variants(cls).some(s=>s.includes('<?>')),legacy:classes.some(x=>/^btn(?:-|$)/.test(x)),oldIcon:classes.includes('icon-btn'),spread,inline:get('style'),iconProp:attrs.has('icon'),art,glyph:[...symbols].join(' '),loading:attrs.has('loading')})
   }
   ts.forEachChild(n,visit)
 }
 visit(sf)
}
for(const sf of list)if(/\.[tj]sx$/.test(sf.fileName))each(sf)
const mapArt=r=>r.art.map(v=>v.name+' '+v.size+' / '+v.stroke).join(' | ')
const matrix=buttons.map(r=>[r.file,r.line,r.column,r.style,r.label,r.variant,r.size,r.classExpr,r.legacy?'是':'',r.oldIcon?'是':'',r.iconProp?'是':'',mapArt(r),r.glyph,r.inline,r.dynamic?'是':'',r.spread?'是':'',r.loading?'是':''])
csv('buttons.csv',[['文件（相对 src/renderer/src）','行','列','外壳','文案或翻译键线索','变体声明','尺寸声明','className 表达式','含 btn 或 btn-*','含 icon-btn','传入 icon 属性','图标声明 尺寸 / 描边（非最终值）','字符候选','行内样式','动态类未穷尽','展开属性','传入 loading'],...matrix])
const index=new Map()
for(const r of buttons)for(const c of r.classes)index.set(c,1+(index.get(c)||0))
const files=fs.readdirSync(dir,{recursive:true}).filter(f=>f.endsWith('.css')).map(slash).sort()
for(const file of files){
 const css=postcss.parse(fs.readFileSync(path.join(dir,file),'utf8'),{from:file})
 css.walkRules(rule=>{
   const decl=rule.nodes.filter(n=>n.type==='decl'&&/^(?:width|height|max-|min-|padding|margin|border|gap|display|background|stroke|outline|box-shadow|font|line-height|opacity|cursor|transform|color|fill|transition|animation|flex|overflow)/.test(n.prop))
   if(!decl.length)return
   for(const sel of rule.selectors){
     const names=[...sel.matchAll(/\.([\w-]+)/g)].map(m=>m[1]).filter(n=>index.has(n)||n.startsWith('eg-btn'))
     const indirect=/\.(provider-webdav-head|provider-webdav-preview-head|retention-toolbar)\s+span\b/.test(sel)
     if(!names.length&&!indirect&&!/(^|[\s>+~,])(button\b|\[role=.?button)/.test(sel))continue
     const ctx=[]
     for(let p=rule.parent;p;p=p.parent)if(p.type==='atrule')ctx.unshift('@'+p.name+' '+p.params)
     styles.push([file,rule.source.start.line,ctx.join(' '),sel,[...new Set(names)].join(' '),decl.map(d=>d.prop+': '+d.value+(d.important?' !important':'')).join('; ')])
   }
 })
}
csv('styles.csv',[['文件（相对 src/renderer/src）','行','条件','候选选择器（未判定命中和层叠）','相关类名','样式声明'],...styles])
const mixed={}
for(const b of buttons)for(const a of b.art){
 const sizes=mixed[a.name]??={}
 const k=a.size+'/'+a.stroke
 sizes[k]=(sizes[k]||0)+1
}
const summary={sites:buttons.length,sourceFiles:new Set(buttons.map(r=>r.file)).size,mode:counts(buttons,r=>r.style),legacy:counts(buttons.filter(r=>r.legacy),r=>r.style),btn:index.get('btn'),iconBtn:index.get('icon-btn'),dynamic:buttons.filter(r=>r.dynamic).length,spread:buttons.filter(r=>r.spread).length,iconProp:buttons.filter(r=>r.iconProp).length,iconDirect:buttons.filter(r=>r.art.length).length,inline:buttons.filter(r=>r.inline).length,glyph:buttons.filter(r=>r.glyph).length,cssFiles:files.length,styleCandidates:styles.length,libraryExcluded:library.length,mixed:Object.fromEntries(Object.entries(mixed).filter(([,v])=>Object.keys(v).length>1))}
if(process.argv[2]){
 const prev=JSON.parse(fs.readFileSync(process.argv[2],'utf8')).egCalls.filter(r=>r.name==='EGButton')
 const keys=arr=>arr.map(r=>[r.file,r.line,r.column,r.style,(r.classes||[]).join(' ')].join('|')).sort()
 assert.deepEqual(keys(prev),keys(buttons))
 console.log('与组件接入审查逐点匹配')
}
out('inventory.json',JSON.stringify({summary,buttons,library},null,2)+'\n')
out('summary.json',JSON.stringify(summary,null,2)+'\n')
console.log(summary,buttons.filter(b=>b.glyph).map(b=>[b.file,b.line,b.glyph]))

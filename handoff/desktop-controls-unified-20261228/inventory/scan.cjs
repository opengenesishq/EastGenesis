// 仅解析 TS/TSX/CSS 文本，不执行仓库代码，不改源码，不启动应用。
// node scan.cjs PROJECT_ROOT EMPTY_OUTPUT_DIRECTORY [DEPENDENCIES_ROOT]
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {createRequire} = require('node:module')
const {createHash} = require('node:crypto')
const assert = require('node:assert/strict')
const [baseArg, destArg, depsArg] = process.argv.slice(2)
if (!baseArg || !destArg) throw new Error('node scan.cjs PROJECT_ROOT EMPTY_OUTPUT_DIRECTORY [DEPENDENCIES_ROOT]')
const project = path.resolve(baseArg)
const dest = path.resolve(destArg)
const base = path.join(project,'src','renderer','src')
const req = createRequire(path.join(path.resolve(depsArg||project),'package.json'))
const ts = req('typescript')
const postcss = req('postcss')
const hash = text => createHash('sha256').update(text).digest('hex')
const resolveFromRoot = file => path.relative(base,file).replace(/\\/g,'/')
if (!fs.existsSync(base)) throw new Error('找不到 src/renderer/src')
if (dest === base || dest.startsWith(base + path.sep)) throw new Error('输出目录须位于渲染器源码以外')
if (fs.existsSync(dest) && fs.readdirSync(dest).length) throw new Error('为保留历史证据，请使用新的空输出目录')
const collect = dir => fs.readdirSync(dir,{withFileTypes:true}).flatMap(ent=>ent.isDirectory()?collect(path.join(dir,ent.name)):ent.isFile()?[path.join(dir,ent.name)]:[])
const sources = collect(base).map(resolveFromRoot).filter(f=>/\.(?:tsx?|css)$/.test(f)).sort()
const read = file => fs.readFileSync(file,'utf8').replace(/^\ufeff/,'')
const json = data => JSON.stringify(data,null,2)+'\n'
const clean = str => String(str??'').replace(/\s+/g,' ').trim()
const quoted = str => {
  let value=clean(str)
  if (/^[=+\-@]/.test(value)) value="'"+value
  return '"'+value.replace(/"/g,'""')+'"'
}
const csv = rows => '\ufeff'+rows.map(row=>row.map(quoted).join(',')).join('\r\n')+'\r\n'
const stats = (rows,key) => {
  const result={}
  for (const row of rows) {const k=key(row) || '无';result[k]=(result[k]||0)+1}
  return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b, 'en-US')))
}
const literal = str => typeof str==='string'&&/^(['"])[^"]*\1$/.test(str)?str.slice(1,-1):str
const findFn = (node,sf) => {
  for(let p=node.parent;p;p=p.parent) {
    if ((ts.isFunctionDeclaration(p)||ts.isMethodDeclaration(p)||ts.isVariableDeclaration(p)||ts.isFunctionExpression(p)) && p.name) return p.name.getText(sf)
  }
  return ''
}
function props(n,sf){
  const out={}
  for (const a of n.attributes.properties){
    if(ts.isJsxSpreadAttribute(a)) {out.spread = true;continue}
    const name=a.name.getText(sf)
    const v=a.initializer
    out[name]=v?literal(clean(v.getText(sf))):'true'
  }
  return out
}
function hostNames(n,sf) {
  const items=[]
  for(let parent=ts.isJsxOpeningElement(n)?n.parent.parent:n.parent; parent; parent=parent.parent) {
    if(ts.isJsxElement(parent)){
      const open=parent.openingElement
      const p=props(open,sf)
      items.push({tag:open.tagName.getText(sf),cls:p.className,role:p.role,group:p.group,htmlFor:p.htmlFor})
    }
  }
  return items
}
const isTrue = v => v === 'true' || v === '{true}'
function mode(tag,p) {
  if (p.bare !== undefined && p.bare !== '{false}') return isTrue(p.bare)?'bare':'动态 bare'
  if (p.native !== undefined && p.native !== '{false}') return isTrue(p.native)?'native':'动态 native'
  if (tag==='EGButton') return 'standard'
  if (tag==='EGInput') return 'wrapper'
  if (tag==='EGSelect') return 'typed'
  if (tag==='EGCheck'||tag==='EGRadio') return 'label'
  return tag==='input'?p.type || 'text':''
}
function directTokens(node,sf){
  const a=node.attributes.properties.find(p=>ts.isJsxAttribute(p)&&p.name.getText(sf)==='className')
  if(!a||!a.initializer)return []
  const tokens=new Set()
  function take(s) { for(const part of String(s).split(/\s+/).filter(Boolean)) if(/^[A-Za-z_][\w-]*$/.test(part))tokens.add(part) }
  function scan(v) {
    if(!v)return
    if(ts.isJsxExpression(v)||ts.isParenthesizedExpression(v))return scan(v.expression)
    if(ts.isStringLiteral(v)||ts.isNoSubstitutionTemplateLiteral(v))return take(v.text)
    if(ts.isTemplateExpression(v)) {
      take(v.head.text.replace(/\S*$/,''))
      for(let i=0;i<v.templateSpans.length;i++){
        const s=v.templateSpans[i];scan(s.expression)
        const t=s.literal.text.replace(/^\S*/,'')
        take(i===v.templateSpans.length-1?t:t.replace(/\S*$/,''))
      }
    } else if (ts.isConditionalExpression(v)) {scan(v.whenTrue);scan(v.whenFalse)}
    else if(ts.isBinaryExpression(v)&&v.operatorToken.kind===ts.SyntaxKind.AmpersandAmpersandToken)scan(v.right)
    else if (ts.isCallExpression(v)&&/^(cx|clsx|classNames)$/.test(v.expression.getText(sf)))v.arguments.forEach(scan)
    else if(ts.isArrayLiteralExpression(v))v.elements.forEach(scan)
  }
  scan(a.initializer)
  return [...tokens]
}
const nameCheck = (tag,p,parents,labels) => {
  if (p['aria-label'] || p['aria-labelledby'])return '显式 aria'
  if (p.label&&/EG(Check|Radio)/.test(tag))return '组件 label'
  if (parents.some(row=>row.tag==='label'&&(!row.htmlFor||row.htmlFor===p.id)))return '外层 label'
  if (p.id && labels.has(p.id))return '同文件 htmlFor'
  if (parents.some(row=>row.tag==='PreferenceRow'&&!row.group))return 'PreferenceRow'
  if (p.hidden||p.type==='file')return '隐藏文件选择器，检查代理'
  if (p.spread)return '检查展开属性'
  return '复查宿主命名'
}
const nativeTags = new Set('button input select textarea summary details label option optgroup a form dialog progress meter fieldset legend'.split(' '))
const fieldTags = new Set('EGInput EGSelect EGTextarea EGCheck EGRadio EGSwitch input textarea select'.split(' '))
const controlTags = new Set([...nativeTags,'DisclosureSummary','DisclosureChevron','PanelToggle','PanelTabs','ComposerMenu','PanelHeader','PanelBack','PanelClose','PanelRefresh'])
const sha={}, visits=[],actualCss=[],custom=[],dynamic=[],aliases=[],byScope={},sourceCounts={}
for(const file of sources){
  const bytes=fs.readFileSync(path.join(base,file));sha['src/renderer/src/'+file]=hash(bytes)
  const source=bytes.toString('utf8')
  const scope=!file.startsWith('design-system/')?'product':file.startsWith('design-system/components/')||file==='design-system/index.ts'?'library':file==='design-system/ComponentShowcase.tsx'||file==='design-system/showcase-mount.tsx'||file==='design-system/ShowcaseLayer.tsx'?'showcase':'library'
  sourceCounts[scope]??={tsx:0,ts:0,css:0}
  sourceCounts[scope][file.split('.').pop()]++
  if(file.endsWith('.css')){
    const doc=postcss.parse(source,{from:file})
    const klass=/\.(?:input|select|btn|icon-btn|eg-(?:btn|input|select|textarea|switch|check|radio))(?=$|[^\w-])|\beg-(?:btn|input|select|check|radio)-native\b|(?:^|[\s>+~:(,])(?:button|input|select|textarea|summary)(?=$|[^\w-])/
    const looks=/^(?:appearance|accent-color|background(?:-color)?|color|border(?:-(?:color|style|width|radius))?|border-(?:inline|block|top|right|bottom|left).+|font(?:-(?:size|family|weight))?|outline(?:-(?:color|offset|width|style))?|box-shadow|text-shadow|padding(?:-.+)?|line-height|(?:min-|max-)?height|opacity|cursor|transition|transform)$/
    doc.walkRules(rule=>{
      if(!klass.test(rule.selector))return
      const props=rule.nodes.filter(x=>x.type==='decl'&&looks.test(x.prop))
      const key=rule.parent.type==='atrule'?'@'+rule.parent.name+' '+rule.parent.params:''
      actualCss.push({scope,file,line:rule.source.start.line,selector:clean(rule.selector),query:key,appearance:props.map(x=>x.prop+'='+clean(x.value)).join(' | '),important:props.some(p=>p.important),oldTokens:/\.(?:input|select|btn|icon-btn)(?=$|[^\w-])/.test(rule.selector)})
    })
    continue
  }
  const sf = ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,file.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS)
  assert.equal(sf.parseDiagnostics.length,0,file+' 语法错误')
  const labels=new Set()
  const map=new Map()
  function gather(node){
    if(ts.isImportSpecifier(node)&&node.propertyName&&/^EG[A-Z]/.test(node.propertyName.text)){
      map.set(node.name.text,node.propertyName.text)
      aliases.push({file,local:node.name.text,original:node.propertyName.text})
    }
    if(ts.isJsxOpeningElement(node)&&node.tagName.getText(sf)==='label'){
      const label=props(node,sf).htmlFor;if(label)labels.add(label)
    }
    ts.forEachChild(node,gather)
  }
  gather(sf)
  function visit(n) {
    if(ts.isCallExpression(n)&&/(^|\.)createElement$/.test(n.expression.getText(sf))){
      const line=sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1
      dynamic.push({scope,file,line,arg:clean(n.arguments[0]?.getText(sf)).slice(0,70)})
    }
    if(ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n)){
      const raw=n.tagName.getText(sf)
      const tag=map.get(raw)||raw.replace(/^[\w.]+\.(?=EG[A-Z])/,'')
      const pos=sf.getLineAndCharacterOfPosition(n.getStart(sf));const line=pos.line+1,col=pos.character+1
      const site=file+':'+line+':'+col
      const p=props(n,sf)
      const cls=p.className||''
      byScope[scope]??={};byScope[scope][tag]=(byScope[scope][tag]||0)+1
      if(controlTags.has(tag)||/^EG[A-Z]/.test(tag)||p.role==='tablist'){
        const parents=hostNames(n,sf)
        const host=parents.slice(0,2).map(h=>h.tag+(h.role?'['+h.role+']':'')+(h.cls?' '+h.cls.slice(0,74):'')).join(' / ')
        const body=ts.isJsxOpeningElement(n)?n.parent:n
        const anchor=hash([file,findFn(n,sf),clean(body.getText(sf))].join('\n'))
        const aria=Object.fromEntries(Object.entries(p).filter(([k])=>/^aria-/.test(k)))
        const keys=Object.keys(p).filter(k=>/^on[A-Z]/.test(k))
        const data=Object.keys(p).filter(k=>/^data-/.test(k))
        const binding=fieldTags.has(tag)?nameCheck(tag,p,parents,labels):undefined
        visits.push({scope,file,line,col,site,fn:findFn(n,sf),anchor,tag,mode:mode(tag,p),variant:p.variant,cls,tokens:directTokens(n,sf),host,role:p.role,tabIndex:p.tabIndex,aria,keys,data,disabled:p.disabled||p['aria-disabled'],loading:p.loading,type:p.type,readOnly:p.readOnly,spread:!!p.spread,binding,icon:!!p.icon,directChildren:ts.isJsxOpeningElement(n)?n.parent.children.filter(c=>!ts.isJsxText(c)||!!c.text.trim()).length:0})
      }
      if(scope==='product'&&/^[a-z]/.test(tag)&&!nativeTags.has(tag)&&(p.onClick||p.role==='button'||p.role==='tab')){
        custom.push({site,tag,role:p.role,cls,ariaName:!!(p['aria-label']||p['aria-labelledby']),tabIndex:p.tabIndex,keys:Object.keys(p).filter(k=>/^on[A-Z]/.test(k))})
      }
    }
    ts.forEachChild(n,visit)
  }
  visit(sf)
}
const business=visits.filter(row=>row.scope==='product')
const eg=business.filter(row=>/^EG[A-Z]/.test(row.tag))
const buttons=business.filter(row=>row.tag==='EGButton')
const bare=buttons.filter(r=>r.mode==='bare')
const fields=business.filter(row=>fieldTags.has(row.tag))
const tabs=business.filter(row=>row.role==='tab')
const hosts=business.filter(row=>row.role==='tablist')
const plain=business.filter(row=>['input','button','textarea','select'].includes(row.tag))
const roleKey=r=>r.tag+(r.mode?' '+r.mode:'')
const hasLegacy=r=>r.tokens.filter(t=>['btn','icon-btn','input','select'].includes(t)).length>0
const oldAttr=Object.fromEntries(['btn','icon-btn','input','select','input-block','select-block'].map(t=>[t,stats(business.filter(r=>r.tokens.includes(t)),roleKey)]))
const nameCandidate=fields.filter(r=>r.binding==='复查宿主命名'||r.binding==='检查展开属性')
const keyed=tabs.filter(r=>r.tabIndex!==undefined&&r.keys.includes('onKeyDown'))
const actionIcons=buttons.filter(r=>r.icon&&r.directChildren===0)
const marker=path.join(__dirname,'reviewed.json')
const reviews=fs.existsSync(marker)?JSON.parse(read(marker)):[]
const dict=new Map(reviews.map(r=>[r.anchor,r]))
assert.equal(dict.size,reviews.length,'人工清单有重复锚点')
const siteCounts=stats(bare,r=>r.anchor)
const annotated=bare.map(r=>{
  const review=siteCounts[r.anchor]===1?dict.get(r.anchor):null
  return {...r,review:review||{code:'待审',tier:'变更待审',group:'未归类',label:'',decision:'新增、源码或函数发生变化，需要人工复查',test:''}}
})
const found=new Set(annotated.filter(r=>r.review.code!=='待审').map(r=>r.anchor))
const unmatched=reviews.filter(r=>!found.has(r.anchor))
const summary={
  sourceRoot:'src/renderer/src',typescript:ts.version,postcss:postcss().version,sourceCounts,sourceHash:hash(json(sha)),
  usageByScope:Object.fromEntries(Object.entries(byScope).map(([s,counts])=>[s,Object.fromEntries(Object.entries(counts).filter(([k])=>/^EG[A-Z]/.test(k)||controlTags.has(k)).sort())])),
  business:{
    buttonModes:stats(buttons,r=>r.mode),variants:stats(buttons.filter(r=>r.mode==='standard'),r=>r.variant?.startsWith('{')?'动态':r.variant||'默认'),
    iconsOnly:actionIcons.length,iconsWithoutExplicitLabel:actionIcons.filter(r=>!r.aria['aria-label']&&!r.aria['aria-labelledby']).map(r=>r.site),
    productEG:stats(eg,roleKey),fields:stats(fields,roleKey),fieldNameEvidence:stats(fields,r=>r.binding),nameCandidates:stats(nameCandidate,roleKey),native:stats(plain,roleKey),controlSites:buttons.length+fields.length+plain.filter(r=>r.tag==='button').length,
    literalTokens:oldAttr,legacyClassButtonSites:buttons.filter(hasLegacy).length,legacyClassFieldSites:fields.filter(hasLegacy).length,
    bare:{count:bare.length,reviewed:found.size,tiers:stats(annotated,r=>r.review.tier),groups:stats(annotated,r=>r.review.group),staleReview:unmatched.map(r=>r.code),unreviewed:annotated.filter(r=>r.review.code==='待审').map(r=>r.site)},
    tabs:{hostCount:hosts.length,withoutDirectHostName:hosts.filter(r=>!r.aria['aria-label']&&!r.aria['aria-labelledby']).map(r=>r.site),count:tabs.length,explicitKeydownAndTabIndex:keyed.map(r=>r.site),noExplicitPair:tabs.filter(r=>!keyed.includes(r)).map(r=>r.site),explicitControls:tabs.filter(r=>r.aria['aria-controls']).map(r=>r.site)},
    nonButtonClickSites:stats(custom,r=>r.tag),nonButtonRoleButton:custom.filter(r=>r.role==='button').map(r=>r.site),
    cssHints:{productSelectors:actualCss.filter(r=>r.scope==='product').length,productVisualDeclarations:actualCss.filter(r=>r.scope==='product'&&r.appearance).length,legacyLiteralVisualSelectors:actualCss.filter(r=>r.scope==='product'&&r.appearance&&r.oldTokens).length}
  },
  aliases,dynamic,assertions:['TS/TSX 语法解析','重复位置检查','复核锚点唯一','按钮和表单模式加总','清单行数与实扫关联','全部直接调用点按范围隔离']
}
assert.equal(new Set(visits.map(r=>r.site)).size,visits.length,'重复调用点')
assert.equal(Object.values(summary.business.buttonModes).reduce((x,y)=>x+y,0),buttons.length)
assert.equal(Object.values(summary.business.fields).reduce((x,y)=>x+y,0),fields.length)
assert.equal(summary.business.bare.reviewed+summary.business.bare.unreviewed.length,bare.length)
assert.equal(summary.business.bare.reviewed+unmatched.length,reviews.length)
const exportRows=[
 ['控件及角色','模式','位置（相对 src/renderer/src）','声明','宿主','直接类名','显式类词','标签角色','键盘索引','交互事件','ARIA 属性','禁用条件','加载条件','命名证据','脚本定位属性','展开属性'],
 ...business.map(r=>[r.tag,r.mode,r.site,r.fn,r.host,r.cls,r.tokens.join(' '),r.role,r.tabIndex,r.keys.join(' '),Object.keys(r.aria).join(' '),r.disabled,r.loading,r.binding,r.data.join(' '),r.spread?'是':''])
]
const bareRows=[
 ['编号','优先与策略','家族','用途','位置（相对 src/renderer/src）','组件或变量','直接宿主','当前样式类','角色','键盘索引','触发方式','显式属性','禁用条件','定位属性','处理建议','验证重点','语义锚点'],
 ...annotated.map(r=>[r.review.code,r.review.tier,r.review.group,r.review.label,r.site,r.fn,r.host,r.cls,r.role,r.tabIndex,r.keys.join(' '),Object.keys(r.aria).join(' '),r.disabled,r.data.join(' '),r.review.decision,r.review.test,r.anchor])
]
const fieldRows=[
 ['控件','模式','位置（相对 src/renderer/src）','组件或变量','宿主','直接类名','原生类型','可访问名称线索','事件','禁用条件','只读条件','ARIA 属性','旧样式类词'],
 ...fields.map(r=>[r.tag,r.mode,r.site,r.fn,r.host,r.cls,r.type,r.binding,r.keys.join(' '),r.disabled,r.readOnly,Object.keys(r.aria).join(' '),r.tokens.filter(t=>['input','select','input-block','select-block'].includes(t)).join(' ')])
]
const cssRows=[
 ['范围','位置（相对 src/renderer/src）','条件','选择器','外观或尺寸相关声明','含 important','含旧类词'],
 ...actualCss.map(r=>[r.scope,r.file+':'+r.line,r.query,r.selector,r.appearance,r.important?'是':'',r.oldTokens?'是':''])
]
const output={'summary.json':json(summary),'source-hashes.json':json(sha),'controls.json':json(visits),'all-controls.csv':csv(exportRows),'bare-buttons.csv':csv(bareRows),'bare-buttons.json':json(annotated),'stale-review.json':json(unmatched),'fields.csv':csv(fieldRows),'css-candidates.csv':csv(cssRows),'non-button-clicks.json':json(custom)}
fs.mkdirSync(dest,{recursive:true})
for(const [filename,data] of Object.entries(output))fs.writeFileSync(path.join(dest,filename),data,{flag:'wx'})
fs.writeFileSync(path.join(dest,'output-hashes.json'),json(Object.fromEntries(Object.entries(output).map(([k,v])=>[k,hash(v)]))),{flag:'wx'})
console.log(json(summary))

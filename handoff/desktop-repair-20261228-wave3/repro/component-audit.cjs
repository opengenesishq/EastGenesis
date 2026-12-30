'use strict'
// Node, TypeScript and PostCSS. Run at an EastGenesis project root. Output must not yet exist.
const fs=require('node:fs'),p=require('node:path'),ts=require('typescript'),postcss=require('postcss'),crypto=require('crypto')
const dest=p.resolve(process.argv[2]),base=p.resolve('src/renderer/src')
const records=[],widgets=[],cssFiles=[],cssTargets=[],sourceFiles=[],refs=[],other=[],registry={panels:[],settings:[]},ds=[],cx=[],jsx={},egExports=[],tags={},examples=[]
const write=(file,obj)=>fs.writeFileSync(p.join(dest,file),typeof obj==='string'?obj:JSON.stringify(obj,null,2)+'\n',{flag:'wx'})
const csv=(name,items,keys=Object.keys(items[0]))=>write(name,'\ufeff'+[keys,...items.map(obj=>keys.map(k=>obj[k]??''))].map(row=>row.map(x=>'"'+String(x).replace(/[\n\r]+/g,' ').replaceAll('"','""').replace(/^([=@+-])/,"'$1")+'"').join(',')).join('\r\n')+'\r\n')
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1).flatMap(ent=>ent.isDirectory()?walk(p.join(dir,ent.name)):[p.join(dir,ent.name)])
const totals=(arr,key)=>Object.fromEntries([...arr.reduce((map,r)=>{const s=typeof key==='function'?key(r):r[key];map.set(s,(map.get(s)||0)+1);return map},new Map())].sort((a,b)=>b[1]-a[1]))
const nat=['button','input','textarea','select']
const kinds=['dialog','alertdialog','menu','menubar','menuitem','tab','tablist','tabpanel','switch','button','listbox','option','toolbar','slider','combobox','tree','treeitem','tooltip','status','alert','progressbar','checkbox','radio','radiogroup','separator','group']
const pth=x=>p.relative(base,x).split(p.sep).join('/')
const areaOf=f=>{
  if(f.startsWith('design-system/'))return '公共组件与样板'
  if(/^components\/(settings\/|SettingsModal\.|ControlCenter|Workflow)/.test(f))return '设置与控制中心'
  if(/^components\/Provider/.test(f))return '连接与模型配置'
  if(/^components\/(workbench\/|source-panel\/|knowledge\/|routines\/|RoutineEditor|Memory|LearningApproval|LegacyMemory|DiffView)/.test(f))return '工作面板与资料'
  if(/^components\/(Sidebar|SessionContextMenu|WelcomeView|CommandPalette|experience\/FirstLaunch|AppListView|studio\/)/.test(f))return '首页导航与活动'
  if(/^components\/(PermissionBar|TaskRecovery|TaskDag|TaskEffect|ModelAttempt|experience\/PersonalTaskRecovery)/.test(f))return '审批与恢复'
  return '对话输入与窗口'
}
function family(tag,type,role,cls){
  if(role==='switch')return '开关'
  if(role==='tab')return '标签页'
  if(tag==='input'&&['checkbox','radio','range','color','file','date','time','datetime-local'].includes(type))return type
  if(tag==='button'){
    if(/(?:^|\s)btn(?:\s|$)/.test(cls))return '旧 btn'
    if(/(?:^|\s)icon-btn(?:\s|$)/.test(cls))return '旧 icon-btn'
    return !cls?'无 className':'其他类或表达式'
  }
  return tag==='select'?(/\bselect\b/.test(cls)?'含 select 名称':'定制下拉'):tag==='textarea'?'多行文本':'输入'
}
function suggest(tag,type,role,cls){
  if(role==='switch')return 'EGSwitch'
  if(role==='tab')return '统一标签页'
  if(role==='menuitem')return '菜单项'
  if(tag==='input')return ({checkbox:'EGCheck',radio:'EGRadio',color:'原生颜色与外壳',range:'原生滑块与外壳',file:'原生选择器与附件',date:'原生日期与外壳',time:'原生时间与外壳','datetime-local':'原生日期时间与外壳',hidden:'保留非视觉输入',dynamic:'核对动态类型'})[type]||'EGField 与 EGInput'
  if(tag==='select')return 'EGField 与 EGSelect'
  if(tag==='textarea')return /composer|editor|terminal|markdown|monaco/.test(cls)?'保留编辑行为，统一外壳':'EGField 与 EGTextarea'
  if(/(permission|approve|grant|auth-|danger)/i.test(cls))return '确认语义后接按钮'
  if(/item|tree|sidebar|settings-tab|file-row/i.test(cls))return '导航或列表项'
  return /icon-btn|close|collapse/i.test(cls)?'图标按钮':'EGButton 或复合控件内部'
}
const literal=n=>n&&(ts.isStringLiteralLike(n)||ts.isNumericLiteral(n))?n.text:null
const sourcefiles=walk(base).filter(x=>/\.(tsx?|css)$/.test(x))
for(const abs of sourcefiles){
  const file=pth(abs),src=fs.readFileSync(abs,'utf8'),area=areaOf(file),isDS=file.startsWith('design-system/')
  const info={file,area,hash:crypto.createHash('sha256').update(src).digest('hex')}
  if(file.endsWith('.css')){
    const ast=postcss.parse(src,{from:file}),row={...info,rules:0,decls:0,egRead:0,egSet:0,important:0,hex:0,focusVisible:0,focusWithin:0,outlineNone:0}
    ast.walkRules(r=>{
      row.rules++
      if(r.selector.includes(':focus-visible'))row.focusVisible++
      if(r.selector.includes(':focus-within'))row.focusWithin++
      const matches=[...new Set([...r.selector.matchAll(/\.(btn(?:-(?:primary|danger|ghost|xs|sm|lg))?|icon-btn|input|select|welcome-send|composer-send|settings-search-input|sidebar-search|command-palette-input|desktop-preference-toggle|eg-btn|eg-switch|eg-input|eg-select|eg-field|eg-dialog|eg-approval|settings-tab|workbench-panel-tabs|studio-result-tabs)(?![\w-])/g)].map(x=>x[1]))]
      if(matches.length)cssTargets.push({file,line:r.source.start.line,roles:matches.join(' '),selector:r.selector.replace(/\s+/g,' ').slice(0,310),styles:r.nodes.filter(n=>n.type==='decl'&&/^(?:font.*|width|height|min-.+|padding.*|line-height|color|background(?:-color)?|border.*|accent-color|outline.*|box-shadow|--accent.*|--eg-.+)$/.test(n.prop)).map(n=>n.prop+':'+n.value+(n.important?' !important':'')).join('; ').slice(0,520)})
    })
    ast.walkDecls(d=>{
      row.decls++
      if(d.important)row.important++
      if(/var\(\s*--eg-/.test(d.value))row.egRead++
      if(d.prop.startsWith('--eg-'))row.egSet++
      if(/#[a-f\d]{3,8}\b/i.test(d.value))row.hex++
      if(/^outline$/.test(d.prop)&&/^(?:none|0)$/.test(d.value))row.outlineNone++
    })
    cssFiles.push(row)
    continue
  }
  const tree=ts.createSourceFile(file,src,ts.ScriptTarget.Latest,true,file.endsWith('tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS)
  const line=n=>tree.getLineAndCharacterOfPosition(n.getStart(tree)).line+1
  const g={...info,parseErrors:tree.parseDiagnostics.length,button:0,input:0,textarea:0,select:0,total:0,EG:0,inline:0,importCss:[],components:new Set(),importDS:[]}
  const findParent=(n,tag)=>{for(let k=n.parent;k;k=k.parent)if(ts.isJsxElement(k)&&k.openingElement.tagName.getText(tree)===tag)return true;return false}
  const labelOf=node=>{
    for(let a=node.parent;a;a=a.parent){
      if(ts.isFunctionDeclaration(a)&&a.name)return a.name.text
      if(ts.isVariableDeclaration(a)&&ts.isIdentifier(a.name)&&/^[A-Z]/.test(a.name.text))return a.name.text
    }
    return ''
  }
  function visit(n){
    if(ts.isImportDeclaration(n)||ts.isExportDeclaration(n)||ts.isCallExpression(n)&&n.expression.kind===ts.SyntaxKind.ImportKeyword){
      const spec=literal(n.moduleSpecifier||n.arguments?.[0])
      if(spec&&/\.css(\?|$)/.test(spec))g.importCss.push(spec)
      if(spec&&!isDS&&spec.includes('design-system')){g.importDS.push(spec);refs.push({file,line:line(n),target:spec})}
      if(file==='design-system/index.ts'&&n.exportClause?.elements)for(const e of n.exportClause.elements)if(!e.isTypeOnly&&e.name.text.startsWith('EG'))egExports.push(e.name.text)
    }
    if(ts.isCallExpression(n)&&!isDS){
      const expr=n.expression.getText(tree)
      if(/^(?:(?:window\.)?(?:confirm|alert|prompt)|useFocusTrap|useKeyLayer|(?:React\.)?createPortal)$/.test(expr))other.push({file,line:line(n),kind:expr})
      if(/^(?:React\.)?createElement$/.test(expr)&&nat.includes(literal(n.arguments[0])))other.push({file,line:line(n),kind:'createElement '+literal(n.arguments[0])})
      if(/addEventListener$/.test(expr)&&literal(n.arguments[0])==='keydown'&&/^(?:window|document)/.test(expr))other.push({file,line:line(n),kind:expr+' keydown'})
    }
    if(ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n)){
      const tag=n.tagName.getText(tree),attrs={},sp=n.attributes.properties.some(ts.isJsxSpreadAttribute)
      for(const a of n.attributes.properties)if(ts.isJsxAttribute(a)){
        const x=a.initializer,raw=x&&ts.isJsxExpression(x)?x.expression:x,lit=literal(raw)
        attrs[a.name.getText(tree)]={value:lit,text:lit??raw?.getText(tree)??'true'}
      }
      const {role:{value:role}={},className:{text:cls=''}={}}=attrs
      const type=attrs.type?attrs.type.value??'dynamic':tag==='input'?'text':''
      const flags=Object.keys(attrs).filter(a=>/^(?:aria-.+|on(?:Click|KeyDown|KeyUp|KeyPress|Change|Input|MouseDown|Focus|Blur)|tabIndex|title|placeholder|name|id|disabled|readOnly|required|autoFocus|style|role|data-settings-field)$/.test(a)).join(' ')
      const baseRow={area,file,line:line(n),component:labelOf(n),tag,type,role:role||'',className:cls.replace(/\s+/g,' ').slice(0,220),flags,spread:sp}
      if(!isDS){tags[tag]=(tags[tag]||0)+1; if(/^[A-Z]/.test(tag))g.components.add(tag)}
      if(attrs.style)g.inline++
      if(/^EG[A-Z]/.test(tag)){
        g.EG++
        if(isDS)examples.push(baseRow)
      }
      if(nat.includes(tag)){
        g[tag]++;g.total++
        const row={...baseRow,family:family(tag,type,role,cls),suggestedTarget:suggest(tag,type,role,cls),inLabel:findParent(n,'label'),inForm:findParent(n,'form')}
        if(isDS)ds.push(row)
        else records.push(row)
      }
      if(!isDS&&(kinds.includes(role)||!nat.includes(tag)&&(attrs.onClick||attrs.onMouseDown)||['summary','dialog','details','progress','a','form','table','fieldset','legend'].includes(tag))){
        widgets.push({...baseRow,click:!!attrs.onClick,key:!!(attrs.onKeyDown||attrs.onKeyUp||attrs.onKeyPress),tabIndex:!!attrs.tabIndex})
      }
    }
    ts.forEachChild(n,visit)
  }
  visit(tree)
  if(file.endsWith('.tsx'))jsx[file]={...g,components:[...g.components].sort()}
  sourceFiles.push({...g,components:[...g.components].sort()})
  if(file==='components/workbench/panels.ts')for(const m of src.matchAll(/\bid: '(\w+)',\s+titleKey[^}]+?import\('([^']+)'\)/g))registry.panels.push({id:m[1],file:p.posix.normalize(p.posix.join('components/workbench',m[2]+'.tsx')),line:src.slice(0,m.index).split('\n').length})
  if(file==='components/SettingsModal.tsx'){
    for(const m of src.matchAll(/\{ id: '(\w+)', label: .+?, icon: \w+ \}/g)){
      const match=src.match(new RegExp("tab === '"+m[1]+"' &&"))
      registry.settings.push({id:m[1],file,line:src.slice(0,m.index).split('\n').length,render:match?src.slice(0,match.index).split('\n').length:null})
    }
    registry.alias=/if \(value === 'office'\) return 'appearance'/.test(src)
  }
}
const biz=x=>!x.file.startsWith('design-system/')
const bf=Object.values(jsx).filter(biz),cf=cssFiles.filter(biz),cssSum=xs=>Object.fromEntries(Object.keys(cssFiles[0]).filter(k=>typeof cssFiles[0][k]==='number').map(k=>[k,xs.reduce((s,e)=>s+e[k],0)]))
const areas=Object.entries(totals(bf,'area')).map(([area,count])=>{
  const xs=records.filter(x=>x.area===area);return {area,files:count,filesWithNative:new Set(xs.map(e=>e.file)).size,total:xs.length,...Object.fromEntries(nat.map(tag=>[tag,xs.filter(x=>x.tag===tag).length]))}
})
const dialogs=widgets.filter(w=>/^(?:dialog|alertdialog)$/.test(w.role))
const buttons=records.filter(x=>x.tag==='button'),inputs=records.filter(x=>x.tag==='input')
const noKey=widgets.filter(w=>/^[a-z]/.test(w.tag)&&w.click&&!w.key&&!['input','button','textarea','select','summary','a','label','option'].includes(w.tag))
const noType=buttons.filter(b=>!b.type&&!b.spread)
const cssSites=Object.fromEntries([...new Set(cssTargets.flatMap(t=>t.roles.split(' ')))].map(role=>{const m=cssTargets.filter(t=>t.roles.split(' ').includes(role));return [role,{rules:m.length,files:[...new Set(m.map(t=>t.file))]}]}))
const usage=Object.fromEntries(egExports.map(x=>[x,{sample:examples.filter(y=>y.file.endsWith('ComponentShowcase.tsx')&&y.tag===x).length,prod:tags[x]||0}]))
const summary={method:'src/renderer/src. Parsed TS/TSX. Exclude design-system folder for product counts. Source declarations include conditional and nested render paths. No runtime instance estimates. CSS counts are declaration/selector counts. Dynamic and spread props need manual review.',parseErrors:sourceFiles.filter(x=>x.parseErrors).map(x=>x.file),tsx:bf.length,ts:sourceFiles.filter(x=>biz(x)&&x.file.endsWith('.ts')).length,filesWithNative:bf.filter(x=>x.total>0).length,areas,egConsumers:bf.filter(x=>x.EG).map(x=>x.file),egImports:refs,egExports:usage,native:totals(records,'tag'),nativeTotal:records.length,types:totals(inputs,'type'),families:totals(buttons,'family'),btnClasses:totals(buttons,b=>/(?:^|\s)btn(?:\s|$)/.test(b.className)?'btn':/(?:^|\s)icon-btn(?:\s|$)/.test(b.className)?'icon-btn':!b.className?'noClass':'other'),buttonTypeOmitted:noType.length,omittedInForm:noType.filter(b=>b.inForm).length,styledInline:records.filter(b=>b.flags.includes('style')).length,fieldsWithDirectAriaOrLabel:records.filter(b=>b.tag!=='button'&&(b.inLabel||/aria-label/.test(b.flags))).length,staticRoles:totals(widgets.filter(w=>w.role),'role'),disclosures:tags.details,form:tags.form||0,tagCounts:totals(widgets,'tag'),nonNativeClicksWithoutKey:noKey.length,imperative:totals(other,'kind'),top:bf.filter(x=>x.total>0).sort((a,b)=>b.total-a.total).slice(0,15).map(({file,button,input,textarea,select,total})=>({file,button,input,textarea,select,total})),css:{count:cf.length,...cssSum(cf),egFiles:cf.filter(x=>x.egRead||x.egSet).map(x=>x.file),cssSites},registry,dialogs}
if(summary.parseErrors.length)throw Error(JSON.stringify(summary.parseErrors))
fs.mkdirSync(dest,{recursive:false})
write('summary.json',summary)
write('inventory.json',{sourceFiles,cssFiles,records,widgets,other,cssTargets,ds,examples,registry})
csv('controls.csv',records);csv('composites.csv',widgets);csv('imperative.csv',other);csv('css-selectors.csv',cssTargets)
csv('files.csv',bf,['file','area','button','input','textarea','select','total','EG','inline','components','importCss'])
csv('css-files.csv',cssFiles)
console.log(summary.tsx,summary.nativeTotal,summary.native,summary.btnClasses,summary.types,areas,summary.staticRoles,summary.imperative)
console.log('ds',summary.egConsumers,summary.egImports,summary.egExports,'css',cssSum(cf),summary.css.egFiles)
console.log('panels',registry.panels.length,'tabs',registry.settings.length,'nonNativeClicksWithoutKey',noKey.length)

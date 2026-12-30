const path=require('path'),fs=require('fs'),ts=require('module').createRequire(path.resolve('package.json'))('typescript')
const base=path.resolve(process.argv[2] || '../../rc/baseline')
const prefix='src/renderer/src/components'
const prefs=['DesktopPreferences.tsx','DesktopShortcutSettings.tsx','DesktopThemeSettings.tsx','NotificationPreferences.tsx']
const files=fs.readdirSync(path.join(prefix,'settings'),{recursive:true}).filter(x=>x.endsWith('.tsx')&&!prefs.includes(x)).map(file=>path.join('settings',file))
files.push('ProviderEditor.tsx','ProviderAdvancedConfigEditor.tsx','ProviderQuickSetup.tsx','SettingsModal.tsx')
const report={fileCount:0,perFile:{},deltas:[],unlabelled:[],riskButtons:[],buttonChildren:[],forms:[],eventDrift:[],total:0,byType:{}}
const normalized=n=>n.getText().replace(/\s+/g,' ')
const oldName={EGInput:'input',EGCheck:'input',EGRadio:'input',EGSelect:'select',EGButton:'button',EGTextarea:'textarea'}
function controls(src,name){
 const root=ts.createSourceFile(name,src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
 const all=[],labels=new Set(), events=[]
 function visit(n){
  if(ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n)){
   const cn=n.tagName.getText(),tag=oldName[cn]||cn,attrs={}
   for(const attr of n.attributes.properties){
    if(ts.isJsxAttribute(attr)){
     const k=attr.name.getText()
     attrs[k==='selectRef'?'ref':k]=attr.initializer?normalized(attr.initializer):'true'
     if(k.startsWith('on'))events.push([tag,k,attrs[k]])
    }else attrs['...']=normalized(attr)
   }
   const chain=[]
   for(let p=n.parent;p;p=p.parent)if(ts.isJsxElement(p))chain.push(p.openingElement.tagName.getText())
   if(tag==='label'&&attrs.htmlFor)labels.add(attrs.htmlFor)
   if(['button','input','textarea','select','form'].includes(tag)){
    const children=ts.isJsxOpeningElement(n)?n.parent.children.map(normalized).join(' '):''
    const line=root.getLineAndCharacterOfPosition(n.getStart()).line+1
    if(cn==='EGCheck')attrs.type='"checkbox"'
    if(cn==='EGRadio')attrs.type='"radio"'
    if(tag==='button'&&!attrs.type)attrs.type=cn==='EGButton'||!chain.includes('form')?'"button"':'"submit"'
    all.push({cn,tag,attrs,children,line,chain})
   }
  }
  ts.forEachChild(n,visit)
 }
 visit(root)
 return {all,labels,events}
}
for(const file of files){
 const rel=path.join(prefix,file),before=fs.readFileSync(path.join(base,rel),'utf8'),after=fs.readFileSync(rel,'utf8')
 if(before.replaceAll('\r','')===after.replaceAll('\r',''))continue
 const a=controls(before,file),b=controls(after,file)
 report.fileCount++
 report.perFile[file]={before:a.all.length,after:b.all.length,migrated:b.all.filter(el=>oldName[el.cn]).length,events:b.events.length}
 if(JSON.stringify(a.events)!==JSON.stringify(b.events)){
  const dropped=a.events.filter(x=>!b.events.some(y=>JSON.stringify(x)===JSON.stringify(y)))
  const added=b.events.filter(x=>!a.events.some(y=>JSON.stringify(x)===JSON.stringify(y)))
  report.eventDrift.push({file,dropped,added})
 }
 if(a.all.length!==b.all.length){report.deltas.push({file,count:'mismatch'});continue}
 b.all.forEach((e,i)=>{
  const prior=a.all[i],attrs=e.attrs,location=file+':'+e.line
  if(oldName[e.cn]){report.total++;report.byType[e.cn]=(report.byType[e.cn]||0)+1}
  if(e.tag!==prior.tag){report.deltas.push({location,tag:[prior.tag,e.tag]});return}
  for(const key of new Set([...Object.keys(prior.attrs),...Object.keys(attrs)])){
   if(['native','bare','variant','size','icon','code'].includes(key)&&prior.attrs[key]===undefined)continue
   if(attrs[key]!==prior.attrs[key]) report.deltas.push({location,key,before:prior.attrs[key],after:attrs[key]})
  }
  if(e.tag==='form'||e.chain.includes('form'))report.forms.push({location,tag:e.tag,type:attrs.type,action:attrs.onSubmit})
  if(['input','textarea','select'].includes(e.tag)&&!attrs['aria-label']&&!attrs['aria-labelledby']&&!attrs.hidden&&attrs.type!=='"hidden"'&&!e.chain.includes('label')&&!b.labels.has(attrs.id)) report.unlabelled.push({location,tag:e.tag,cls:attrs.className||'',value:attrs.value||attrs.checked||'',placeholder:attrs.placeholder,title:attrs.title,chain:e.chain.slice(0,4)})
  if(e.tag==='button'){
   if(/(清除|删除|清空|移除|卸载|授权|吊销|撤销|撤回|禁用|发布|恢复|安装|重启|导入|替换|覆盖|回滚|回退|remove|clear|delete|revoke|release|publish|install|restore|reset|adopt|overwrite|import|replace|apply|authorize|rollback|purge|approve)/i.test(JSON.stringify(attrs)+' '+e.children)) report.riskButtons.push([location,attrs.variant||e.cn,attrs.className||'',attrs.onClick?.slice(0,96),e.children.slice(0,76),attrs['aria-label']])
   if(e.children!==prior.children&&!attrs.icon) report.buttonChildren.push({location,old:prior.children.slice(0,110),new:e.children.slice(0,110)})
  }
 })
}
fs.writeFileSync(path.join(__dirname,'ast.json'),JSON.stringify(report,null,2))
console.log(JSON.stringify({files:report.fileCount,settings:Object.keys(report.perFile).filter(f=>f.startsWith('settings')).length,controls:report.total,byType:report.byType,count:Object.values(report.perFile).reduce((n,v)=>n+v.before,0),events:Object.values(report.perFile).reduce((n,v)=>n+v.events,0),deltas:report.deltas,eventsDrift:report.eventDrift,unlabelled:report.unlabelled,buttonChildren:report.buttonChildren,forms:report.forms},null,2))

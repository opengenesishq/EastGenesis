'use strict'
// Run at the production copy root. node scan-build.cjs <candidate-dir> <developer-copy> <R3-copy> <old-build.json> <snapshot.json> <runs.json> <notification-control.json> <destination>
const fs=require('node:fs'),p=require('node:path'),crypto=require('node:crypto'),postcss=require('postcss')
const [work,dev,prior,oldBuild,snapshot,runs,notifications,output]=process.argv.slice(2)
const read=f=>fs.readFileSync(f,'utf8'),json=f=>JSON.parse(read(f)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),sha=f=>hash(fs.readFileSync(f))
const names=['src','resources','design-system','scripts','package.json','package-lock.json','tsconfig.node.json','tsconfig.web.json','electron.vite.config.ts']
function tree(dir,include=names){
 const map={}
 const scan=n=>{
   const loc=p.join(dir,n),st=fs.lstatSync(loc)
   if(st.isSymbolicLink())throw Error('Unexpected symlink in evidence scope')
   if(st.isDirectory())for(const f of fs.readdirSync(loc))scan(n+'/'+f)
   else map[n]=sha(loc)
 }
 for(const n of include)if(fs.existsSync(p.join(dir,n)))scan(n)
 return map
}
const aggregate=m=>hash(Object.keys(m).sort().map(k=>k+'\t'+m[k]+'\n').join(''))
const diff=(a,b)=>({newOrChanged:Object.keys(b).filter(k=>a[k]!==b[k]),removed:Object.keys(a).filter(k=>!(k in b))})
const same=(a,b)=>aggregate(a)===aggregate(b)
if(snapshot==='--create'){
 const start={names,hashes:tree(work),out:tree(work,['out'])}
 fs.writeFileSync(runs,JSON.stringify(start,null,2),{flag:'wx'});process.exit(0)
}
const prod=process.cwd(),ds='src/renderer/src/design-system/',permission='src/renderer/src/components/PermissionBar.tsx',tokens=ds+'design-tokens.css',legacy='design-system/control-showcase.html'
const history=json(oldBuild),snap=json(snapshot),candidate=tree(work),prev=tree(prior),develop=tree(dev),build=tree(prod)
const beforeOut=tree(prior,['out']),out=tree(prod,['out']),original=tree(work,['out'])
const changed=diff(prev,candidate),summary=['src/renderer/src/main.tsx',permission,tokens,'src/renderer/src/hooks/use-focus-trap.ts','src/renderer/src/styles.css','src/renderer/src/components/codex-desktop-shell.css','src/renderer/src/brand.ts','src/renderer/src/theme.ts',...changed.newOrChanged]
const oldMatch=Object.entries(history.input.sha256).every(([k,v])=>prev[k]===v)&&Object.entries(history.build.sha256).every(([k,v])=>beforeOut[k]===v)
const html=fs.existsSync(p.join(work,legacy)),guide='docs/EastGenesis-控件样板同源离线入口-20261225.md'
const markerScan=(arr)=>arr.flatMap(needle=>Object.keys(out).filter(k=>k.startsWith('out/renderer/')&&(/\.(js|css|html|map)$/i.test(k))&&(k.includes(needle)||read(k).includes(needle))).map(name=>({needle,name})))
const demos=['showcase-mount','egShowcase','ComponentShowcase','eg-showcase-host','control-showcase','重置审批','查看差异：文件变更','删除示例（独立弹窗）','（点击任一决定后在此显示结果）']
const components=['.eg-btn','.eg-approval__actions','.eg-approval__obj','.eg-dialog__body','.eg-notice','.eg-switch']
const cssFile=Object.keys(out).find(k=>/^out\/renderer\/assets\/index-[^\/]+\.css$/.test(k))
function vars(loc){
 const root=postcss.parse(read(loc)),eg=[],native=[],brand={}
 root.walkDecls(d=>{
   if(d.prop.startsWith('--eg-'))eg.push(d.prop)
   if(['--eg-brand-red','--eg-brand-gold'].includes(d.prop))brand[d.prop]=d.value
   if(d.prop==='--accent')native.push([d.parent.selector,d.value])
 })
 return {unique:new Set(eg).size,declarations:eg.length,brand,accentDeclarations:native}
}
const otherTSX=Object.keys(candidate).filter(k=>k.startsWith('src/renderer/src/')&&k.endsWith('.tsx')&&!k.startsWith(ds))
const files=otherTSX.map(k=>({k,t:read(k)})),controls=['button','input','textarea','select']
const primitiveCounts=Object.fromEntries(controls.map(tag=>[tag,files.reduce((n,f)=>n+(f.t.match(new RegExp('<'+tag+'\\b','g'))||[]).length,0)]))
const stages=json(runs),notice=json(notifications),checks=Object.fromEntries(['eastgenesis-branding-required','simple-workspace-ui-required'].map(k=>[k,read(p.join(p.dirname(runs),k+'.log')).trim().split(/\r?\n/).at(-1)]))
const log=read(p.join(p.dirname(runs),'build.log'))
const result={date:'2026-12-28',product:'EastGenesis '+json('package.json').version,platform:{arch:process.arch,os:process.platform,node:process.version,react:require('react/package.json').version,electron:require('electron/package.json').version},sourceIdentity:'No Git metadata at review. SHA256 of sorted relative path, TAB, file SHA256, LF, encoded in UTF8.',input:{
 files:names,count:Object.keys(candidate).length,priorCount:Object.keys(prev).length,
 sha256:Object.fromEntries([...new Set(summary)].map(k=>[k,candidate[k]])),
 rootDigests:{snapshot:aggregate(snap.hashes),workspace:aggregate(candidate),dev:aggregate(develop),prod:aggregate(build),previous:aggregate(prev)},stableAmongThree:[snap.hashes,develop,build].every(s=>same(candidate,s)),previousKeyDigestsConfirmed:oldMatch,...changed,
 originalHtml:{name:legacy,stillPresent:html,sameAsPrior:html&&prev[legacy]===candidate[legacy],oldSize:fs.existsSync(p.join(prior,legacy))?fs.statSync(p.join(prior,legacy)).size:null,inOut:Object.keys(out).some(k=>k.includes('control-showcase'))},
 storeChanged:prev['src/renderer/src/store.ts']!==candidate['src/renderer/src/store.ts'],ipcUnchanged:Object.keys({...prev,...candidate}).filter(k=>k.startsWith('src/preload/')||k.startsWith('src/shared/')).every(k=>candidate[k]===prev[k]),
 guide:{name:guide,sha256:sha(guide)},mainUnchanged:Object.keys({...prev,...candidate}).filter(k=>k.startsWith('src/main/')).every(k=>candidate[k]===prev[k])
 },build:{runs:stages, warnings:[...(/dynamically imported/.test(log)?['mixed static and dynamic imports']:[]),...(/larger than 500/.test(log)?['some minified chunks exceed 500 kB']:[])],
 workspaceOutUnchanged:same(snap.out,original),matchingOut:Object.keys(out).filter(k=>original[k]===out[k]).length,workspaceCount:Object.keys(original).length,total:Object.keys(out).length,priorOutCount:Object.keys(beforeOut).length,priorMatching:Object.keys(out).filter(k=>beforeOut[k]===out[k]).length,workspaceDiff:diff(original,out),priorDiff:diff(beforeOut,out),outDigest:aggregate(out),entryCSS:cssFile,styleIdentical:beforeOut[cssFile]===out[cssFile],
 sha256:Object.fromEntries(Object.keys(out).filter(k=>/^out\/(main\/index\.js|preload\/index\.js|renderer\/(index.html|assets\/index-[^/]+\.(css|js)))$/.test(k)).map(k=>[k,out[k]])),
 showcaseMarkerSearch:demos,markerMatches:markerScan(demos),componentSearch:components,componentMatches:markerScan(components)},
 checks:{...checks,notifications:notice.original},usage:{tokenVars:vars(tokens),themeVars:vars(cssFile),appNeutral:vars('src/renderer/src/styles.css').accentDeclarations,shell:vars('src/renderer/src/components/codex-desktop-shell.css').accentDeclarations,
 sourceControlsUsed:[...new Set([...read(ds+'ComponentShowcase.tsx').matchAll(/<(EG[A-Za-z]+)/g)].map(m=>m[1]))],
 files:files.length,jsxReferences:files.filter(o=>/<EG[A-Z]/.test(o.t)).map(o=>o.k),entryImports:files.filter(o=>/<EG[A-Z]|(?:from|import)\s*['"][^'"]*design-system/.test(o.t)).map(o=>o.k),primitiveCounts,tsxWithTags:files.filter(f=>/<(button|input|select|textarea)\b/.test(f.t)).length,permissionBarVsPrior:prev[permission]===candidate[permission]}}
fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'})
console.log(result.input.rootDigests, result.input.stableAmongThree,result.input.previousKeyDigestsConfirmed,result.build.total,result.build.markerMatches,result.build.componentMatches,result.usage)

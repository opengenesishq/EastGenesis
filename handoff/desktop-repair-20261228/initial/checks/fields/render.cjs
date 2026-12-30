const path=require('path'),fs=require('fs'),req=require('module').createRequire(path.resolve('package.json'))
const puppeteer=req('puppeteer-core'),{build}=req('esbuild')
const output=__dirname
const fixture=`
import React from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import {useStore} from './src/renderer/src/store'
import DataRetentionSettings from './src/renderer/src/components/settings/DataRetentionSettings'
import NotificationConnectorManager from './src/renderer/src/components/settings/NotificationConnectorManager'
import {ProviderListRow} from './src/renderer/src/components/settings/ProviderList'
import {ProviderNativeCodexPreview,ProviderProfileBackupPreviewPanel} from './src/renderer/src/components/settings/ProviderProfileManager'
import ProviderSavedKeys from './src/renderer/src/components/settings/ProviderSavedKeys'
import './src/renderer/src/components/settings/desktop-settings.css'
import './src/renderer/src/components/settings/settings-layout.css'
const provider={id:'sample',name:'Demo connection',ready:true,models:['demo'],baseUrl:'https://example.invalid',credentialStorage:'none',keyCount:1}
const sample={id:'sample-key',label:'Sample key',disabled:false,available:true,monthlySpendUsd:0,policy:{priority:2,failureCooldownMinutes:2},credentialStorage:'none'}
const subject={kind:'project',id:'sample-project'}
const profile={busy:'',nativeCandidates:[],nativeAction:'skip',nativePreview:{client:'codex',providerName:'Demo native',protocol:'responses',credentialKind:'none',authPresent:false,models:[],warnings:[],diffs:[],ignoredSections:[],allowedActions:['skip','create']},
backupPreview:{backup:{createdAt:1735251600000},createCount:0,updateCount:0,deleteCount:1,unchangedCount:0,credentialReentryCount:0,items:[{providerName:'Demo',id:'sample',action:'delete',changedFields:[]}]}}
window.agentDesk={
 getDataRetentionAuthority:async()=>({revision:1,policy:{projectMinimumRetentionMs:0,sessionMinimumRetentionMs:0,subjectOverrides:[{subject,minimumRetentionMs:86400000}]},legalHolds:[{id:'sample-hold',status:'active',reason:'Demo',subject,createdAt:1735251600000}]}),
 getDataRetentionPendingDeletions:async()=>({items:[],generatedAt:1735251600000}),
 listNotificationConnectors:async()=>[{id:'sample',name:'Sample channel',available:true,channel:'feishu'}]
}
const root=createRoot(document.getElementById("root"))
window.start=(language='zh',theme='light')=>{
document.documentElement.dataset.theme=theme
useStore.setState({projectWorkspaces:[{id:'sample-project',name:'Demo project'}],settings:{...useStore.getState().settings,language,theme}})
root.render(<div className="app"><section className="settings-page desktop-settings" data-settings-view="detail" key={language}>
<div className="settings-body"><div className="settings-detail"><main className="settings-pane"><div className="settings-pane-content">
<DataRetentionSettings/>
<NotificationConnectorManager/>
<div className="provider-list"><ProviderListRow provider={provider} health={undefined} providerProbe={null} checking={false}/></div>
<ProviderNativeCodexPreview profile={profile}/>
<ProviderProfileBackupPreviewPanel profile={profile}/>
<ProviderSavedKeys provider={provider} savedKeys={[sample]} keyDrafts={{}} activeKeyId="sample-key" routingMode="manual"/>
</div></main></div></div></section></div>)
}
window.start()
`
async function main(){
const {outputFiles}=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fixture},bundle:true,write:false,jsx:'automatic',platform:'browser',loader:{'.png':'dataurl','.svg':'dataurl'},define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:'probe.js',plugins:[{name:'render-private-rows',setup(build){build.onLoad({filter:/[\\/]settings[\\/](ProviderList|ProviderProfileManager)\.tsx$/},args=>({contents:fs.readFileSync(args.path,'utf8')+'\nexport { '+(args.path.endsWith('ProviderList.tsx')?'ProviderListRow':'ProviderNativeCodexPreview, ProviderProfileBackupPreviewPanel')+' }\n',loader:'tsx'}))}}]})
const browser=await puppeteer.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run']})
const report={browser:await browser.version(),frames:[],errors:[]}
try{
const page=await browser.newPage()
await page.setOfflineMode(true)
page.setDefaultTimeout(2800)
page.on('console',msg=>{if(['error','warning','warn'].includes(msg.type()))console.error(report.errors.push(msg.text()),msg.text().slice(0,200))})
page.on('pageerror',err=>console.error(report.errors.push(err.message),err.message))
await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>')
await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text})
await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text})
for(const [lang,theme] of [['zh','light'],['en','dark']]){
await page.evaluate(args=>window.start(...args),[lang,theme])
await page.waitForSelector('.legal-hold-release-controls input')
await page.type('.legal-hold-release-controls input','demo only')
for(const width of [1320,800,600,360]){
await page.setViewport({width,height:850})
await page.evaluate(()=>new Promise(res=>requestAnimationFrame(()=>requestAnimationFrame(()=>res()))))
const frame=await page.evaluate(()=>{
const inner=document.querySelector('.settings-pane-content')
const bounds=inner.getBoundingClientRect()
const fields=['.retention-override-row input','.provider-native-apply-actions select','.provider-key-name']
const outside=[...inner.querySelectorAll('*')].filter(el=>{const r=el.getBoundingClientRect();return r.width&&r.height&&(r.right>bounds.right+1||r.left<bounds.left-1)}).map(el=>[el.tagName,String(el.className).slice(0,55),Math.round(el.getBoundingClientRect().right-bounds.right)]).slice(0,12)
const clipped=[...inner.querySelectorAll('button,button .eg-btn__label')].filter(el=>el.clientWidth>0&&(el.scrollWidth-el.clientWidth>2||el.scrollHeight-el.clientHeight>2)).map(el=>[el.innerText.slice(0,44),el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight])
return {width:innerWidth,theme:document.documentElement.dataset.theme,overflow:inner.scrollWidth-inner.clientWidth,outside,clipped,labels:fields.map(sel=>inner.querySelector(sel)?.getAttribute('aria-label')),danger:[...inner.querySelectorAll('.eg-btn--danger')].map(btn=>[btn.innerText,btn.disabled,getComputedStyle(btn).backgroundColor,getComputedStyle(btn).color,Math.round(btn.getBoundingClientRect().width)])}
})
report.frames.push(frame)
console.log(JSON.stringify(frame))
if(width===360)for(const sel of ['.retention-override-row','.notification-connector-row','.provider-profile-version-preview','.provider-key-summary']){
await page.$eval(sel,el=>el.scrollIntoView({block:'center',behavior:'instant'}))
await page.screenshot({path:path.join(output,lang+sel+'.png')})
}
}
}
}finally{await browser.close();fs.writeFileSync(path.join(output,'render.json'),JSON.stringify(report,null,2))}
}
main().catch(e=>{console.error(e);process.exitCode=1})

'use strict'
// node verify-report.cjs <isolated snapshot> [output file]
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const source=path.resolve(process.argv[2]||'.'),evidence=__dirname
const digest=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const result={scope:'Hashes and report integrity for this isolated UI build. Independent of signed release checks.',reports:{},files:{},source:{},build:{}}
const read=file=>{
 const p=path.join(evidence,file)
 result.files[file]=digest(p)
 return JSON.parse(fs.readFileSync(p,'utf8'))
}
for(const [file,expected] of Object.entries({
 'long/final-public/report.json':101,
 'long/final-header/report.json':234,
 'long/final-header-tall/report.json':234,
 'language/final-layout/report.json':356,
 'language/final-presets/report.json':99,
 'forms/final-forms/report.json':70,
 'forms/ds-final-confirm/report.json':74,
 'forms/ds-final-usage/report.json':107,
 'forms/official-quick-final/latest.json':8,
 'electron/ds-final/electron-flow.json':484
})){
 const data=read(file)
 const checks=data.rows ? data.rows.flatMap(r=>r.checks) : data.checks
 assert.equal(checks.length,expected,file)
 if(file.endsWith('latest.json')){assert.equal(data.status,'passed');assert.equal(data.providerCalls,false)}
 else assert(checks.every(c=>(c.pass??c.ok)===true),file)
 if(data.rows){
   assert.equal(data.outcome,'passed')
   for(const [relative,h] of Object.entries(data.hashes)){
     assert.equal(digest(path.join(source,'out',relative)),h)
     result.build[relative]=h
   }
 }
 for(const x of [data.observations?.errors,data.observations?.requests,data.network,data.errors,data.violations,data.ops?.unexpected])if(x)assert.equal(x.length,0,file)
 for(const [relative,h] of Object.entries(data.sources||{})){
   if(result.source[relative])assert.equal(h,result.source[relative])
   else {assert.equal(digest(path.join(source,relative)),h,relative);result.source[relative]=h}
 }
 result.reports[file]={checked:checks.length,failed:0}
}
for(const relative of ['src/main/provider/providerUsageSummary.ts','src/shared/provider-token-totals.ts','src/shared/provider-usage-types.ts',
 'src/renderer/src/store.ts','src/renderer/src/components/experience/FirstLaunchProviderOnboarding.tsx','src/renderer/src/store/worktree-review.ts',
 'src/renderer/src/components/workbench/WorktreePanel.tsx','src/renderer/src/components/workbench/WorktreeMergeInspector.tsx',
 'src/renderer/src/components/ProviderAdvancedConfigEditor.tsx','src/renderer/src/components/ProviderEditor.tsx',
 'src/renderer/src/components/ProviderQuickSetup.tsx','src/renderer/src/components/SettingsModal.tsx','src/renderer/src/components/use-provider-exit.ts',
 'src/renderer/src/components/ProviderPresetCatalog.tsx','src/renderer/src/components/ProviderSetupReceipt.tsx',
 'src/renderer/src/components/settings/ProviderBalancePanel.tsx','src/renderer/src/components/settings/ProviderBillingReconciliation.tsx',
 'src/renderer/src/components/settings/ProviderUsageDashboard.tsx','src/renderer/src/components/settings/ProviderAuthorizationPanel.tsx',
 'src/renderer/src/components/settings/ProviderProfileManager.tsx','src/renderer/src/i18n/providerPresetText.ts']){
  result.source[relative]=digest(path.join(source,relative))
}
for(const file of ['build-ds-final.log','typecheck-node-ds-final.txt','typecheck-web-ds-final.txt','forms/confirm-audit.md',
 'forms/confirm.cjs','forms/fixture.tsx','forms/review.cjs','forms/usage.cjs','language/review.cjs','language/presets.cjs','language/settings-harness.cjs',
 'long/verify-public.cjs','long/verify-header.cjs','long/verify-header-tall.cjs','electron/run-electron.cjs','electron/electron-flow.cjs']){
  result.files[file]=digest(path.join(evidence,file))
}
for(const file of ['README.md','forms/confirm-audit.md'])if(fs.existsSync(path.join(evidence,file))){
 for(const m of fs.readFileSync(path.join(evidence,file),'utf8').matchAll(/\]\(([^)]+)\)/g)){
   if(/^https?:/.test(m[1]))continue
   assert(fs.existsSync(path.join(evidence,path.dirname(file),m[1])),m[1])
 }
}
if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(result,null,2),{flag:'wx'})
console.log('Reports',Object.keys(result.reports).length,'source hashes',Object.keys(result.source).length,'report and script hashes',Object.keys(result.files).length,'built entry hashes',Object.keys(result.build).length)

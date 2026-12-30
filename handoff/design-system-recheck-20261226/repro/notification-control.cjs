'use strict'
// Diagnostic copy in memory. The original test and the project are only read.
const fs=require('node:fs'),p=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process')
const original='scripts/desktop-notification-navigation-required.mjs'
const t=fs.readFileSync(original,'utf8')
const f=t.replace("electron: { app: { focus() {} }, ipcMain, Notification: FakeNotification }",[
"electron: { app: { focus() {} }, ipcMain, Notification: FakeNotification, BrowserWindow: { getFocusedWindow:()=>null } },",
"'./desktop-window-registry': load('src/main/desktop-window-registry.ts'),",
"'./settings': {getSettings:()=>({notificationsEnabled:true})},",
"'../shared/desktop-behavior-preferences': load('src/shared/desktop-behavior-preferences.ts')"
].join('\n'))
if(f===t)throw Error('Original fixture changed')
const capture=(args,txt)=>{const r=spawnSync(process.execPath,args,{input:txt,encoding:'utf8',timeout:10000,windowsHide:true})
 const summary={code:r.status,error:(r.stderr||'').split(/\r?\n/).find(l=>l.startsWith('Error:')||l.startsWith('AssertionError'))||null,passed:(r.stdout||'').split(/\r?\n/).find(l=>l.startsWith('Desktop notification navigation'))||null}
 if(r.status!==0&&!summary.error)console.log((r.stderr||'').slice(0,220))
 return summary}
const data={scope:'First run original. Second run same assertions with only missing dependencies supplied to test loader. No OS notifications.',originalSha:crypto.createHash('sha256').update(t).digest('hex'),original:capture([original]),fixtureOnly:capture(['--input-type=module','-'],f)}
console.log(data)
fs.writeFileSync(process.argv[2],JSON.stringify(data,null,2)+'\n',{flag:'wx'})


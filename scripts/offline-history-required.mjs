#!/usr/bin/env node
// Public fixtures only. Exercise the production IPC, transcript writer and archive
// against temporary files and an in-memory DB. No renderer, transport or real profile.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { createRequire, Module } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import initSql from 'sql.js'
import 'tsx/cjs'
const require = createRequire(import.meta.url), load = Module._load
const root = mkdtempSync(join(tmpdir(), 'eg-offline-dialog-'))
const SQL = await initSql()
const db = new SQL.Database()
const entry = {id:'task',sdkSessionId:'local-test',projectId:'p',workspaceId:'workspace',goalId:'g',workItemId:'a',
  cwd:root,model:'m',providerId:'sim',title:'local title',engine:'anthropic',createdAt:1000,updatedAt:2000}
let history = [entry], sessions = [], ready = false, selectable = false, unavailable = false
let role = 'main', taskId, destroyed = false, beforeRead, trusted = true, reads = 0
const window = { isDestroyed:()=>destroyed }
const handlers = {}
Module._load = function(name, ...args) {
  if (name==='electron') return { app:{getPath:()=>root}, BrowserWindow:{fromWebContents:()=>window},
    ipcMain:{handle:(id,cb)=>{handlers[id]=cb}} }
  if(name==='../desktop-window-registry')return {desktopWindowRole:()=>role}
  if(name==='../task-window')return {taskSessionForWindow:()=>taskId}
  if(name==='./workflow-ledger-handlers')return {assertTrustedWorkflowLedgerSender:()=>assert(trusted)}
  if(name==='../sessionManager')return {sessionManager:{list:()=>sessions,subscribe:()=>{},whenInitialized:async()=>{}}}
  if(name==='../activity/activity-runtime')return {}
  if(name==='../history')return {listHistory:()=>history}
  if(name==='../providers')return {getProvider:id=>!unavailable&&id==='sim'?{name:'Test'}:undefined,
    providerIsReady:()=>ready,toView:()=>({credentialSelectable:selectable})}
  if(name==='../task/task-snapshot')return {readTaskSnapshotDatabase:async(dir,fn)=>{
    assert.equal(dir,root);reads++;beforeRead?.();return fn(db)
  }}
  return load.call(this,name,...args)
}
const {TranscriptWriter,transcriptFile}=require('../src/main/transcript.ts')
const {archiveConversationLedgerEntries:archive,conversationLedgerArchiveIdentity:identity,verifyConversationLedgerArchive:verify}=
  require('../src/main/task/conversation-ledger-store.ts')
const {recentConversation}=require('../src/main/activity/recent-conversation.ts')
const {registerActivityIpc}=require('../src/main/ipc/activity-handlers.ts')
Module._load=load
registerActivityIpc()
const handler=handlers['history:offlineRecord'], call=(id='task')=>handler({sender:{id:1}},id)
const checks=[]
const check=(name,actual,expected)=>{assert.deepEqual(actual,expected,name);checks.push(name)}
const writer=new TranscriptWriter(entry.sdkSessionId)
const save=reason=>archive(db,identity(entry),writer.readAll(),reason)
writer.next({kind:'user-message',messageId:'q1',text:'Original'})
writer.next({kind:'assistant-message',blocks:[{type:'text',text:'Reply'},{type:'thinking',thinking:'not displayed'}]})
writer.next({kind:'checkpoint',scope:'chat',messageId:'chat:q1',userMessageId:'q1'})
save('initial')
const revert=writer.captureChatRevision('chat:q1','q2')
const marker={kind:'checkpoint-restore',mode:'chat',filesChanged:[],messageId:'chat:q1'}
assert(writer.restore('chat:q1',marker).plan.ok)
writer.next({kind:'user-message',messageId:'q2',text:'Other draft\nsecond line'})
save('checkpoint_restore')
assert(revert())
writer.next({...marker,messageId:'chat:q2',revertedRevision:true})
save('checkpoint_restore')
const before=verify(db), transcript=readFileSync(transcriptFile(entry.sdkSessionId))
const view=await call()
check('exact projection and draft',view,{sessionId:'task',sdkSessionId:'local-test',providerId:'sim',title:entry.title,providerName:'Test',
  messages:[{role:'user',text:'Original',revisionDraft:'Other draft\nsecond line'},{role:'assistant',text:'Reply'}],pendingReview:false,truncated:false})
unavailable=true
check('absent provider still permits reading local messages',(await call())?.messages,view.messages)
unavailable=false;ready=true
check('working connection',await call(),null)
ready=false;selectable=true
check('selectable account',await call(),null)
selectable=false
for(const id of ['', 12, {}, 'other',' task','task '])check('reject id '+JSON.stringify(id),await call(id),null)
for(const field of ['workspaceId','projectId','goalId','workItemId','providerId','model','engine','cwd','sdkSessionId']){
  history=[{...entry,[field]:'wrong'}];check('reject changed '+field,await call(),null)
}
history=[entry,{...entry,id:'alias'}]
check('duplicate SDK identity',await call(),null)
history=[entry,{...entry,sdkSessionId:'second'}]
check('duplicate local identity',await call(),null)
history=[entry]
for(const meta of [{id:'task'},{id:'other',sdkSessionId:'local-test'}]){
  sessions=[{...meta,status:'idle'}];check('active '+meta.id,await call(),null)
}
sessions=[];role='task';taskId='other'
check('foreign task window',await call(),null)
taskId='task';check('same task window',await call(),view)
let count=reads;role='other'
await assert.rejects(call());role='main';trusted=false;await assert.rejects(call());trusted=true
check('untrusted senders never read DB',reads,count)
beforeRead=()=>{destroyed=true}
check('sender closes before read',await call(),null);destroyed=false
beforeRead=()=>{sessions=[{...entry,status:'starting'}]}
check('session activated while waiting',await call(),null);sessions=[]
beforeRead=()=>{history=[]}
check('history removed while waiting',await call(),null);history=[entry]
beforeRead=()=>{ready=true}
check('connection repaired while waiting',await call(),null);ready=false;beforeRead=null
db.run('SAVEPOINT incompletedraft')
db.run("UPDATE conversation_ledger_generations SET archive_head_digest='unavailable' WHERE generation=2")
check('failed draft cannot hide safe original',(await call()).messages,[{role:'user',text:'Original'},{role:'assistant',text:'Reply'}])
db.run('ROLLBACK TO incompletedraft');db.run('RELEASE incompletedraft')
db.run('SAVEPOINT incomplete')
db.run("UPDATE conversation_ledger_generations SET archive_head_digest='unavailable' WHERE generation=3")
check('unverified original hidden',await call(),null)
db.run('ROLLBACK TO incomplete');db.run('RELEASE incomplete')
check('no database change',verify(db),before)
check('no transcript change',readFileSync(transcriptFile(entry.sdkSessionId)),transcript)
writer.next({kind:'user-message',messageId:'q3',text:'not yet archived'})
check('transcript changed without archive',await call(),null)
const messages=Array.from({length:110},(_,i)=>({event:{kind:'user-message',messageId:'m'+i,text:String(i)}}))
const batch=recentConversation(messages)
check('last 100',[batch.truncated,batch.messages.length,batch.messages[0].text],[true,100,'10'])
const long=recentConversation([{event:{kind:'user-message',messageId:'long',text:'a'.repeat(200001)}}],()=>assert.fail('clipped'))
check('no partial draft on clipped message',[long.truncated,long.messages[0].text.length,long.messages[0].revisionDraft],[true,200000,undefined])
const dedup=recentConversation([{event:{kind:'assistant-message',blocks:[{type:'text',text:'answer'}]}},
 {event:{kind:'turn-result',resultText:'answer'}},{event:{kind:'tool-result',text:'not displayed'}}])
check('no duplicate result or raw tools',dedup.messages,[{role:'assistant',text:'answer'}])
const echo=recentConversation([{event:{kind:'user-message',text:'echo'}},{event:{kind:'turn-result',resultText:'echo'}}])
check('reply matching question retained',echo.messages,[{role:'user',text:'echo'},{role:'assistant',text:'echo'}])
const textPart=text=>({event:{kind:'assistant-message',blocks:[{type:'text',text}]}})
const end=(resultText,isError=false)=>({event:{kind:'turn-result',resultText,isError}})
const parts=recentConversation([textPart('A'),{event:{kind:'tool-result'}},textPart('B'),end('AB'),
  textPart('C\n'),end('C'),end('transport error',true),end('another answer')])
check('do not repeat aggregate output or attribute errors to assistant',parts.messages.map(m=>m.text),['A','B','C\n','another answer'])
const empty=recentConversation([{event:{kind:'user-message',text:'🐦'}},textPart('a'.repeat(199999))])
check('no empty bubble for truncated emoji',[empty.truncated,empty.messages.length],[true,1])
const cut=recentConversation([{event:{kind:'user-message',text:'🐦'+'a'.repeat(199999)}}])
check('no dangling surrogate at clip boundary',[cut.truncated,cut.messages[0].text.length,cut.messages[0].text[0]],[true,199999,'a'])
writer.next({kind:'checkpoint',scope:'chat',messageId:'chat:q3',userMessageId:'q3'})
for(let i=0;i<48;i++){
  writer.next({kind:'user-message',messageId:'older'+i,text:'Question '+i})
  writer.next({kind:'checkpoint',scope:'chat',messageId:'chat:older'+i,userMessageId:'older'+i})
}
save('append')
const undo=writer.captureChatRevision('chat:older42','later')
assert(writer.restore('chat:older42',{...marker,messageId:'chat:older42'}).plan.ok)
writer.next({kind:'user-message',messageId:'later',text:'Latest draft'})
save('checkpoint_restore')
assert(undo())
writer.next({...marker,messageId:'chat:later',revertedRevision:true})
save('checkpoint_restore')
const prepare=db.prepare
let scans=0
db.prepare=function(sql,...rest){
  if(/FROM conversation_ledger_events\s+WHERE sdk_session_id = \? AND generation = \?/i.test(sql))scans++
  return prepare.call(this,sql,...rest)
}
const many=await call()
db.prepare=prepare
check('two rollback markers for fifty questions',many.messages.filter(m=>m.revisionDraft).map(m=>[m.text,m.revisionDraft]),
  [['Original','Other draft\nsecond line'],['Question 42','Latest draft']])
check('one current and two pairs of generation reads',scans,5)
db.close()
console.log('Offline history:',checks.length,'passed')
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify({checks},null,2)+'\n',{flag:'wx'})

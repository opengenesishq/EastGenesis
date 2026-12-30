'use strict'
// Syntax only plus a few pure selection functions. No application, build, real ledger, network or user profile.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const ts = require('typescript')
const { createHash } = require('node:crypto')
const root = path.resolve(process.argv[2] || '.')
const spec = require('./inputs.json')
const hash = value => createHash('sha256').update(value).digest('hex')
const read = key => fs.readFileSync(path.join(root,key),'utf8')
let parsed=0
for(const [key,info] of Object.entries(spec.files)) {
  const s=read(key)
  assert.equal(hash(s),info.after,key)
  if(!key.endsWith('.css')){
    const tree=ts.createSourceFile(key,s,ts.ScriptTarget.Latest)
    assert.deepEqual(tree.parseDiagnostics.map(x=>x.messageText),[],key)
    parsed++
  }
}
assert.equal(hash(fs.readFileSync(path.join(__dirname,'navigation.patch'))),spec.patchSha256)
const transpile = source => ts.transpileModule(source, { compilerOptions:{ target:ts.ScriptTarget.ES2022,
  module:ts.ModuleKind.CommonJS }}).outputText
const ledger=read('src/main/budget/request-budget-store.ts')
const part=(s,a,b)=>{
  const start=s.indexOf(a), stop=s.indexOf(b,start)
  assert(start>=0 && stop>start)
  return s.slice(start,stop)
}
const own=part(ledger,'function taskOwnerDigest(', 'function chargeRow(')
const select=part(ledger,'export function pendingChargeTasks(', 'export function listOwnCharges(')
const fake={sessions:[],reservations:[]}
const local={}
const body=transpile(own+'\n'+select)
new Function('exports','hash','readBudgetDocument',body)(local,value=>hash(JSON.stringify(value)),()=>fake)
const make=(id,goalId='g',projectId='p')=>({sessionId:id,sdkSessionId:'sdk-'+id,projectId,goalId,workItemId:'w-'+id,createdAt:101})
const origin=make('parent')
const entities=['a','b','retry','closed','confirmed','other','foreign','shared','unverified'].map(id=>
  make(id,id==='other'?'g2':'g',id==='foreign'?'p2':'p'))
for(const e of entities) {
  const k=e.sessionId
  fake.sessions.push({key:k,sessionIds:k==='shared'?[k,'alias']:[k],sdkSessionId:e.sdkSessionId,
    aggregateBudgetIds:['goal:'+e.projectId+':'+e.goalId]})
  if(k==='retry') continue
  fake.reservations.push({sessionKey:k,status:k==='closed'?'released':k==='confirmed'?'settled':'unknown',createdAt:102,
    actualUsd:k==='confirmed'?.07:undefined,
    taskOwnerDigest:k==='unverified'?'bad':hash(JSON.stringify([k,e.createdAt,e.projectId,e.goalId,e.workItemId]))})
}
fake.reservations.push({...fake.reservations[0]})
const links = items => local.pendingChargeTasks('',origin,items)
assert.deepEqual(links([...entities,entities[0]]),[
  {sessionId:'a',createdAt:101,pending:2},{sessionId:'b',createdAt:101,pending:1}])
for(const change of [{createdAt:4},{workItemId:'wrong'},{sdkSessionId:'wrong'},{projectId:'p2'},{goalId:'g2'}]){
  assert.deepEqual(links([{...entities[0],...change}]),[])
}
const routing=read('src/main/session-routing-control.ts')
const block=part(routing,"  if (result.status !== 'ready') {","  return { capture, result, rules }")
const classify=new Function('result',transpile('class SessionRoutingBudgetError extends Error {}\ntry {\n'+block+
  '\nreturn "ok"\n} catch (err) {return err instanceof SessionRoutingBudgetError ? "budget" : "other"}'))
const budget={code:'HARD_CONSTRAINT_EXCLUDED',path:'$.budget',message:'fixture'}
const provider={code:'TARGET_UNAVAILABLE',path:'$.selection',message:'fixture'}
assert.equal(classify({status:'ready',diagnostics:[]}), 'ok')
assert.equal(classify({status:'blocked',diagnostics:[budget]}),'budget')
for(const rows of [[],[provider],[budget,provider],[{...budget,path:'$.selection'}],[{...budget,code:'INVALID_VALUE'}]]) {
  assert.equal(classify({status:'blocked',diagnostics:rows}), 'other')
}
const ipc=read('src/main/ipc.ts')
assert.equal(ipc.split('if (!(error instanceof SessionRoutingBudgetError)) throw error').length-1,2)
console.log('Syntax:',parsed,'TS/TSX files. In-memory ownership, navigation selection and routing classification passed.')

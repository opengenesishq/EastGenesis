'use strict'
// Exercise the production permission gate independently of the writer fixtures.
// Only Electron app paths and the locally scripted operator are substituted.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { Module, createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const tree = fs.realpathSync(process.argv[2])
const output = path.resolve(process.argv[3])
assert(!fs.existsSync(output))
const load = createRequire(path.join(tree, 'package.json'))
load('tsx/cjs')
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'eg-csv-permission-'))
const env = load('./scripts/session-restart-loopback-required.cjs').profileEnvironment(root,0)
Object.assign(process.env,env)
globalThis.fetch = async () => { throw Error('This test is offline') }
const profile = env.CAOGEN_USER_DATA_DIR
const original = Module._load
Module._load = function(name,...args) {
  if (name === 'electron') return { app: { getPath:() => profile, isPackaged:false, getAppPath:() => tree } }
  return original.call(this,name,...args)
}
const { NativeToolRuntime } = load('./src/main/native-tool-runtime.ts')
const { updateSettings } = load('./src/main/settings.ts')
const { taskRuntimeRegistry } = load('./src/main/task/task-runtime-registry.ts')
const { buildTaskSnapshot, saveTaskSnapshot } = load('./src/main/task/task-snapshot.ts')
const { TaskExecutionAuthorityStore, taskExecutionAuthorityBindingDigest } = load('./src/main/permission/task-execution-authority-store.ts')
const { reduceTaskRunEvent } = load('./src/main/task/task-run.ts')
const { reduceTaskExecutionEvent } = load('./src/main/task/task-execution.ts')
Module._load = original

const text = '读取 report.csv，按区域汇总已入账的净额，生成可编辑周报 report.docx 和汇报 report.pptx。'
const csv = '区域,状态,净额\nA,已入账,0.10\nA,已入账,0.20\nB,未到期,42.99\n'
const rule = { sheet:'小数核对', group_by:'区域', sum:'净额', filter_column:'状态', filter_value:'已入账', total_label:'总计' }
const names = ['create_document','create_presentation']
const files = ['report.docx','report.pptx']
async function setup(id,denyRead=false) {
  const cwd = path.join(root,id)
  fs.mkdirSync(cwd)
  const source = path.join(cwd,'report.csv')
  fs.writeFileSync(source,csv,{flag:'wx'})
  const permissionRules = names.map((toolPattern,i) => ({
    id:'office-'+i, effect:'allow', enabled:true, toolPattern, pathPattern:files[i], commandPattern:'',
    networkHostPattern:'',guiApplicationPattern:'',guiWindowPattern:'',mcpToolPattern:'',mcpArgumentPointer:'',
    mcpArgumentPattern:'',capabilityScope:['workspaceWrite'],requirePostcondition:false,riskOperator:'exact'
  }))
  if(denyRead) permissionRules.push({ ...permissionRules[0], id:'deny-source', effect:'deny',
    toolPattern:'read_file', pathPattern:'report.csv', capabilityScope:[] })
  updateSettings({ language:'zh', limitedFileExecutionEnabled:true, sandboxMode:'restrictedLocal', permissionRules,
    permissionDenylist:'bash\nweb_search\nweb_fetch\nbrowser_*\nmodel_plan\ngenesis_orchestrate' })
  const meta = { id, cwd, model:'offline', engine:'openai', providerId:'fixture', title:id, sdkSessionId:id,
    status:'idle', routingScope:'fixed', taskStrategy:'execute', permissionMode:'default', costUsd:0,
    createdAt:Date.now(), contextTokens:0, taskExecutionAuthorityRequired:true,
    usage:{input:0,output:0,cacheRead:0,cacheCreation:0}, digitalWorkerBinding:{kind:'unscoped'} }
  const run = { schemaVersion:1, id:'run-'+id, sessionId:id, taskId:id, status:'executing', revision:1, attempt:1,
    recoveryCount:0, createdAt:meta.createdAt, updatedAt:meta.createdAt, steps:[], toolExecutions:[], effects:[],
    digitalWorkerBinding:{kind:'unscoped'} }
  const authority = new TaskExecutionAuthorityStore(profile)
  const grant = authority.grant(meta, { expectedRevision:0, expectedBindingDigest:taskExecutionAuthorityBindingDigest(meta),
    pathPatterns:files, allowedWriteTools:names },'local-user:office-test')
  await saveTaskSnapshot(buildTaskSnapshot({meta,run,transcript:[],lastSeq:0,eventCount:0,reason:'created'}),profile)
  taskRuntimeRegistry.set(id,run)
  let serial = 0
  const emit = event => {
    const now = Date.now()
    const current = reduceTaskExecutionEvent(taskRuntimeRegistry.get(id),event,cwd,now)
    taskRuntimeRegistry.set(id,reduceTaskRunEvent(current,event,now))
    if(event.kind === 'permission-request') runtime.respondPermission(event.request.requestId,true)
  }
  const runtime = new NativeToolRuntime(meta,emit)
  runtime.beginFileTurn(text)
  const call = async (name,input) => {
    const toolUseId = id + '-' + ++serial
    runtime.checkChoiceBatch([{name}])
    emit({kind:'tool-start',toolUseId,name})
    emit({kind:'assistant-message',blocks:[{type:'tool_use',id:toolUseId,name,input}]})
    const result = await runtime.executeToolWithPermission(name,input,toolUseId)
    emit({kind:'tool-result',toolUseId,content:result.output,isError:!result.ok,permissionOutcome:result.permissionOutcome,effectStatus:result.effectStatus})
    return result
  }
  return {
    read:async () => { const res = await call('read_file',{path:'report.csv'});assert(res.ok,res.output);assert.equal(res.output,csv) },
    edit:() => fs.writeFileSync(source,csv.replace('0.20','0.25')),
    revoke:() => authority.revoke(meta,{expectedRevision:grant.revision},'local-user:office-test'),
    receipt:() => runtime.turnReceipts().fileReceipt,
    exists:i => fs.existsSync(path.join(cwd,files[i])),
    create:(i,more={}) => call(names[i],{path:files[i],title:'净额周报',source_refs:['report.csv'],csv_summary:rule,
      ...(i ? { slides:[{title:'已入账',body:'{{csv_summary}}'}] } : { paragraphs:['{{csv_summary}}'] }),...more})
  }
}
const rows = []
async function test(name,fn) {
  try { await fn(); rows.push({name,passed:true}) }
  catch (error) {
    rows.push({name,passed:false,error:String(error.message).slice(0,280)})
    process.exitCode = 1
  }
}
async function main() {
  for (const [i,kind] of names.entries()) {
    for (const key of ['unread','deny','drift','forged','revoked']) await test(kind+'-'+key,async () => {
      const f = await setup(kind+'-'+key,key==='deny')
      if (!['unread','deny'].includes(key)) await f.read()
      if (key==='drift') f.edit()
      if (key==='revoked') f.revoke()
      const result = await f.create(i,key==='forged' ? {fileReadSha256:createHash('sha256').update(csv).digest('hex')} : {})
      assert.equal(result.ok,false)
      const reason = {unread:/请先用 read_file/,deny:/允许读取的工作区来源/,drift:/本轮读取的版本不符/,forged:/主进程核对/,revoked:/撤销|变更/}[key]
      assert.match(result.output,reason)
      assert(!f.exists(i))
    })
  }
  await test('same-rules',async () => {
    const f = await setup('same-rules')
    await f.read()
    const written = []
    for(const i of [0,1]) {
      const result = await f.create(i)
      assert(result.ok,result.output)
      assert.equal(result.effectStatus,'confirmed')
      assert(f.exists(i))
      const proof = JSON.parse(result.output).csvVerification
      assert.equal(proof.total,0.3)
      assert(proof.blockVerified)
      written.push(proof.summaryDigest)
    }
    assert.equal(written[0],written[1])
    assert.equal(f.receipt().confirmed,2)
  })
  await test('different-rules',async () => {
    const f = await setup('different-rules')
    await f.read()
    const first = await f.create(1)
    assert(first.ok,first.output)
    const other = await f.create(0,{csv_summary:{...rule,filter_value:'未到期'}})
    assert(!other.ok && !f.exists(0))
    assert.match(other.output,/同名报表/)
    assert.equal(f.receipt().confirmed,1)
  })
  const result = { scope:'NativeToolRuntime with isolated Electron paths and synthetic approvals', passed:rows.filter(row=>row.passed).length, total:rows.length, rows }
  fs.writeFileSync(output, JSON.stringify(result,null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify(result))
}
main().catch(error => { console.error(error);process.exitCode=1 })

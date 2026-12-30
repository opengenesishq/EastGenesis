'use strict'
// The runner copies this file to the root of a fresh matrix clone. Use that
// clone's compiled engine, normal storage, isolated profile and loopback only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createServer} = require('node:http')
const {profileEnvironment, withDesktop, desktop, listen} = require('./scripts/session-restart-loopback-required.cjs')
const {step} = require('./scripts/workbench-continuity-local-model.cjs')
const model = 'meter-loopback'
const state = {posts:0, exits:[], rejected:0, stage:'prepare'}
const profile = path.join(__dirname,'meter-profile')
const fixture = 'DRAFT_CURRENT\n'
const source = '草稿 乙.txt'
const respond = async(req,res) => {
  if (req.headers.authorization || req.headers['x-api-key']) throw Error('Unexpected authorization')
  if (req.method==='GET' && req.url==='/v1/models') {
    res.writeHead(200,{'content-type':'application/json'})
    return res.end(JSON.stringify({data:[{id:model,object:'model'}]}))
  }
  assert(req.url==='/v1/chat/completions' && req.method==='POST' && state.posts<2)
  const parts=[]
  for await (const part of req) parts.push(part)
  const raw=Buffer.concat(parts).toString('utf8'), body=JSON.parse(raw)
  assert(body.stream && body.stream_options?.include_usage)
  const n=++state.posts
  assert.equal(raw.includes('DRAFT_CURRENT'),n===2)
  const tool=n===1?'read_file':'write_file'
  const input=n===1?{path:source}:{path:'plan.txt',content:'blue,4'}
  assert(body.tools?.some(t=>t.function?.name===tool))
  res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache'})
  const send = event=>res.write('data: '+JSON.stringify({id:'chatcmpl-'+n,object:'chat.completion.chunk',model,...event})+'\n\n')
  send({choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'meter_'+n,type:'function',
    function:{name:tool,arguments:JSON.stringify(input)}}]},finish_reason:null}]})
  send({choices:[{index:0,delta:{},finish_reason:n===1?'tool_calls':'length'}]})
  const usage=n===1?{prompt_tokens:948,completion_tokens:21}:{prompt_tokens:1205,completion_tokens:1400}
  send({choices:[],usage})
  if (n===2) send({choices:[],usage})
  res.end('data: [DONE]\n\n')
}
async function main() {
  assert(fs.existsSync(path.join(__dirname,'manifest.json')))
  assert(!fs.existsSync(profile))
  const server=createServer((req,res)=>respond(req,res).catch(()=>{
    state.rejected++
    if(!res.headersSent)res.writeHead(400)
    res.end()
  }))
  const port=await listen(server)
  const env=profileEnvironment(profile,port)
  env.EG_SILENT_TEST='1'
  env.EG_DESK_RENDER='1'
  const dir=path.join(env.USERPROFILE,'Documents')
  fs.writeFileSync(path.join(dir,source),fixture,{flag:'wx'})
  try {
    await withDesktop(env,state,async(_browser,page)=>{
      state.stage='create-session'
      const id=await page.evaluate(async({cwd,port,model})=>{
        const api=window.agentDesk
        if ((await api.listProviders()).length || (await api.listSessions()).length) throw Error('Isolation failed')
        const p=await api.createProvider({name:'Meter fixture',authMode:'none',engine:'openai',openaiProtocol:'chat',
          baseUrl:'http://127.0.0.1:'+port+'/v1',models:[model],
          advancedConfig:{schemaVersion:1,runtime:{maxOutputTokens:1400},
            modelProfiles:[{model,contextWindow:16384,capabilities:['text','tools'],
              pricing:{currency:'USD',inputPerMillion:4,outputPerMillion:8,source:'user'}}]}})
        if (!p.ready||p.hasToken) throw Error('Unexpected provider')
        const rule={id:'meter-file',enabled:true,effect:'allow',toolPattern:'write_file',pathPattern:'plan.txt',
          commandPattern:'',networkHostPattern:'',guiApplicationPattern:'',guiWindowPattern:'',mcpToolPattern:'',
          mcpArgumentPointer:'',mcpArgumentPattern:'',requirePostcondition:false,riskOperator:'exact',capabilityScope:['workspaceWrite']}
        await api.updateSettings({language:'zh',notificationsEnabled:false,guiAutomationEnabled:false,failoverEnabled:false,
          defaultProviderId:p.id,defaultModel:model,limitedFileExecutionEnabled:true,permissionRules:[rule],
          permissionDenylist:'bash\nweb_search\nweb_fetch\nbrowser_*\nmcp_*\ntask_dispatch_dag\ngenesis_orchestrate'})
        const m=await api.createSession({cwd,engine:'openai',providerId:p.id,model,routingScope:'fixed',taskStrategy:'execute',
          title:'Meter check',unassigned:true})
        return m.id
      },{cwd:dir,port,model})
      await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(s=>s.id===id&&s.status==='idle'),
        {timeout:20000,polling:100},id)
      state.stage='two-requests'
      const turn=await step(page,id,'先读取“'+source+'”。新建 plan.txt，一行，英文逗号分隔颜色和数量。写完读回。',0)
      state.stage='turn-result'
      state.tools=turn.tools.map(t=>t.name)
      state.errorIsLimit=turn.status==='error' && /长度上限/.test(turn.error)
      state.pending=turn.pending
      state.usage=await page.evaluate(async id=>(await window.agentDesk.getTranscript(id)).findLast(r=>r.event.kind==='turn-result')?.event.usage,id)
    },__filename)
    state.stage='on-disk'
    state.noWrite=!fs.existsSync(path.join(dir,'plan.txt')) && fs.readFileSync(path.join(dir,source),'utf8')===fixture
    assert(state.errorIsLimit && state.noWrite && state.posts===2 && state.rejected===0 && state.pending===0)
    assert.deepEqual(state.tools,['read_file'])
    assert.deepEqual(state.exits,[0])
    state.stage='captured'
    fs.writeFileSync(path.join(__dirname,'meter-raw.json'),JSON.stringify(state,null,2)+'\n',{flag:'wx'})
  } finally {
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop({showAssistIndicators:true})
else if(require.main===module)main().catch(()=>{
  console.error(JSON.stringify({stage:state.stage,posts:state.posts,rejected:state.rejected,exits:state.exits}))
  process.exitCode=1
})

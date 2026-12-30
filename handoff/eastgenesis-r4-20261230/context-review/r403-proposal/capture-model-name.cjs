'use strict'
// This preloader runs ONLY in an isolated copy of the offline four-case lab.
// It never saves requests, headers, process environments or server logs.
// Node's diagnostic hooks observe the already-running, fixed model child.
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const dc=require('node:diagnostics_channel')
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const [,,folder,flag,...keys]=process.argv
assert.equal(path.resolve(process.argv[1]),path.resolve('scripts/context-meaning-local-model.cjs'))
assert.equal(flag,'--all')
assert.deepEqual(keys,['harbor','archive','museum','depot'])
assert(!process.versions.electron && !process.env.NODE_OPTIONS?.includes('capture-model.cjs'))
const root=fs.realpathSync('.')
const data=path.resolve(folder)
const temp=fs.realpathSync(require('node:os').tmpdir())
const tempPath=path.relative(temp,root)
assert((tempPath&&!tempPath.startsWith('..')&&!path.isAbsolute(tempPath))||
  (path.dirname(temp)===root&&/^tmp$/i.test(path.basename(temp))),'Use the temporary offline evaluation copy')
assert.equal(path.dirname(data),path.resolve('.'))
assert(!fs.existsSync(data) && !fs.existsSync(data+'.model-review'),'Require a new temporary results folder')
assert(fs.existsSync('manifest.json') && path.resolve(__dirname,'../../..')!==root,'Requires an isolated build')
const pins={
  'scripts/context-meaning-local-model.cjs':'2bd009929730674738b84a017625ff17607c64110f55351e8823fb53fe7be2f9',
  'scripts/local-inference-lab.cjs':'8e78af2368ffa5a22738e17b207765728fbfa3170d0a34b33c38079bc153ee6a',
  'scripts/fixtures/context-choice-r4.json':'a5771b3b681aceb6e3c7777003410128b5e302cdc52b25f6bc27571b5a3c4366'
}
const manifest=JSON.parse(fs.readFileSync('manifest.json','utf8').replace(/^\uFEFF/,''))
// R402 only adds an observation for the sealed source correction event.
if(manifest.files['scripts/context-meaning-local-model.cjs']==='8a2d91a977ca6b3000d7664c26f1e1e7a71367cc7c335348937002a1240fafad')
  pins['scripts/context-meaning-local-model.cjs']=manifest.files['scripts/context-meaning-local-model.cjs']
for(const [file,digest] of Object.entries(pins)){
  assert.equal(sha(fs.readFileSync(file)),digest)
  assert.equal(manifest.files[file],digest)
}
assert.equal(manifest.inputGroupDigest,'f66ec3a35cbe97d9a88a1a3fd74b18094a38d91592b3bbbb8f72f66db1f6fe5f')
const cases=require('./a02/cases.json')
const exe=process.env.EG_LLAMA_EXE, weights=process.env.EG_LLAMA_GGUF
assert(exe&&weights&&path.isAbsolute(exe)&&path.isAbsolute(weights))
const model=path.basename(weights,'.gguf')
let port,child,active,armed,output
function watchChild({process:proc}){
  if(!armed||child||proc?.spawnfile!==exe) return
  const args=proc.spawnargs
  const get=k=>args[args.indexOf(k)+1]
  if(get('--host')!=='127.0.0.1'||get('-m')!==weights||get('-a')!==model||!args.includes('--offline'))return
  const actual=Number(get('--port'))
  if(!Number.isInteger(actual)||actual<1||actual>65535)return
  child=proc
  port=actual
}
function readCompletion(body,stream){
  if(!stream) return JSON.parse(body).choices[0].message.content
  const pieces=[]
  for(const line of body.split(/\r?\n/)){
    if(!line.startsWith('data:'))continue
    const chunk=line.slice(5).trim()
    if(!chunk||chunk==='[DONE]')continue
    const part=JSON.parse(chunk).choices?.[0]?.delta?.content
    if(typeof part==='string')pieces.push(part)
  }
  return pieces.join('')
}
function watchResponse({request,response}){
  const row=active
  if(!armed||!row||!child?.pid||child.killed||child.exitCode!==null||!port||
     request.method!=='POST'||request.path!=='/v1/chat/completions'||request.host!=='127.0.0.1'||
     response.statusCode!==200||response.socket?.remoteAddress!=='127.0.0.1'||response.socket.remotePort!==port)return
  active=undefined
  const chunks=[]
  let size=0
  response.on('data',b=>{size+=b.length;if(size<=2_097_152)chunks.push(b)})
  response.once('end',()=>{
    try{
      assert(size>0&&size<=2_097_152)
      const body=Buffer.concat(chunks)
      const text=readCompletion(body.toString('utf8'),row.stream)
      assert(typeof text==='string'&&text.length<=32768)
      fs.writeFileSync(path.join(output,row.key+'-'+row.n+'.json'),
        JSON.stringify({...row,responseSha256:sha(body),textSha256:sha(text),text})+'\n',{flag:'wx',mode:0o600})
    }catch{console.error('Observation unavailable for synthetic response',row.key,row.n)}
  })
}
const lab=require(path.resolve('scripts/local-inference-lab.cjs'))
const original=lab.withInference
lab.withInference=async (dir,run)=>{
  assert.equal(path.resolve(dir),data)
  assert(!armed && !fs.existsSync(data))
  output=data+'.model-review'
  fs.mkdirSync(output,{mode:0o700})
  armed=true
  dc.subscribe('tracing:child_process.spawn:start',watchChild)
  dc.subscribe('http.client.response.finish',watchResponse)
  try{
    return await original(dir,async (actual,serve)=>{
      assert.equal(actual,model)
      assert(port&&child?.pid,'Expected local model child was not observed')
      return run(actual,async(result,operation,record)=>{
        const key=result.key
        assert(keys.includes(key) && result.script===pins['scripts/context-meaning-local-model.cjs'])
        const c=cases[key]
        let scoped=false
        try{
          return await serve(result,operation,(post,body)=>{
            record(post,body)
            active=undefined
            const turn=Number(post.stage.replace('turn-',''))
            const text=body.messages.at(-1)?.content
            if(body.model!==model||!Number.isInteger(turn)||turn<0||turn>3||typeof text!=='string')return
            const row={key,n:post.n,stage:post.stage,stream:body.stream,build:manifest.inputGroupDigest,
              model,requestSha256:sha(JSON.stringify(body))}
            if(body.stream){
              if(!text.endsWith(turn===3?c.query:c.ack))return
              if(turn===0)scoped=c.first.every(s=>text.includes(s))
              const json=text.split('\n').find(s=>s.startsWith('{"goalRevision":'))
              if(json){
                const contract=JSON.parse(json)
                row.contract={goalRevision:contract.goalRevision,planVersion:contract.planVersion,
                  objectiveMatches:contract.objective===(turn?c.amendment:c.objective),
                  forbiddenMatches:Array.isArray(contract.forbiddenActions)&&contract.forbiddenActions.includes(c.forbidden)}
              }
            }
            // The proposal records only hashes, ranges and comparison flags.
            // Do not retain prompts, credentials or user text.
            const here = text.split('\n').filter(s=>s.startsWith('{"nameSource":"objective"'))
            const prior = body.messages.slice(0,-1).some(m=>String(m.content).includes('nameSource'))
            row.nameScope={count:here.length,prior}
            if(here.length===1) {
              try{
                const ref=JSON.parse(here[0])
                const current=JSON.parse(text.split('\n').find(s=>s.startsWith('{"goalRevision":')))
                row.nameScope={...row.nameScope,role:body.messages.at(-1).role,start:ref.start,end:ref.end,
                  literalDigest:sha(ref.literal),field:ref.field==='output',task:turn===3&&ref.literal===c.expected.output,
                  exact:current.objective.slice(ref.start,ref.end)===ref.literal,
                  revision:ref.goalRevision===current.goalRevision&&ref.planVersion===current.planVersion}
              }catch{row.nameScope.invalid=true}
            }
            if(scoped)active=row
          })
        }finally{active=undefined}
      })
    })
  }finally{
    armed=false
    dc.unsubscribe('tracing:child_process.spawn:start',watchChild)
    dc.unsubscribe('http.client.response.finish',watchResponse)
  }
}

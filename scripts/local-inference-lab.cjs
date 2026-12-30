'use strict'
// Offline evaluation harness. No downloads, user profile, tokens or remote fallback.
// A fresh native model process and an HTTP recorder bound only to IPv4 loopback.
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {createServer,request}=require('node:http')
const net=require('node:net')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const assert=require('node:assert/strict')
const {setTimeout:pause}=require('node:timers/promises')
const {listen,profileEnvironment}=require('./session-restart-loopback-required.cjs')

function write(dir,file,data){
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,file),JSON.stringify(data,null,2)+'\n')
}
function proxy(port,result,record,key) {
  const model=result.model
  const server=createServer(async(req,res)=>{
    function fail(code,reason) {
      result.rejected.push(reason)
      if(!res.headersSent)res.writeHead(code)
      res.end()
    }
    try {
      if(req.headers.origin||req.headers.authorization||req.headers['x-api-key'])return fail(403,'credentials or external origin')
      if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
      if(req.method!=='POST'||req.url!=='/v1/chat/completions'||result.posts.length>=15)return fail(400,'unexpected route or count')
      const chunks=[]
      for await(const chunk of req) chunks.push(chunk)
      const text=Buffer.concat(chunks).toString('utf8')
      const body=JSON.parse(text)
      if(body.model!==model||/ORIGINAL_PRIVATE_VALUE|data:image|data:audio|East test |win32:|\b[A-F0-9]{64}\b/.test(text))return fail(400,'wrong model or private content')
      const post={n:result.posts.length,tools:(body.tools||[]).map(t=>t.function.name),bytes:Buffer.byteLength(text)}
      record?.(post,body)
      result.posts.push(post)
      const start=performance.now()
      const forward=request({hostname:'127.0.0.1',port,path:'/v1/chat/completions',method:'POST',
        headers:{'content-type':'application/json',authorization:'Bearer '+key}},up=>{
        post.status=up.statusCode
        res.writeHead(post.status,{'content-type':up.headers['content-type']||'text/event-stream'})
        up.on('end',()=>{post.ms=Math.round(performance.now()-start)})
        up.on('error',()=>fail(502,'read'))
        up.pipe(res)
      })
      forward.setTimeout(90000,()=>forward.destroy())
      res.on('close',()=>{if(!res.writableFinished)forward.destroy()})
      forward.on('error',()=>{if(!res.destroyed)fail(502,'connection')})
      forward.end(text)
    }catch(e){fail(400,String(e.message).slice(0,160))}
  })
  return server
}
async function withInference(dir,run) {
  const exe=process.env.EG_LLAMA_EXE
  const weights=process.env.EG_LLAMA_GGUF
  assert(exe&&weights&&path.isAbsolute(exe)&&path.isAbsolute(weights)&&fs.statSync(exe).isFile()&&fs.statSync(weights).isFile(),'Supply absolute EG_LLAMA_EXE and EG_LLAMA_GGUF paths')
  const model=path.basename(weights,'.gguf')
  const address=net.createServer()
  const port=await listen(address)
  await new Promise(resolve=>address.close(resolve))
  const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-llama-')),port)
  env.LLAMA_API_KEY=require('node:crypto').randomUUID()
  const args=['--offline','--no-ui','--no-slots','--cors-origins','localhost','--no-agent','--jinja','-ngl','99','-c','16384','-np','1','--seed','412','--temp','0',
    '--host','127.0.0.1','--port',String(port),'-m',weights,'-a',model]
  fs.mkdirSync(dir,{recursive:true})
  const log=fs.openSync(path.join(dir,'inference.log'),'w')
  const child=spawn(exe,args,{env,cwd:path.dirname(exe),windowsHide:true,stdio:['ignore',log,log]})
  fs.closeSync(log)
  const exited=once(child,'exit')
  try{
    const deadline=Date.now()+90000
    while(true) {
      if(child.exitCode!==null||Date.now()>deadline)throw Error('Inference failed to start, check inference.log')
      try{
        if((await fetch('http://127.0.0.1:'+port+'/health',{signal:AbortSignal.timeout(1000)})).ok)break
      }catch{}
      await pause(300)
    }
    await run(model,async(result,operation,record)=>{
      result.model=model
      result.posts=[]
      result.rejected=[]
      const server=proxy(port,result,record,env.LLAMA_API_KEY)
      try{
        const listener=await listen(server)
        await operation(listener)
        assert(!result.rejected.length,'Unexpected local traffic')
        assert(result.posts.length && result.posts.every(p=>p.status===200),'Inference unavailable')
      }finally{server.closeAllConnections();server.close()}
    })
  }finally{
    if(child.exitCode===null)child.kill()
    await exited
  }
}
module.exports={withInference,write}

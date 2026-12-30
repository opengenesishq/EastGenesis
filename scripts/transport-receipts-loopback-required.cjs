'use strict'
// Test-owned images and documents, a fresh desktop profile and a disposable
// local listener. The listener never stores request content or authentication.
const {createHash,randomUUID}=require('node:crypto')
const {createServer}=require('node:http')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const assert=require('node:assert/strict')
const {desktop,profileEnvironment,listen,withDesktop,click,element}=require('./session-restart-loopback-required.cjs')
const {respond}=require('./workbench-followup-loopback-required.cjs')
const digest=raw=>'sha256:'+createHash('sha256').update(raw).digest('hex')
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const model='local-vision-probe'
const docText='OWNED_DOCUMENT_86-9'
const prompt='OWNED_ASK_42. Describe the picture. 请核对附件。'
const routes={chat:'/v1/chat/completions',responses:'/v1/responses',anthropic:'/v1/messages'}
async function run(protocol,mode){
  const result={protocol,mode,exits:[],wire:[]}, sample=randomUUID()
  const server=createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:model,object:'model'}]}))
    const chunks=[]
    for await(const chunk of req)chunks.push(chunk)
    if(req.method!=='POST'||req.url!==routes[protocol]||result.wire.length>=5){
      result.unexpected=true
      return res.writeHead(400).end()
    }
    const raw=Buffer.concat(chunks)
    const s=raw.toString('utf8')
    const n=result.wire.length
    const status=mode==='drop'||(mode==='retry'&&n===0)?null:mode==='refusal'?400:200
    result.wire.push({status,bodyDigest:digest(raw),bodyBytes:raw.length,prompt:s.includes(prompt),image:s.includes(png),document:s.includes(docText)})
    if(status===null)return res.destroy()
    if(status===400)return res.writeHead(400,{'content-type':'application/json'}).end(JSON.stringify({error:{message:'Fixture refused',type:'invalid_request_error'}}))
    respond(res,protocol,model,n,{text:'LOCAL_RESULT'})
  })
  const port=await listen(server)
  const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-transport-')),port)
  const cwd=path.join(env.USERPROFILE,'Documents')
  const image=path.join(cwd,'opaque.png'),document=path.join(cwd,'owned.txt')
  fs.writeFileSync(image,Buffer.from(png,'base64'),{flag:'wx'})
  fs.writeFileSync(document,docText,{flag:'wx'})
  let id
  try{
    await withDesktop(env,result,async(_browser,page)=>{
      const setup=await page.evaluate(async({cwd,port,model,protocol,sample})=>{
        const api=window.agentDesk
        if((await api.listSessions()).length||(await api.listProviders()).length)throw Error('Not isolated')
        const provider=await api.createProvider({name:'Local fixture',baseUrl:'http://127.0.0.1:'+port+'/v1',
          ...(protocol==='anthropic'?{engine:'anthropic',token:sample}:{engine:'openai',authMode:'none',openaiProtocol:protocol}),
          models:[model],advancedConfig:{schemaVersion:1,runtime:{maxOutputTokens:1200},modelProfiles:[{model,contextWindow:65536,capabilities:['text','tools','vision']}]}})
        if(!provider.ready)throw Error('Unavailable fixture')
        await api.updateSettings({language:'zh',defaultProviderId:provider.id,defaultModel:model,failoverEnabled:false,limitedFileExecutionEnabled:true,notificationsEnabled:false})
        const meta=await api.createSession({cwd,model,providerId:provider.id,routingScope:'fixed',engine:'openai',taskStrategy:'execute',title:'Transport fixture',unassigned:true})
        return {id:meta.id,cwd:meta.cwd}
      },{cwd,port,model,protocol,sample})
      assert.equal(path.resolve(setup.cwd),cwd)
      id=setup.id
      await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).find(s=>s.id===id)?.status==='idle',{timeout:20000},id)
      result.preview=await page.evaluate(async({id,mode,image,document,prompt})=>{
        const api=window.agentDesk
        const img=await api.copyImageAttachment(id,image)
        const doc=await api.copyDocumentAttachment(id,document)
        if(!img.ok||!doc.ok)throw Error('Cannot stage test attachments: '+(img.error??doc.error))
        const attached={text:prompt,images:[img],documents:[doc]}
        const all=await api.previewOutboundContext(id,attached)
        const payload=mode==='media'?attached:{text:prompt,images:[],documents:[]}
        const now=await api.previewOutboundContext(id,payload)
        const kinds=manifest=>manifest.items.filter(x=>x.decision==='included').map(x=>x.kind)
        const bound=mode==='stale'?all:now
        const reply=await api.sendMessageWithReceipt(id,{...payload,outboundPreviewDigest:bound.outboundPreviewDigest})
        return {accepted:reply.accepted,attached:kinds(all),current:kinds(now),previewChanged:all.outboundPreviewDigest!==now.outboundPreviewDigest,
          model:bound.receiver.model,blocked:bound.blocked}
      },{id,mode,image,document,prompt})
      if(mode!=='stale') {
        assert(result.preview.accepted,'Send not accepted')
        await page.waitForFunction(async id=>{
          const api=window.agentDesk
          const s=(await api.listSessions()).find(x=>x.id===id)
          return (s.status==='error'||s.status==='idle')&&(await api.getTranscript(id)).some(e=>e.event.kind==='turn-result')
        },{timeout:50000,polling:160},id)
      }else assert(!result.preview.accepted,'Stale preview should be refused')
      const review=await page.evaluate(async id=>{
        const api=window.agentDesk
        const view=await api.reviewSessionSources(id)
        const s=(await api.listSessions()).find(x=>x.id===id)
        return {receipts:view.receipts,status:s.status,omitted:view.omittedReceipts}
      },id)
      assert(![docText,png,'OWNED_ASK_42','opaque.png','owned.txt',sample,env.USERPROFILE].some(x=>JSON.stringify(review).includes(x)),'Metadata leak')
      result.review=review
    },__filename)
    assert(result.preview.attached.includes('image_attachment')&&result.preview.attached.includes('document_attachment'))
    assert.equal(result.preview.previewChanged,mode!=='media')
    assert(!result.unexpected)
    const receipts=result.review.receipts.slice().reverse()
    assert.equal(receipts.length,result.wire.length,'Physical request count')
    assert.equal(result.review.omitted,0)
    if(mode==='stale')assert.equal(receipts.length,0)
    else assert(receipts.length>=1,'No transport')
    for(const [n,r] of receipts.entries()){
      const actual=result.wire[n]
      assert.equal(r.status,actual.status)
      assert.equal(r.model,model)
      assert.equal(r.origin,'http://127.0.0.1:'+port)
      assert.equal(r.bodyBytes,actual.bodyBytes)
      assert.equal(r.bodyDigest,actual.bodyDigest)
      assert.equal(r.phase,'turn')
      assert.match(r.requestTag,/^[a-f0-9]{12}$/)
      assert(Number.isSafeInteger(r.elapsedMs)&&r.elapsedMs>=0)
      assert(actual.prompt,'Prompt omitted')
      assert.equal(actual.image,mode==='media','Image coverage')
      assert.equal(actual.document,mode==='media','Document coverage')
      for(const label of ['user_prompt','image_attachment','document_attachment']){
        assert.equal(r.sources.includes(label),result.preview.current.includes(label),label)
      }
    }
    if(mode==='retry')assert.equal(new Set(receipts.map(r=>r.requestTag)).size,1,'Retry grouping')
    if(mode==='drop'||mode==='refusal')assert.equal(result.review.status,'error')
    if(mode==='media'||mode==='text')assert.equal(result.review.status,'idle')
    if(mode==='media'||mode==='drop'||mode==='retry'){
      await withDesktop(env,result,async(_browser,page)=>{
        const card='[data-session-id="'+id+'"] .session-card-open'
        await element(page,card)
        await click(page,card)
        await element(page,'.composer-input')
        await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).some(x=>x.id===id),{timeout:20000},id)
        const read=await page.evaluate(async id=>(await window.agentDesk.reviewSessionSources(id)).receipts,id)
        assert.deepEqual(read,result.review.receipts)
        assert.equal(result.wire.length,read.length,'Restart triggered transport')
        result.reopened=true
      },__filename)
    }
    assert(result.exits.every(code=>code===0))
    result.passed=true
  }catch(error){
    result.reason=String(error.message).replaceAll(sample,'[hidden]').replaceAll(env.USERPROFILE,'[profile]').slice(0,240)
    process.exitCode=1
  }finally{
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
    delete result.windows
  }
  return result
}
async function main(){
  const dir=process.argv[2]?path.resolve(process.argv[2]):fs.mkdtempSync(path.join(os.tmpdir(),'eg-transport-check-'))
  fs.mkdirSync(dir,{recursive:true})
  const protocols=process.argv[3]?[process.argv[3]]:Object.keys(routes)
  const modes=process.argv.length>4?process.argv.slice(4):['media','text','stale','drop','refusal','retry']
  const records=[]
  for(const protocol of protocols)for(const mode of modes){
    const r=await run(protocol,mode)
    records.push(r)
    fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify(records,null,2)+'\n')
    console.log(protocol,mode,r.passed?'PASS':r.reason,r.wire.map(x=>x.status))
  }
  console.log(JSON.stringify({total:records.length,passed:records.filter(x=>x.passed).length}))
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1})

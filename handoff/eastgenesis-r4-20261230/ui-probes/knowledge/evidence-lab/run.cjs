// Synthetic-only comparison. No provider SDK, API key, filesystem search or remote URL.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { createServer, request } = require('node:http')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { once } = require('node:events')
const sha = value => createHash('sha256').update(value).digest('hex')
const phase = process.argv[2]
assert.ok(['seed', 'reopen'].includes(phase))
const fixture = readFileSync('cases.json')
assert.equal(sha(fixture), 'e100b21250284fe1c118f7aabe2e7e2c92bdd37b0fa3fbe3505aec7a02e5d8c0')
const spec = JSON.parse(fixture)
const root = join(process.cwd(), 'lab-profile')
const files = join(root, 'files'), projects = join(root, 'projects'), sessions = join(root, 'sessions')
const docs = Object.fromEntries(Object.entries(spec.libraries).map(([lib, items]) =>
  [lib, items.map(({prior,...d}) => d)]))
const records = [], receipts = []
const server = createServer(async (req, res) => {
  try {
    assert.equal(req.method, 'POST')
    assert.equal(req.url, '/receipt')
    assert.equal(req.socket.remoteAddress, '127.0.0.1')
    assert.equal(req.headers.authorization, undefined)
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers['x-api-key'], undefined)
    assert.ok(Object.keys(req.headers).every(key => ['host','connection','content-type','content-length'].includes(key)))
    const bytes = []
    for await (const chunk of req) bytes.push(chunk)
    const packet = Buffer.concat(bytes)
    const body = JSON.parse(packet)
    assert.equal(packet.length, Number(req.headers['content-length']))
    assert.ok(['session','project'].includes(body.route))
    const receipt = { index:receipts.length+1, bytes:packet.length, sha256:sha(packet), route:body.route }
    receipts.push({receipt, body})
    res.writeHead(200, {'content-type':'application/json'})
    res.end(JSON.stringify(receipt))
  } catch (error) { res.writeHead(422); res.end(String(error)) }
})

async function deliver(body) {
  const packet = Buffer.from(JSON.stringify(body))
  const before = receipts.length
  const req = request({host:'127.0.0.1', port:server.address().port, agent:false, method:'POST', path:'/receipt',
    headers:{'content-type':'application/json','content-length':packet.length},timeout:5000})
  req.on('timeout',()=>req.destroy(new Error('local receipt timeout')))
  const response = once(req,'response')
  req.end(packet)
  const [res] = await response
  const bytes = []
  for await (const chunk of res) bytes.push(chunk)
  assert.equal(res.statusCode,200)
  const ack = JSON.parse(Buffer.concat(bytes))
  assert.deepEqual(ack,{index:before+1, bytes:packet.length, sha256:sha(packet), route:body.route})
  assert.deepEqual(receipts[before],{receipt:ack,body})
  return receipts[before]
}

const routes = new Map()
function stub(name,exports) {
  const id = require.resolve(name)
  require.cache[id] = {id, filename:id, loaded:true, exports}
}
stub('electron', {app:{getPath:()=>sessions}, BrowserWindow:{fromWebContents:w=>w},
  ipcMain:{handle:(name, fn)=>routes.set(name,fn)}})
stub('./src/main/desktop-window-registry',{desktopWindowRole:()=> 'task'})
stub('./src/main/task-window',{taskSessionForWindow:w=>w.session})
stub('./src/main/sessionManager',{sessionManager:{
  whenInitialized:async()=>{}, get:()=>({meta:{status:'idle'}}),
  send:async (id,turn)=>{await deliver({route:'session',id,text:turn.text});return true}
}})
const {registerKnowledgeIpc} = require('./src/main/ipc/knowledge-handlers')
const {openProjectWorkspaceStore} = require('./src/main/project-workspace/store')
const {searchProjectKnowledge} = require('./src/main/project-workspace/project-knowledge-search')
const {listWorkflowEvidence} = require('./src/main/task/workflow-ledger-api')
const {chunkDocument, buildCorpusStats, retrieve, rerankQuery} = require('./src/shared/knowledge-corpus')
registerKnowledgeIpc()
const invoke = (action,owner,lib,...args) => routes.get('knowledge:'+action)(
  {sender:{isDestroyed:()=>false,session:owner}},lib,...args)
const pathFor=(lib,doc)=>join(files,lib==='north'?'A':'B',doc.id+'.md')

async function setup() {
  if (phase==='seed') {
    mkdirSync(root)
    for (const sub of [projects, sessions, join(files,'A'),join(files,'B')]) mkdirSync(sub,{recursive:true})
    const store = await openProjectWorkspaceStore(projects)
    for (const [lib,set] of Object.entries(docs)) {
      const updates = spec.libraries[lib].filter(d=>d.prior)
      const initial = set.map(d=>({...d, content:updates.find(item=>d.id===item.id)?.prior||d.content}))
      const resources = initial.map(d=>{
        const path=pathFor(lib,d)
        writeFileSync(path,d.content,{flag:'wx'})
        return {id:d.id,kind:'knowledge_base',path}
      })
      await store.createWorkspace({id:lib,name:lib,kind:'office',resources})
      assert.equal((await invoke('store',lib,lib,initial)).stored,set.length)
      for (const {prior,...next} of updates) {
        const old=JSON.parse(readFileSync(join(sessions,'knowledge-index',lib+'.json')))
        assert.equal(old.find(d=>d.id===next.id).content,prior)
        assert.equal(readFileSync(pathFor(lib,next),'utf8'),prior)
        // Only replace the synthetic document we created inside this fresh profile.
        writeFileSync(pathFor(lib,next),next.content)
        assert.equal((await invoke('store',lib,lib,[next])).stored,set.length)
      }
    }
  }
  for (const [lib,set] of Object.entries(docs)) {
    const saved = JSON.parse(readFileSync(join(sessions,'knowledge-index',lib+'.json')))
    assert.deepEqual(saved,set)
    for(const doc of set)assert.equal(readFileSync(pathFor(lib,doc),'utf8'),doc.content)
    const other=lib==='south'?'north':'south'
    await assert.rejects(invoke('ask',lib,other,'Aurora'), /无法访问其他任务/)
  }
  assert.equal(receipts.length,0)
}
const clean=s=>s.replace(/\s+/g,' ').trim()

async function measure(q) {
  const {library:lib,query}=q
  const each=docs[lib], chunks=each.flatMap(d=>chunkDocument(d))
  const ranked=rerankQuery(query,chunks,retrieve(query,chunks,buildCorpusStats(chunks),{limit:spec.limit}))
  const before=receipts.length
  const reply=await invoke('ask', lib, lib, query,{limit:spec.limit})
  assert.equal(reply.hitCount,ranked.length)
  assert.equal(reply.accepted,!!ranked.length)
  assert.equal(receipts.length,before+Number(reply.accepted))
  const sessionPacket=receipts[before]||null
  if (sessionPacket) {
    const sent=sessionPacket.body
    assert.equal(sent.id,lib)
    assert.equal(sent.route,'session')
    assert.ok(sent.text.endsWith('\n\n用户问题:'+query))
    const passages=sent.text.split('【参考资料】\n').at(-1).slice(0,-('\n\n用户问题:'+query).length)
    assert.equal(passages,ranked.map((r,i)=>'['+(i+1)+'] '+r.snippet).join('\n'))
  }
  assert.deepEqual(reply.sources.map(s=>s.docId),[...new Set(ranked.map(h=>h.docId))])
  const session=ranked.map((h,i)=>{
    const source=reply.citationSources[i], doc=each.find(d=>d.id===h.docId)
    assert.deepEqual(source,{docId:doc.id,title:doc.title,source:doc.source})
    assert.equal(reply.citations[i],'['+(i+1)+'] 「'+[doc.title,doc.source].filter(Boolean).join(' · ')+'」')
    const chunk=chunks.find(c=>c.id===h.chunkId)
    assert.equal(chunk.docId,doc.id)
    assert.ok(clean(chunk.text).includes(h.snippet.replace(/^…|…$/g,'')))
    return {id:doc.id,number:i+1,chunk:h.chunkId,score:h.score,snippet:h.snippet}
  })
  const found=await searchProjectKnowledge(projects,{projectId:lib,query,limit:spec.limit})
  assert.equal(found.connectorErrors.length+found.connectors.length,0)
  const ledger=await listWorkflowEvidence({projectId:lib},projects)
  const project=found.results.map((r,i)=>{
    const doc=each.find(d=>d.id===r.resourceId)
    assert.equal(r.path,pathFor(lib,doc))
    assert.equal(r.version,'sha256:'+sha(doc.content))
    assert.equal(r.version,r.contentDigest)
    assert.ok(ledger.some(e=>e.evidenceId===r.evidenceId&&'sha256:'+e.contentDigest===r.version))
    assert.ok(clean(doc.content).includes(clean(r.snippet.replace(/^\.\.\.|\.\.\.$/g,''))))
    return {id:doc.id,number:i+1,score:r.score,version:r.version,evidence:r.evidenceId,snippet:r.snippet}
  })
  // Project search returns citations directly. The observer only checks transport of those rows.
  const projectPacket=project.length?await deliver({route:'project',id:lib,rows:project}):null
  records.push({id:q.id,lib,query,session,project,reply,sessionPacket,projectPacket})
}
async function main() {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try {
    await setup()
    for(const query of spec.questions) await measure(query)
    const out={fixture:sha(fixture),phase,deniedOtherSessions:2,unexpectedHeaders:0,
      requestCount:receipts.length,records}
    writeFileSync(phase+'.json',JSON.stringify(out,null,2)+'\n',{flag:'wx'})
    console.log(phase,records.length,'questions',receipts.length,'local receipts')
  } finally {server.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1})

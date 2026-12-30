const { build }=require('esbuild')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const phase=process.argv[2], root=join(process.cwd(),process.argv[3])
const routes=new Map(), sent=[]
globalThis.fake={
 app:{getPath:()=>root}, BrowserWindow:{fromWebContents:s=>s},
 ipcMain:{handle:(k,fn)=>routes.set(k,fn)},
 desktopWindowRole:w=>w.role,
 taskSessionForWindow:w=>w.session,
 sessionManager:{whenInitialized:async()=>{},get:()=>({meta:{status:'idle'}}),send:async (id,r)=>{sent.push({id,text:r.text});return true}}
}
const invoke=(action,id,...args)=>routes.get('knowledge:'+action)({sender:{isDestroyed:()=>false,role:'task',session:id}},id,...args)
const body=[
 {id:'s',title:'Scattered',source:'notes/scattered.md',content:'alpha and gamma or beta. alpha and gamma or beta.'},
 {id:'p',title:'Exact',source:'notes/exact.md',content:'alpha beta gamma. verified phrase.'},
 {id:'n',title:'Other',source:'notes/other.md',content:'no relation.'}]
const dup=[{id:'d',title:'Two passages',source:'notes/chunks.md',content:'canary first '+('filler '.repeat(82))+'\n\ncanary second '+('marker '.repeat(82))}]
const separate=[{id:'s',title:'Secondary',source:'notes/second.md',content:'alpha beta gamma. South only.'}]
async function main(){
 const result=await build({stdin:{contents:"import {registerKnowledgeIpc} from './src/main/ipc/knowledge-handlers';registerKnowledgeIpc()",loader:'ts',resolveDir:process.cwd()},
 bundle:true,platform:'node',write:false,format:'cjs',plugins:[{name:'isolation',setup(b){
   b.onResolve({filter:/^(electron|\.\.\/(?:sessionManager|desktop-window-registry|task-window))$/},x=>({path:x.path,namespace:'isolation'}))
   b.onLoad({filter:/.*/,namespace:'isolation'},()=>({contents:"module.exports = globalThis.fake",loader:'js'}))
 }}]})
 new Function('require',result.outputFiles[0].text)(require)
 assert.equal(routes.size,3)
 if(phase==='seed'){
  await Promise.all([invoke('store','north',body.slice(0,1)),invoke('store','north',body.slice(1)),invoke('store','south',separate),invoke('store','multi',dup)])
  const update=await invoke('store','north',[body[1]])
  assert.equal(update.stored,3)
 }
 const first=await invoke('ask','north','alpha beta gamma',{limit:3})
 const second=await invoke('ask','south','alpha beta gamma')
 const third=await invoke('ask','multi','canary')
 const miss=await invoke('ask','north','inexistentword')
 assert(first.accepted && first.hitCount===2 && first.citations[0].includes('Exact') && first.citations[1].includes('Scattered'))
 assert(second.accepted && second.hitCount===1 && second.citations[0].includes('Secondary'))
 assert(third.accepted && third.hitCount===2 && third.sources.length===1)
 assert(!miss.accepted && miss.hitCount===0 && !miss.citations.length && sent.length===3)
 assert(sent[0].text.includes('[1] alpha beta gamma. verified phrase.')&&!sent[0].text.includes('South only'))
 assert(sent[1].text.includes('South only')&&!sent[1].text.includes('verified phrase'))
 assert(sent[2].text.includes('[2]'))
 const docs=(session)=>JSON.parse(readFileSync(join(root,'knowledge-index',session+'.json'),'utf8')).map(d=>d.id)
 const tally=[docs('north'),docs('south'),docs('multi')]
 assert.deepEqual(tally,[['s','p','n'],['s'],['d']])
 console.log(JSON.stringify({phase,first,second,third,miss,tally,dispatches:sent.length,firstContext:sent[0].text.split('【参考资料】\n').at(-1)}))
}
main().catch(e=>{console.error(e);process.exitCode=1})

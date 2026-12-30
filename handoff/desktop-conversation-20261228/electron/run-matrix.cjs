'use strict'
// node run-matrix.cjs <production tree> <new output directory> baseline|candidate
const {execFile}=require('node:child_process')
const p=require('node:path'),fs=require('node:fs'),os=require('node:os'),crypto=require('node:crypto')
const run=require('node:util').promisify(execFile)
const [target,dir,role]=process.argv.slice(2)
const root=p.resolve(target),output=p.resolve(dir)
const source=p.join(root,'out')
const temp=fs.mkdtempSync(p.join(os.tmpdir(),'eg-frames-'))
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const entryHash=sha(p.join(source,'renderer/index.html'))
const data=[]
const save=(name,value)=>fs.writeFileSync(p.join(output,name),JSON.stringify(value,null,2)+'\n')
fs.mkdirSync(output)
const queue=[0,1,2,3,4,5,6]
async function worker(){
  while(queue.length){
    const index=queue.shift()
    const dst=p.join(temp,String(index))
    const result=await run(process.execPath,[p.join(__dirname,'run-electron.cjs'),root,dst,role,String(index)],{windowsHide:true}).catch(e=>e)
    const out=p.join(dst,'electron-flow.json')
    if(!fs.existsSync(out))throw Error('No evidence for '+index+' '+String(result.stdout||result.message).slice(0,300))
    const r=JSON.parse(fs.readFileSync(out,'utf8'))
    if(r.hashes['renderer/index.html']!==entryHash)throw Error('Production assets changed during capture')
    for(const file of r.rows[0].screens)fs.copyFileSync(p.join(dst,file),p.join(output,file))
    data[index]=r
    const failures=r.rows[0].checks.filter(o=>!o.pass).map(o=>o.id)
    console.log(role,r.rows[0].id,r.outcome,r.rows[0].checks.length,failures,r.rows[0].error||'')
    save('electron-flow.json',merge(data.filter(Boolean)))
  }
}
function merge(items){
  const result={...items[0],rows:[],errors:[],violations:[],network:[],loaded:{}}
  for(const item of items){
    if(JSON.stringify(item.hashes)!==JSON.stringify(result.hashes))throw Error('Entry assets changed during capture')
    for(const [name,value] of Object.entries(item.loaded)){
      if(result.loaded[name]&&value!==result.loaded[name])throw Error('Inconsistent loaded asset '+name)
      result.loaded[name]=value
    }
    for(const field of ['rows','errors','violations','network'])result[field].push(...item[field])
  }
  result.outcome=items.length!==7?'incomplete':items.every(a=>a.outcome==='passed'||a.outcome==='baseline-recorded')?items[0].outcome:'failed'
  return result
}
Promise.all([worker(),worker(),worker()]).then(()=>{
  const result=merge(data)
  for(const [name,value] of Object.entries(result.hashes))if(sha(p.join(source,name))!==value)throw Error('Entry asset mismatch '+name)
  for(const [name,value] of Object.entries(result.loaded))if(sha(p.join(source,'renderer',name))!==value)throw Error('Loaded asset mismatch '+name)
  result.verifiedAssets=Object.keys(result.loaded).length+1
  result.checkCount=result.rows.reduce((n,r)=>n+r.checks.length,0)
  result.screens=result.rows.flatMap(r=>r.screens)
  result.pixelHashes=Object.fromEntries(result.screens.map(f=>[f,sha(p.join(output,f))]))
  save('electron-flow.json',result)
  console.log(result.outcome,'images',result.screens.length,'assertions',result.checkCount)
  if(!['passed','baseline-recorded'].includes(result.outcome))process.exitCode=1
}).catch(e=>{console.error(e);process.exitCode=1})

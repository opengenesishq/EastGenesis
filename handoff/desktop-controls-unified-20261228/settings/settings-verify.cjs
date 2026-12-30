const fs=require('fs'),path=require('path'),crypto=require('crypto')
const base=path.resolve(__dirname,'../..')
const json=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''))
const digest=f=>fs.existsSync(f)?crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'):'missing'
const pre=json(path.join(base,'start.json')).hashes
const post=json(path.join(base,process.env.EG_MANIFEST||'snap4.json')).hashes
const files=Object.keys(post).filter(f=>f.startsWith('src/renderer/')).sort(),changed=files.filter(f=>pre[f]!==post[f]&&/^src\/renderer\/src\/components\/(?:settings\/|SettingsModal\.tsx)/.test(f))
const checked={}
for(const [role,root,manifest] of [['before',path.join(base,'before'),pre],['prod',path.join(base,'prod'),post],['workspace',process.cwd(),post]]){
 const selected=Object.keys(manifest).filter(f=>f.startsWith('src/renderer/'))
 const diffs=selected.filter(f=>digest(path.join(root,f))!==manifest[f])
 checked[role]={total:selected.length,mismatches:diffs}
}
function css(role){
 const src=role==='after'?path.join(base,'prod'):path.join(path.dirname(base),'eg-buttons-20261228-1349/prod')
 const d=path.join(src,'out/renderer/assets'),assets=fs.readdirSync(d)
 function fetched(module,next){
  const app=assets.find(name=>name.startsWith(module+'-')&&name.endsWith('.js')),s=fs.readFileSync(path.join(d,app),'utf8')
  const tokens=JSON.parse(s.match(/m\.f=(\[[^\]]*\])/)[1])
  const pos=s.indexOf('import("./'+next+'-')
  const picked=JSON.parse(s.slice(pos,pos+600).match(/__vite__mapDeps\((\[[^\]]*\])\)/)[1])
  return picked.map(i=>tokens[i].slice(2)).filter(f=>f.endsWith('.css'))
 }
 const html=fs.readFileSync(path.join(d,'../index.html'),'utf8')
 const names=[...new Set([...Array.from(html.matchAll(/assets\/([\w\-]+\.css)/g),m=>m[1]),...fetched('index','App'),...fetched('App','SettingsModal')])]
 const chunks=names.map(name=>({name,sha256:digest(path.join(d,name))}))
 const listings=['settings-'+role+'-screens.json',...(role==='after'?['settings-matrix.json','settings-interactions.json']:[])]
 const matches=listings.every(n=>JSON.stringify(json(path.join(__dirname,n)).observations.chunks)===JSON.stringify(chunks))
 return {chunks,matches}
}
const before=css('before'),after=css('after')
const read=name=>json(path.join(__dirname,name))
const comparisons=read('settings-before-screens.json').images.map(p=>{
 const a=read('settings-after-screens.json').images.find(o=>o.id===p.id)
 const stats=s=>({rows:s.rows,boxes:s.frame,rules:s.underlines,contentHeight:s.h,overflow:s.overflow,firstSelectWidth:s.selects[0]?.w,firstToggle:s.choices[0]&&[s.choices[0].w,s.choices[0].h]})
 return {id:p.id,before:stats(p),after:stats(a)}
})
const matrix=read('settings-matrix.json').summary,interactions=read('settings-interactions.json').summary
const summary={status:'verified',manifest:process.env.EG_MANIFEST||'snap4.json',checked,css:{before,after},changed,comparisons,matrix,interactions}
if(!before.matches||!after.matches||Object.values(checked).some(x=>x.mismatches.length)||!matrix.states||!interactions.checks||Object.entries({...matrix,a:matrix.errors,b:matrix.requests,c:matrix.disallowed,...interactions}).some(([k,v])=>['errors','requests','disallowed','failures','failed','unnamed','a','b','c'].includes(k)&&v)){summary.status='needs-review';process.exitCode=1}
fs.writeFileSync(path.join(__dirname,'settings-results.json'),JSON.stringify(summary,null,2))
console.log(JSON.stringify({status:summary.status,checked,before:before.matches,after:after.matches,changed,matrix,interactions},null,2))


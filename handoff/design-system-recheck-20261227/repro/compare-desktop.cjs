'use strict'
// node compare-desktop.cjs <prior-png-dir> <new-png-dir> <new-output-file> [prior-production-current.json]
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{PNG}=require('pngjs')
const [a,b,dst,archive]=process.argv.slice(2)
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const meta=d=>read(path.join(d,'electron.json'))
const before=meta(a),after=meta(b),frames=Object.keys(after.frames)
const prior=archive?read(archive):null
const report={method:'R3 (26 Dec) vs R4 (27 Dec). Compare raw PNG, then blurred welcome input only. Decoded RGBA, CSS geometry and computed samples. No image alignment or exclusion regions.',priorMatchesArchive:prior?JSON.stringify(prior.frames)===JSON.stringify(before.frames):null,finished:after.finished,exit:after.exit,frames:frames.length,pairs:[]}
if(!before.finished||!after.finished||frames.length!==12||Object.keys(before.frames).length!==12)throw Error('Missing frame')
const load=(base,filename,hash)=>{
 const data=fs.readFileSync(path.join(base,filename+'.png'))
 if(crypto.createHash('sha256').update(data).digest('hex')!==hash)throw Error('Image digest mismatch '+filename)
 return PNG.sync.read(data)
}
function compare(id,hashes){
 const x=load(a,id,hashes[0]),y=load(b,id,hashes[1])
 if(x.width!==y.width||x.height!==y.height)throw Error('Dimensions changed '+id)
 let changed=0
 for(let i=0;i<x.data.length;i+=4)if(x.data.readUInt32LE(i)!==y.data.readUInt32LE(i))changed++
 return {hashes,changed,equal:changed===0}
}
for(const key of frames){
 const x=before.frames[key],y=after.frames[key]
 const sels=new Set([...Object.keys(x.boxes),...Object.keys(y.boxes)])
 const obj={key,theme:y.theme,accent:y.oldAccent,bg:y.oldBg,host:y.hasHost,boxes:sels.size,geometryDifferences:[],styleDifferences:[],raw:compare(key,[x.sha256,y.sha256])}
 obj.controlled=key.startsWith('welcome')?compare(key+'-blur',[x.stable,y.stable]):obj.raw
 for(const s of sels){
  const left=x.boxes[s]||[],right=y.boxes[s]||[]
  ;['x','y','width','height','bg','color','fontSize','radius','fontFamily'].forEach((k,i)=>{
     if(left[i]!==right[i])(i<4?obj.geometryDifferences:obj.styleDifferences).push([s,k,left[i],right[i]])
  })
 }
 report.pairs.push(obj)
}
const counted=(name)=>report.pairs.reduce((v,row)=>v+row[name].length,0)
Object.assign(report,{rawEqual:report.pairs.filter(x=>x.raw.equal).length,controlledPixelsEqual:report.pairs.filter(x=>x.controlled.equal).length,boxCount:report.pairs.reduce((v,row)=>v+row.boxes,0),geometryDeltas:counted('geometryDifferences'),styleDeltas:counted('styleDifferences')})
fs.writeFileSync(dst,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log({...report,pairs:report.pairs.map(r=>[r.key,r.raw.changed,r.controlled.changed,...r.geometryDifferences,...r.styleDifferences])})

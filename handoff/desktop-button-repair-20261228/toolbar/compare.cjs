'use strict'
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const req=require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const {PNG}=req('pngjs')
const dir=__dirname,run=path.resolve(dir,process.argv[2]||'final-LMB2lp'),base=path.join(dir,'before')
const now=JSON.parse(fs.readFileSync(path.join(run,'results.json'),'utf8')),before=JSON.parse(fs.readFileSync(path.join(base,'labels.json'),'utf8'))
const out=path.join(run,'comparison')
fs.mkdirSync(out,{recursive:true})
const read=(d,f)=>PNG.sync.read(fs.readFileSync(path.join(d,f)))
function compare(d,f){
 const g=f.glyphs
 const a=read(d,g.original),b=read(d,g.diagnostic)
 assert.equal(a.width,b.width);assert.equal(a.height,b.height)
 assert.deepEqual(g.before,g.after)
 let pixels=0
 for(let i=0;i<a.data.length;i+=4)if(Math.abs(a.data[i]-b.data[i])+Math.abs(a.data[i+1]-b.data[i+1])+Math.abs(a.data[i+2]-b.data[i+2])>=32)pixels++
 assert.equal(pixels,g.delta)
 return pixels
}
function crop(d,frame,output){
 const orig=read(d,frame.glyphs.original),scale=5
 const img=new PNG({width:105*scale,height:23*scale})
 for(let y=0;y<img.height;y++)for(let x=0;x<img.width;x++){
  const i=4*((93+Math.floor(y/scale))*orig.width+221+Math.floor(x/scale))
  orig.data.copy(img.data,(y*img.width+x)*4,i,i+4)
 }
 fs.writeFileSync(path.join(out,output),PNG.sync.write(img))
}
const rows=[]
for(const f of before.frames){
 const g=now.frames.find(r=>r.name===f.name)
 const prev=compare(base,f),fresh=compare(run,g)
 assert.equal(fresh,0)
 if(f.width===360){crop(base,f,'before-5x.png');crop(run,g,'after-5x.png')}
 rows.push({name:f.name,beforePixels:prev,afterPixels:fresh,oldLine:f.controls.at(-1).labelMetrics.line,newLine:g.controls.at(-1).labelMetrics.line})
}
const finalPairs=now.frames.filter(f=>f.glyphs)
for(const f of finalPairs)assert.equal(compare(run,f),0)
for(const [file,hash] of Object.entries(now.images))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(run,file))).digest('hex'),hash)
fs.writeFileSync(path.join(out,'pairs.json'),JSON.stringify({method:'Sum of |R|+|G|+|B| differences >=32 at unchanged geometry. Compare each original to the same view with overflow visible only on .eg-btn__label. Crops are 5x nearest-neighbor of 105x23px at (221,93) in the 360px original exemplars.',rows,matchedFinalPairs:finalPairs.length,matchedScreenshotHashes:Object.keys(now.images).length},null,2)+'\n')
const table=[['view','width','height','locale','theme','density','mode','icons','enabledIconTabStops','rowOverflows','labelClips','differencePixels','addressWidth','tabVisibleWidth','tabScrollWidth'],...now.frames.map(f=>[f.view,f.width,f.height,f.locale,f.theme,f.density,f.mode,f.controls.filter(b=>b.onlyIcon).length,f.focus.length,f.rowOverflow.length,f.controls.filter(b=>b.clipped).length,f.glyphs?.delta??'',f.addressWidth??'',f.tabViewport??'',f.scrollWidth??''])]
fs.writeFileSync(path.join(out,'matrix.csv'),table.map(r=>r.join(',')).join('\r\n')+'\r\n')
console.log({rows,finalPairs:finalPairs.length,imageHashes:Object.keys(now.images).length})


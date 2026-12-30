'use strict'
// Sampled at deviceScaleFactor 1. PNG pixels are copied without color edits or resampling.
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict'),{PNG}=require('pngjs')
const src=p.resolve(process.argv[2]||p.join(__dirname,'..')),dest=p.resolve(process.argv[3]||p.join(src,'crops'))
fs.mkdirSync(dest,{recursive:false})
const put=(n,im)=>fs.writeFileSync(p.join(dest,n+'.png'),PNG.sync.write(im),{flag:'wx'})
const log=[]
for(const theme of ['light','dark']){
 const dir=p.join(src,'surfaces','enabled-'+theme)
 const metrics=JSON.parse(fs.readFileSync(p.join(dir,'electron.json'),'utf8')).enabled
 const row=new PNG({width:3*108,height:68})
 for(const [i,k] of ['home-enabled','chat-tall','detached-enabled'].entries()){
   const im=PNG.sync.read(fs.readFileSync(p.join(dir,k+'.png'))),m=metrics[k]
   const [x,y,w,h]=m.box
   assert(im.width===m.width&&im.height===m.height&&m.hit&&!m.disabled&&m.opacity==='1')
   const left=Math.max(0,Math.min(im.width-108,Math.round(x+w/2)-54)),top=Math.round(y+h/2)-34
   const clip=new PNG({width:108,height:68}); PNG.bitblt(im,clip,left,top,108,68,0,0);PNG.bitblt(clip,row,0,0,108,68,108*i,0)
   put(theme+'-'+k,clip)
   log.push({theme,source:'surfaces/enabled-'+theme+'/'+k+'.png',crop:[left,top,108,68],button:m.box,contrast:m.ratio})
 }
 put('send-'+theme,row)
}
fs.writeFileSync(p.join(dest,'origin.json'),JSON.stringify(log,null,2)+'\n',{flag:'wx'})

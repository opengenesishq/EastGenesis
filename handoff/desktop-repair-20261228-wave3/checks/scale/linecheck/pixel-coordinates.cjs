const fs=require('fs'),path=require('path'),req=require('node:module').createRequire(path.join(process.cwd(),'package.json')),PNG=req('pngjs').PNG
const report = require('./line-box.json'), results={};for(const {name,width} of report.labelInspect){
 const [a,b]=['','-visible'].map(s=>PNG.sync.read(fs.readFileSync(path.join(__dirname,'screens',name+s+'.png'))));
 const diffs = []
 for(let i=0;i< a.data.length;i+=4) {
   const delta=Math.abs(a.data[i]-b.data[i])+Math.abs(a.data[i+1]-b.data[i+1])+Math.abs(a.data[i+2]-b.data[i+2]);
   if (delta>=32) diffs.push({x:i/4%width,y:Math.floor(i/4/width),before:[...a.data.slice(i,i+3)],after:[...b.data.slice(i,i+3)]})
 }
 results[name]=diffs;if(diffs.length)console.log(name,diffs)
}
fs.writeFileSync(path.join(__dirname,'pixel-coordinates.json'),JSON.stringify(results,null,2))

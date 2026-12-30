'use strict'
// The compact baseline table is a read-only excerpt of the previous 96-control browser audit.
// To regenerate it from the previous audit report, pass its measurement.json as the second argument.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const folder=path.resolve(process.argv[2]||path.join(__dirname,'after'))
const beforePath=path.join(__dirname,'baseline.json')
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const id=row=>[row.theme,row.density,row.mode,row.i].join('-')
const save=(file,x)=>fs.writeFileSync(file,JSON.stringify(x,null,2)+'\n')
const data=row=>({id:id(row),label:row.label,tag:row.className,bg:row.default.bg,color:row.default.color,border:row.default.border,hover:row.hover.border,withoutLegacy:row.withoutLegacyBorder,height:row.default.height,font:row.default.font,weight:row.default.weight})
if(process.argv[3]){
 const original=read(process.argv[3])
 assert.equal(original.records.length,96)
 if(fs.existsSync(beforePath))assert.equal(read(beforePath).sourceHash,hash(process.argv[3]))
 else save(beforePath,{sourceHash:hash(process.argv[3]),source:'Button audit before revision: selected fields only',browser:original.browser,values:original.records.map(data)})
}
if(process.argv[2]==='baseline')process.exit(0)
const before=read(beforePath)
const input=path.join(folder,'measurement.json'),now=read(input)
const current=now.records.map(data)
const both=before.values.map(row=>({before:row,now:current.find(r=>r.id===row.id)}))
assert.ok(both.every(pair=>pair.now))
const filtered=both.filter(p=>p.before.withoutLegacy&&p.before.withoutLegacy!==p.before.hover)
const match=filtered.filter(p=>p.before.withoutLegacy===p.now.hover)
const status={oldHash:before.sourceHash,newHash:hash(input),cases:both.length,previouslyAffected:filtered.length,matchedPreviousNeutralizedBorder:match.length,remainingGray:filtered.filter(p=>p.now.hover===p.before.hover).length}
const sample=both.filter(p=>p.now.id.includes('-sample-')&&!p.now.id.endsWith('-0'))
save(path.join(folder,'comparison.json'),{status,changedLegacy:filtered,sample})
console.log(status)
assert.equal(filtered.length,20)
assert.equal(match.length,20)
assert.equal(status.remainingGray,0)

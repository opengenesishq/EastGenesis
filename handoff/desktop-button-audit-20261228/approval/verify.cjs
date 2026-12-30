'use strict'
// Run from the same built EastGenesis copy as measure.cjs.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path'),assert=require('node:assert/strict')
const folder=path.resolve(process.argv[2]||__dirname)
const r=JSON.parse(fs.readFileSync(path.join(folder,'measurement.json'),'utf8'))
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
for(const [name,hash] of Object.entries(r.sha256))assert.equal(sha(name.includes('/')?name:path.join(__dirname,name)),hash,name)
for(const name of r.screens)assert.ok(fs.statSync(path.join(folder,name)).size>0,name)
assert.equal(r.errors.length+r.warnings.length+r.blocked.length+r.forbidden.length,0)
assert.equal(r.records.length,96)
const product=r.records.filter(row=>['chat','plan','rewind','routine'].includes(row.mode))
assert.equal(product.length,48)
assert.equal(r.records.filter(row=>row.disabled||row.default.cut||row.default.hover||row.default.focus||!row.hover.hover||!row.focus.focus).length,0)
const affected=product.filter(row=>row.withoutLegacyBorder&&row.withoutLegacyBorder!==row.hover.border)
const key=row=>row.mode+' / '+row.label
const names=[...new Set(affected.map(key))]
for(const theme of ['light','dark'])for(const density of ['comfortable','compact']){
 const items=r.records.filter(x=>x.theme===theme&&x.density===density)
 assert.equal(items.length,24)
 const base=items.filter(x=>x.mode==='chat'&&x.i<3)
 assert.equal(base.length,3)
 for(const property of ['height','padding','radius','border','bg','color','font','weight','shadow','outline'])for(const state of ['default','hover','focus'])assert.equal(new Set(base.map(x=>x[state][property])).size,1,'permission '+property+' '+state)
}
console.log(JSON.stringify({hashes:Object.keys(r.sha256).length,screens:r.screens.length,product:product.length,...r.summary,legacyBorderChanged:affected.length,affected:names},null,2))


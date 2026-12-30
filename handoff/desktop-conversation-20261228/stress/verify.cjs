'use strict'
// node verify.cjs [old source root|-] [current source root including out|-]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const file=(...parts)=>path.join(__dirname,...parts)
const results={},counts={},roots={before:process.argv[2],after:process.argv[3]}
for(const stage of ['before','after']){
 const r=JSON.parse(fs.readFileSync(file(stage,'results.json'),'utf8'))
 results[stage]=r
 assert.equal(r.built,stage==='after')
 assert.equal(r.samples.length,23)
 assert.equal(new Set(r.samples.map(s=>s.key)).size,23)
 assert.equal(r.screens.length,25)
 assert.equal(r.checks.length,318)
 assert.equal(r.summary.passed,r.checks.filter(c=>c.ok).length)
 assert.equal(r.summary.failed,r.checks.filter(c=>!c.ok).length)
 assert.ok(r.checks.every(c=>r.samples.some(s=>s.key===c.key)))
 assert.ok(r.reads.every(c=>c.name==='previewOutboundContext'))
 assert.equal(new Set(r.reads.map(c=>c.sessionId)).size,23)
 for(const field of ['errors','warnings','requests','forbidden'])assert.deepEqual(r[field],[],field)
 for(const s of r.samples){
  assert.match(s.key,/^[a-z0-9-]+$/)
  assert.ok(r.screens.includes(s.key+'.png'))
  const png=fs.readFileSync(file(stage,s.key+'.png'))
  assert.equal(png.readUInt32BE(0),0x89504e47)
  assert.equal(png.readUInt32BE(16),s.width)
  assert.equal(png.readUInt32BE(20),s.height)
 }
 let verified=0
 for(const [key,value] of Object.entries(r.hashes)){
  const fixture=['run.cjs','scene.tsx'].includes(key)
  assert.ok(fixture||key.startsWith('src/')||key.startsWith('out/renderer/assets/'))
  assert.ok(!key.includes('..'))
  if(!fixture&&(!roots[stage]||roots[stage]==='-'))continue
  const location=fixture?file(key):path.join(roots[stage],key)
  assert.equal(hash(location),value,key)
  ++verified
 }
 for (const name of r.screens) {
  assert.match(name,/^[a-z0-9-]+\.png$/)
  assert.equal(fs.readFileSync(file(stage,name)).readUInt32BE(0),0x89504e47)
 }
 const summarize=samples=>{
  const checks=r.checks.filter(c=>samples.some(s=>s.key===c.key))
  const group=tag=>{
   const matching=checks.filter(c=>c.tag.startsWith(tag))
   return [matching.filter(c=>c.ok).length,matching.length]
  }
  return {samples:samples.length,checks:checks.length,passed:checks.filter(c=>c.ok).length,
    blockedReasonVisible:group('blocked reason present'),reasonVisibleAfterFileFocus:group('blocked reason visible after'),
    pendingDecisionsVisible:group('first request decision'),decisionKeyboardNavigation:group('Tab and Shift+Tab'),
    draftNavigation:group('user can reach start'),localAttachmentRemoval:group('local removal clears'),
    streaming:group('streaming text'),errorsVisible:group('failure notice'),
    followUpFittedWithoutFiles:[samples.filter(s=>s.followUp&&!s.followUp.withFiles&&s.followUp.initial).length,samples.filter(s=>s.followUp&&!s.followUp.withFiles).length],
    followUpFittedWithFiles:[samples.filter(s=>s.followUp?.withFiles&&s.followUp.initial).length,samples.filter(s=>s.followUp?.withFiles).length],
    followUpFocused:[samples.filter(s=>s.followUp?.afterFocus&&s.followUp.unchangedDraft).length,samples.filter(s=>s.followUp).length],
    followUpFittedOnFocus:[samples.filter(s=>s.followUp?.afterFocus&&s.followUp.unchangedDraft&&s.followUp.reasonStillVisible).length,samples.filter(s=>s.followUp).length],
    missed:checks.filter(c=>!c.ok).map(({key,tag})=>({key,tag}))}
 }
 counts[stage]={verified,declared:Object.keys(r.hashes).length,standard:summarize(r.samples.filter(s=>!s.short)),short:summarize(r.samples.filter(s=>s.short)),overall:summarize(r.samples)}
}
assert.deepEqual(results.before.checks.map(({key,tag})=>[key,tag]),results.after.checks.map(({key,tag})=>[key,tag]))
const conversationHeight=results.before.samples.map((s,i)=>{
 const next=results.after.samples[i];assert.equal(next.key,s.key)
 return {key:s.key,before:s.viewport.shownH,after:next.viewport.shownH}
})
console.log(JSON.stringify({counts,conversationHeight},null,2))
if(results.after.summary.failed)process.exitCode=1

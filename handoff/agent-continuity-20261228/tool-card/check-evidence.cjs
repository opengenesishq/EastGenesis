const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const source=path.resolve(__dirname,'../../..'), read=(relative)=>fs.readFileSync(path.resolve(__dirname,relative))
const sha=(name)=>crypto.createHash('sha256').update(read(name)).digest('hex')
const report=name=>JSON.parse(read(name+'/report.json'))
const reports={}
const main={review:442,switch:54,delayed:112,files:36}
const root=report('review-accepted').sources
for(const [key,digest] of Object.entries(root))assert.equal(sha(path.join(source,key)),digest,key+' changed since verification')
const files=Object.fromEntries(Object.entries(root).filter(([k])=>/(?:ChatView\.tsx|MessageItem\.tsx|PermissionBar\.tsx|ToolCallCard\.tsx|\/(?:DiffPanel|FilePanel|StudioResultPanel|PreviewPanel)\.tsx|\/src\/(?:store|i18n)\.ts|\/src\/styles\.css|permission-write\.css)$/.test(k)))
assert.equal(Object.keys(files).length,12)
const accepted=Object.keys(main).map(k=>k+'-accepted')
for(const name of [...accepted,'files-verified','review-1','switch-2']){
  const r=report(name), historic=!accepted.includes(name), ids=new Set(r.checks.map(c=>c.id))
  assert.equal(r.warnings.length+r.errors.length+r.network.length,0)
  assert.equal(r.checks.length,ids.size)
  if(!historic)assert.deepEqual(r.sources,root)
  for(const [file,digest] of Object.entries(r.fixtures))assert.equal(sha((historic&&name!=='files-verified'?'probes-r1/':'')+file),digest,file)
  for(const [file,digest] of Object.entries(r.screens))assert.equal(sha(name+'/'+file),digest,file)
  if(r.editorWorker)assert.equal(sha(path.join(source,r.editorWorker.entry)),r.editorWorker.sha256)
  const failures=r.checks.filter(c=>!c.ok),cases=r.cases.length
  if(name==='files-verified'){
    assert.equal(r.checks.length,36)
    assert.deepEqual(failures.map(c=>c.id),['files-completed','files-incoming','files-rejected'].map(id=>id+'/one-list-on-open'))
    assert(failures.every(c=>c.detail.join('|')==='bookclub|bookclub'))
  }
  if(!historic){
    assert.equal(r.checks.length,main[name.split('-')[0]])
    assert.equal(failures.length,0)
  }else{
    const updated=report(name.split('-')[0]+'-accepted')
    assert.equal(updated.checks.filter(c=>ids.has(c.id)&&c.ok).length,ids.size)
  }
  reports[name]={cases,passed:r.checks.length-failures.length,checks:r.checks.length,screens:Object.keys(r.screens).length}
}
const coverage=report('review-accepted').cases
const details=coverage.flatMap(c=>c.details||[])
const tones=Object.fromEntries(['contrast','detailsContrast','bodyContrast'].map(key=>[key,Math.min(...details.map(s=>s[key]?.ratio).filter(Boolean))]))
tones.pendingApproval=Math.min(...coverage.filter(c=>c.pendingA).map(c=>c.pendingA[0].contrast.ratio))
assert(Object.values(tones).every(t=>t>=4.5&&Number.isFinite(t)))
const formats=coverage.find(s=>s.formats).formats
const total=key=>accepted.reduce((sum,name)=>sum+reports[name][key],0)
assert.deepEqual([total('passed'),total('checks'),total('cases'),total('screens')],[644,644,34,53])
console.log(JSON.stringify({
 scoped:{passed:total('passed'),checks:total('checks'),cases:total('cases'),screens:total('screens'),sourceInputs:Object.keys(root).length,tones,
   previewGate:{checked:formats.length,shown:formats.filter(f=>f.actual).length},files},
 reports
},null,2))

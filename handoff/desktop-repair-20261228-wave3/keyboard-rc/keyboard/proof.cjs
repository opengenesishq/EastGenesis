'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const d=__dirname
const read=(...f)=>fs.readFileSync(path.join(d,...f))
const hash=(...f)=>crypto.createHash('sha256').update(read(...f)).digest('hex')
const evidence=['README.md','ime-boundary.cjs','fixture.tsx','editor.cjs','sidebar.cjs','ime-paired.cjs','RoutineEditor.before.fixture','desktop-keyboard.before.fixture','desktop-shortcuts.before.fixture','proof.cjs']
const selected=[]
function add(name,count,passed){
  const value=JSON.parse(read(name,'report.json'))
  assert.equal(value.checks.length,count)
  assert.equal(value.passed,passed)
  assert.equal(value.checks.filter(x=>x.pass).length,passed)
  assert.deepEqual(value.errors,[])
  assert.deepEqual(value.requests,[])
  assert.deepEqual(value.warnings,[])
  assert.deepEqual(value.unexpected,[])
  const files=fs.readdirSync(path.join(d,name)).filter(f=>f==='report.json'||f.endsWith('.png'))
  for(const file of files){
    if(file.endsWith('.png'))assert.equal(read(name,file).subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    evidence.push(name+'/'+file)
  }
  selected.push({name,count,passed,failed:count-passed,screenshots:files.length-1})
  return value
}
const diff=(a,b)=>a.sources.filter(x=>!b.sources.some(y=>x.file===y.file&&x.sha256===y.sha256)).map(f=>f.file)
const before=add('before',101,41),after=add('after',101,101),sidebar=add('sidebar',77,77)
assert.deepEqual(diff(before,after),['src/renderer/src/components/RoutineEditor.tsx'])
assert.deepEqual(diff(after,sidebar),[])
assert.deepEqual(before.checks.map(c=>c.name),after.checks.map(c=>c.name))
assert.equal(before.observations.filter(o=>o.name.endsWith('Esc 2')&&o.rewind&&o.opens===1&&o.previews===1&&o.editor).length,8)
assert.equal(after.observations.filter(o=>o.name.endsWith('Esc 2')&&!o.rewind&&!o.opens&&!o.previews&&!o.editor&&o.refresh===1).length,8)
assert.equal(hash('RoutineEditor.before.fixture'),before.sources.find(x=>x.file.endsWith('RoutineEditor.tsx')).sha256)
const imeBefore=add('ime-before',17,11)
for(const mod of ['desktop-keyboard','desktop-shortcuts']){
  assert.equal(hash(mod+'.before.fixture'),imeBefore.sources.find(x=>x.file.endsWith(mod+'.ts')).sha256)
}
const extra=fs.existsSync(path.join(d,'ime-after','report.json'))
if(extra){
  const imeAfter=add('ime-after',17,17)
  assert.deepEqual(imeBefore.checks.map(c=>c.name),imeAfter.checks.map(c=>c.name))
  assert.deepEqual(diff(imeBefore,imeAfter),['src/renderer/src/desktop-keyboard.ts','src/shared/desktop-shortcuts.ts'])
  const a=add('boundary-before',8,2),b=add('boundary-after',8,8)
  assert.deepEqual(a.checks.map(c=>c.name),b.checks.map(c=>c.name))
  assert.deepEqual(diff(imeBefore,a),[])
  assert.deepEqual(diff(imeAfter,b),[])
  if(fs.existsSync(path.join(d,'editor-final','report.json'))){
    const e=add('editor-final',101,101),s=add('sidebar-final',77,77)
    assert.deepEqual(e.checks.map(c=>c.name),after.checks.map(c=>c.name))
    assert.deepEqual(s.checks.map(c=>c.name),sidebar.checks.map(c=>c.name))
    assert.deepEqual(diff(e,imeAfter),[])
    assert.deepEqual(diff(s,imeAfter),[])
  }
}
const details={selected,files:evidence.map(f=>({path:f,sha256:hash(f)}))}
if(process.argv.includes('--verify')){
  assert.deepEqual(details,JSON.parse(read('manifest.json')))
}else fs.writeFileSync(path.join(d,'manifest.json'),JSON.stringify(details,null,2)+'\n')
console.log(JSON.stringify(selected))

'use strict'
// Compare per-file progress with actual prior write and readback receipts.
// Only the isolated synthetic canvas transcript is eligible for this audit.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const assert = require('node:assert/strict')
const { hash } = require('./score.cjs')
const { names, spec } = require('./fixture.cjs')
const [tag, action] = process.argv.slice(2)
assert(/^[a-z0-9-]+$/.test(tag))
const root = path.join(__dirname, 'retest-' + tag)
const digest = file => hash(fs.readFileSync(path.join(root,file)))
const read = file => JSON.parse(fs.readFileSync(path.join(root,file),'utf8'))
const file = 'progress-checks.json'
const context = read('read-context.json')
const row = read('live/results.json')
const stamp = {script:hash(fs.readFileSync(__filename)), result:digest('live/results.json'), context:digest('read-context.json')}
assert.equal(context.result,stamp.result)
assert.equal(context.monitor,digest('live/observer.json'))
assert.equal(row.modelPromptDigest,hash(spec.prompt))
assert.equal(read('checks.json').retry.result,stamp.result)
function collect() {
  const tmp = fs.realpathSync(os.tmpdir())
  const dirs = fs.readdirSync(tmp).filter(f=>/^eg-blind-[a-zA-Z0-9]{6}$/.test(f)).filter(f=>{
    const s = fs.lstatSync(path.join(tmp,f))
    return s.isDirectory() && s.birthtimeMs>=Date.parse(row.startedAt) && s.birthtimeMs<=Date.parse(row.finishedAt)
  })
  assert.equal(dirs.length,1)
  const dir = path.join(tmp,dirs[0],'CAOGEN_USER_DATA_DIR','transcripts')
  const logs = fs.readdirSync(dir)
  assert(logs.length===1 && /^openai-[a-f0-9-]+\.jsonl$/.test(logs[0]))
  const bytes = fs.readFileSync(path.join(dir,logs[0]))
  assert.equal(hash(bytes),context.transcript)
  const events = bytes.toString('utf8').trim().split('\n').map(l=>JSON.parse(l).event)
  assert.deepEqual(events.filter(e=>e.kind==='user-message').map(e=>hash(e.text)),[hash(spec.objective),hash(spec.prompt)])
  const calls = events.filter(e=>e.kind==='assistant-message').flatMap(e=>e.blocks).filter(b=>b.type==='tool_use')
  const results = events.filter(e=>e.kind==='tool-result')
  assert.deepEqual(calls.map(b=>[b.name,b.input.file_path||b.input.path]),row.turn.actions)
  assert.equal(results.length,calls.length)
  const writes = new Set(), verified = new Set(), checks = []
  for(const [i,[tool,target]] of row.turn.actions.entries()) {
    const r = results[i], index = names.indexOf(target)
    assert(index>=0 && r.toolUseId===calls[i].id)
    if(tool==='search_replace') {
      if(!r.isError && r.effectStatus==='confirmed') writes.add(target)
      continue
    }
    assert(tool==='read_file' && !r.isError)
    const page = JSON.parse(r.content)
    const check = context.reads.find(c=>c.step===i+1)
    assert(check && check.match && check.full && page.source===target)
    const expected = check.initial ? {current:index+1,total:names.length,verified:verified.size} : undefined
    assert.deepEqual(page.fileProgress,expected)
    if(check.initial) {
      assert.equal(index,verified.size)
      assert.deepEqual(page.currentFunction.parameters,spec.files[index].args)
    } else {
      assert(writes.has(target) && row.turn.readbacks[index] && !page.currentFunction)
      assert.equal(hash(page.material),row.after?.hashes[target]??row.rejectedFormat[index].digest)
      verified.add(target)
    }
    checks.push({step:i+1,file:target,progress:page.fileProgress??null})
  }
  assert.equal(writes.size,row.turn.confirmed)
  assert.equal(verified.size,row.turn.readbacks.filter(Boolean).length)
  return {...stamp,checks}
}
if(action==='seal') fs.writeFileSync(path.join(root,file),JSON.stringify(collect(),null,2)+'\n',{flag:'wx'})
const {checks,...header}=read(file)
assert.deepEqual(header,stamp)
assert.deepEqual(checks,context.reads.map(r=>({step:r.step,file:r.file,progress:r.initial ? {
  current:names.indexOf(r.file)+1,total:names.length,verified:context.reads.filter(v=>!v.initial&&v.step<r.step).length
} : null})))
console.log({tag,checks:checks.map(c=>c.progress?.verified??null),verified:row.turn.readbacks.filter(Boolean).length})

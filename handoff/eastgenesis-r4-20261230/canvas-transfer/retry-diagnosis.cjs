'use strict'
// Check only the isolated synthetic transcript and save enum values and hashes.
// Never evaluate returned code, use a normal profile or print raw messages.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const ts = require('typescript')
const { hash } = require('./score.cjs')
const { spec, names } = require('./fixture.cjs')
const [tag, folder] = process.argv.slice(2)
assert(/^[a-z0-9-]+$/.test(tag))
const base = path.join(__dirname, 'retest-' + tag)
const read = file => fs.readFileSync(path.join(base,file))
const digest = file => hash(read(file))
const report = require(path.join(base,'checks.json'))
const row = require(path.join(base,'live/results.json'))
const file = 'scope-diagnosis.json'
const verify = info => {
  assert.equal(info.result,digest('live/results.json'))
  assert.equal(info.result,report.retry.result)
  assert.equal(info.script,hash(fs.readFileSync(__filename)))
  assert.equal(info.confirmed,row.turn.confirmed)
  assert.equal(info.rejected.length,row.turn.failures)
  assert.equal(info.rejected.length,info.failed)
  for (const r of info.rejected) {
    assert.deepEqual(row.turn.actions[r.action-1],['search_replace',r.file])
    assert(!row.after.changed.includes(r.file))
    assert(r.unbound.length>0 && r.reason==='scope' && !r.effect)
  }
  console.log({tag,writes:info.confirmed,rejections:info.rejected.map(r => [r.action,r.file,r.unbound.join(','),r.retry])})
}
if (folder) {
  assert(/^eg-blind-[a-zA-Z0-9]{6}$/.test(folder))
  const root = fs.realpathSync(path.join(os.tmpdir(),folder))
  assert.equal(path.relative(fs.realpathSync(os.tmpdir()),root),folder)
  const tsCreated = fs.statSync(root).birthtimeMs
  assert(tsCreated>=Date.parse(row.startedAt) && tsCreated<=Date.parse(row.finishedAt))
  const dir = path.join(root,'CAOGEN_USER_DATA_DIR','transcripts')
  const files = fs.readdirSync(dir)
  assert.equal(files.length,1)
  assert(/^openai-[a-f0-9-]+\.jsonl$/.test(files[0]))
  const transcript = fs.readFileSync(path.join(dir,files[0]))
  const events = transcript.toString('utf8').trim().split('\n').map(line => JSON.parse(line).event)
  assert.deepEqual(events.filter(e=>e.kind==='user-message').map(e=>hash(e.text)),[hash(spec.objective),hash(spec.prompt)])
  const calls = events.filter(e=>e.kind==='assistant-message').flatMap(e=>e.blocks).filter(b=>b.type==='tool_use')
  assert.deepEqual(calls.map(c=>[c.name,c.input.path || c.input.file_path]),row.turn.actions)
  const known = new Set(spec.files.flatMap(f=>f.args))
  const rejected = events.filter(e=>e.kind==='tool-result'&&e.isError).map(e=>{
    const i = calls.findIndex(c=>c.id===e.toolUseId)
    const c = calls[i], target = c.input.file_path
    const args = spec.files[names.indexOf(target)].args
    const replacement = c.input.replacements[0].new_str
    const ast = ts.createSourceFile(target,replacement,ts.ScriptTarget.Latest,false)
    const unbound = new Set()
    function visit(n){
      if(ts.isIdentifier(n)&&!args.includes(n.text))unbound.add(known.has(n.text)?n.text:'other')
      ts.forEachChild(n,visit)
    }
    visit(ast)
    return {action:i+1,file:target,parameters:args,unbound:[...unbound],proposal:hash(replacement),
      reason:e.content.includes('形参')?'scope':'other',retry:e.content.includes('重试一次'),effect:Boolean(e.effectStatus)}
  })
  const receipt = events.find(e=>e.kind==='turn-result').fileReceipt
  const info = {script:hash(fs.readFileSync(__filename)),result:digest('live/results.json'),transcript:hash(transcript),
    scope:'Synthetic arithmetic expressions only. Identifiers outside each function parameter list, with tool refusals.',
    confirmed:receipt.confirmed,failed:receipt.failed,rejected}
  verify(info)
  fs.writeFileSync(path.join(base,file),JSON.stringify(info,null,2)+'\n',{flag:'wx'})
} else verify(require(path.join(base,file)))

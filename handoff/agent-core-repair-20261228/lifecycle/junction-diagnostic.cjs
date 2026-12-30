// Optional diagnostic only. A Windows directory junction does not certify symlink gates.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { basename, dirname, join, resolve } = require('node:path')
const { createHash } = require('node:crypto')
const lifecycle = name => require(resolve('src/main/data-lifecycle', name + '.ts'))
const { preparationPaths, preparationDraftFiles, preparationSessionKey } = lifecycle('preparation-data-files')
const { taskExecutionAuthorityFiles } = lifecycle('task-execution-authority-data-files')
const { purgeStandaloneSessionFiles } = lifecycle('project-session-purge')
const { collectProjectSessionPortableSlice, importProjectSessionPortableSlice } = lifecycle('project-session-portability')
const { SessionInputService } = require(resolve('src/main/task/session-input-service.ts'))
const { historyStoreDocument } = require(resolve('src/main/history-store-format.ts'))
const temporary = fs.realpathSync(tmpdir())
const base = fs.mkdtempSync(join(temporary, 'eg-junction-check-'))
const fresh = () => fs.mkdtempSync(join(base, 'isolated-'))
const check = []
const write = (path, value) => { fs.mkdirSync(dirname(path), {recursive:true}); fs.writeFileSync(path, value) }
const link = (source, name) => { fs.mkdirSync(dirname(name), {recursive:true}); fs.symlinkSync(source, name, 'junction') }
async function main() {
  assert.equal(process.platform,'win32')
  const root = fresh(), outside = fresh(), selected = 'session-a'
  const external = preparationPaths(outside, selected).files
  write(join(external,'file.md'),'keep')
  link(join(outside, 'preparation-drafts'), join(root, 'preparation-drafts'))
  assert.throws(()=>preparationDraftFiles(root,selected), /not regular/)
  assert.equal(fs.readFileSync(join(external,'file.md'),'utf8'),'keep')
  check.push('refused redirected preparation directory')

  const receipts = fresh(), outsideInputs = fresh()
  write(join(outsideInputs,'keep.txt'),'keep')
  link(outsideInputs,join(receipts,'private','session-inputs'))
  assert.throws(()=>purgeStandaloneSessionFiles(receipts,selected,'sdk-a'),/not regular/)
  assert.equal(fs.readFileSync(join(outsideInputs,'keep.txt'),'utf8'),'keep')
  check.push('refused redirected session inputs')

  const source=fresh(), target=fresh(), outsideFiles=fresh(), project='project-a'
  const meta={id:selected,workspaceId:project,status:'idle'}
  write(join(source,'sessions.json'),JSON.stringify(historyStoreDocument([meta])))
  const text='source'
  const hash=createHash('sha256').update(text).digest('hex')
  const path=join(source,'attachments',selected,'documents','S2',hash+'.txt')
  write(path,text)
  const service = new SessionInputService(source,{meta:()=>meta,send:async()=>{throw Error('offline')}, accepted:async()=>false})
  await service.queue(selected,'request',{text,documents:[{id:hash,hash,path,bytes:text.length,name:'fixture.txt',mime:'text/plain; charset=utf-8',dataClass:'S2',createdAt:'2026-01-01T00:00:00.000Z'}]})
  const slice=collectProjectSessionPortableSlice(source,project,[selected])
  link(outsideFiles,join(target,'attachments'))
  assert.throws(()=>importProjectSessionPortableSlice(target,project,slice), /unsafe receipt target/)
  assert(!fs.existsSync(join(target,'sessions.json')))
  assert.deepEqual(fs.readdirSync(outsideFiles),[])
  check.push('refused redirected attachment import before history write')

  const actual=fresh(), alias=join(base,'alias')
  const tempName='.'+preparationSessionKey(selected)+'.json.fixture.tmp'
  write(join(actual,'private','task-execution-authorities',tempName),'staged')
  link(actual,alias)
  assert.deepEqual(taskExecutionAuthorityFiles(alias,[selected]),[join(alias,'private','task-execution-authorities',tempName)])
  check.push('application data root alias still resolves native private paths')
  console.log(JSON.stringify({platform:process.platform,diagnostic:'directory junction only',certifiesSymlinks:false,check},null,2))
}
main().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>{
  if(dirname(fs.realpathSync(base))===temporary && basename(base).startsWith('eg-junction-check-')) fs.rmSync(base,{recursive:true,force:true})
})

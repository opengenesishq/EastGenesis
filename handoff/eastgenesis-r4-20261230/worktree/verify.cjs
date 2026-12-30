'use strict'
// Run on Windows against an isolated development copy under the local temp folder.
// node verify.cjs <temporary-copy> [new-json-output]
// All Git projects and profiles are created by the fixture itself. No Git is invoked in the source tree.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawn} = require('node:child_process')
const hash = text=>require('node:crypto').createHash('sha256').update(text).digest('hex')
assert.equal(process.platform,'win32')
assert(process.argv[2],'Provide an isolated source copy')
const copy = fs.realpathSync(process.argv[2])
const rel = path.relative(fs.realpathSync(os.tmpdir()),copy)
assert(rel && !rel.startsWith('..') && !path.isAbsolute(rel) && !fs.existsSync(path.join(copy,'.git')))
const {profileEnvironment} = require(path.join(copy,'scripts/session-restart-loopback-required.cjs'))
const entry = 'scripts/workspace-handoff-required.mjs'
const original = fs.readFileSync(path.join(copy,entry),'utf8').replaceAll('\r\n','\n')
const fixture = "  symlinkSync('a.txt', join(repo, 'link'))"
assert.equal(original.split(fixture).length,2)
const regular = original.replace(fixture,"  writeFileSync(join(repo, 'link'), 'regular temporary file')")
  .replace('binary, symlink and untracked','binary, regular and untracked')
  .replace('  assert.equal(meta.isolated, true)',`  assert.equal(meta.isolated, true)
  assert.equal(readFileSync(join(meta.cwd, 'link'),'utf8'),'regular temporary file')
  assert.equal(createRequire(import.meta.url)('node:fs').existsSync(join(meta.cwd, 'ignored')),false)`)
const splitAt = original.indexOf("  writeFileSync(join(repo, 'a.txt'), 'staged")
assert(splitAt>0)
const junction = original.slice(0,splitAt)+`  const fs = createRequire(import.meta.url)('node:fs')
  const path = createRequire(import.meta.url)('node:path')
  const outside = join(root, 'outside')
  const blobs = join(data, 'blobs')
  const file = 'example.txt'
  const sentinel = 'outside contents must survive\\n'
  mkdirSync(outside)
  writeFileSync(join(outside, file), sentinel, {flag:'wx'})
  mkdirSync(join(repo, 'nested'))
  writeFileSync(join(repo, 'nested', file), 'before\\n')
  git(repo, 'add', 'nested')
  git(repo, 'commit', '-m', 'nested file')
  const targetDir = join(root, 'target')
  git(repo, 'worktree', 'add', '-b', 'target', targetDir, 'HEAD')
  writeFileSync(join(repo, 'nested', file), 'planned local change\\n')
  const source = api.captureHandoffFiles(repo, blobs)
  const target = api.captureHandoffFiles(targetDir, blobs)
  const gitDir = realpathSync(resolve(targetDir, git(targetDir, 'rev-parse', '--git-dir')))
  const lock = join(gitDir, 'index.lock')
  const assertInside = directory => {
    const rel = path.relative(root, realpathSync(directory))
    assert(rel && !rel.startsWith('..') && !path.isAbsolute(rel))
  }
  const checkOutside = () => {
    assert.deepEqual(readdirSync(outside), [file])
    assert.equal(readFileSync(join(outside, file),'utf8'),sentinel)
    assert.equal(git(targetDir, 'rev-parse', 'HEAD'),target.head)
    assert.equal(git(targetDir, 'write-tree'),target.indexTree)
  }
  function redirect(dir,label) {
    const nested=join(dir,'nested')
    const saved=join(root,'saved-'+label)
    assertInside(nested)
    assertInside(outside)
    assert.equal(path.dirname(saved),root)
    assert.equal(fs.existsSync(saved),false)
    fs.renameSync(nested,saved)
    symlinkSync(outside,nested,'junction')
    assert(fs.lstatSync(nested).isSymbolicLink())
    assert.equal(realpathSync(nested),realpathSync(outside))
  }
  assertInside(gitDir)
  writeFileSync(lock,'foreign lock',{flag:'wx'})
  assert.throws(()=>api.transferHandoffFiles(source,target,blobs),/索引正被其他操作使用/)
  assert.equal(readFileSync(lock,'utf8'),'foreign lock')
  assert.equal(readFileSync(join(targetDir,'nested',file),'utf8'),'before\\n')
  fs.renameSync(lock,join(root,'retained-lock'))
  checkOutside()
  pass('foreign Git index lock blocks transfer and remains intact')
  redirect(targetDir,'target')
  assert.throws(()=>api.transferHandoffFiles(source,target,blobs),/父路径不能包含符号链接|目标出现新文件/)
  assert.equal(fs.existsSync(lock),false)
  assert.equal(readFileSync(join(root,'saved-target',file),'utf8'),'before\\n')
  checkOutside()
  pass('target directory junction inserted after snapshot blocks transfer without outside writes')
  redirect(repo,'source')
  assert.throws(()=>api.captureHandoffFiles(repo,join(data,'blocked')), /父路径不能包含符号链接/)
  const sentinelHash=createRequire(import.meta.url)('node:crypto').createHash('sha256').update(sentinel).digest('hex')
  assert.equal(fs.existsSync(join(data,'blocked',sentinelHash)),false)
  checkOutside()
  pass('source directory junction at capture rejects external file import')
  assert.throws(()=>api.assertHandoffFilesCurrent(source),/父路径不能包含符号链接/)
  assert.throws(()=>api.transferHandoffFiles(source,target,blobs),/父路径不能包含符号链接/)
  assert.equal(fs.existsSync(lock),false)
  assert.equal(readFileSync(join(root,'saved-source',file),'utf8'),'planned local change\\n')
  checkOutside()
  pass('source directory junction inserted after snapshot blocks reuse of frozen transfer')
`+original.slice(original.indexOf('} finally { rmSync(root,'))
assert(junction.includes('finally { rmSync(root,'))
async function run(id,code){
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'eg-worktree-'+id+'-'))
  const env = profileEnvironment(home,0)
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(home,'empty.gitconfig'),GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0'})
  const child = spawn(process.execPath,code?['--input-type=module','-']:[entry],{
    env,cwd:copy,windowsHide:true,stdio:['pipe','pipe','pipe'],timeout:240000
  })
  let stdout='',stderr=''
  child.stdout.setEncoding('utf8').on('data',s=>stdout+=s)
  child.stderr.setEncoding('utf8').on('data',s=>stderr+=s)
  child.stdin.end(code)
  const {exit,signal}=await new Promise((resolve,reject)=>{
    child.on('error',reject)
    child.on('close',(exit,signal)=>resolve({exit,signal}))
  })
  const checks=stdout.split(/\r?\n/).filter(s=>s.startsWith('PASS ')).map(s=>s.slice(5))
  const deniedFileLink=stderr.includes('EPERM: operation not permitted, symlink')&&stderr.includes('workspace-handoff-required.mjs:42:')
  if(exit && !deniedFileLink)console.error(id,stderr.slice(0,1200))
  console.log(id,'exit',exit,'checks',checks.length,'file link denied',deniedFileLink)
  return {id,exit,signal,sha256:hash(code||original),checks,deniedFileLink,
    error:deniedFileLink?'EPERM: operation not permitted, symlink a.txt -> link, workspace-handoff-required.mjs:42':undefined}
}
async function main(){
  const results=await Promise.all([run('original'),run('regular',regular),run('junction',junction)])
  const [raw,plain,reparse]=results
  const status=(raw.exit===0&&raw.checks.length===8)?'passed':raw.deniedFileLink?'file-symlink-unverified':'failed'
  const passed=plain.exit===0&&plain.checks.length===8&&reparse.exit===0&&reparse.checks.length===4
  const files=[entry,'src/main/workspace-handoff.ts','src/main/git/workspace-handoff-files.ts','src/main/workspace-handoff-operation.ts','src/main/managed-worktree-lifecycle.ts']
  const report={schemaVersion:1,suite:'worktree-handoff-supplemental',generatedAt:new Date().toISOString(),
    platform:process.platform,node:process.version,status,supplementalPassed:passed,
    scope:'Three isolated profiles and temporary Git repositories. Original entry kept unchanged. Regular-file fixture replaces only the file-link creation and adds content checks. Directory junctions verify rejection of redirected parent directories.',
    limits:'Supplementary checks do not validate file symlink preservation. No live provider, user repository, system changes or UI. Original exit status remains separate.',
    hashes:Object.fromEntries(files.map(f=>[f,hash(fs.readFileSync(path.join(copy,f)))])),
    verifier:hash(fs.readFileSync(__filename)),results}
  const json=JSON.stringify(report,null,2)+'\n'
  if(process.argv[3])fs.writeFileSync(path.resolve(process.argv[3]),json,{flag:'wx'})
  else process.stdout.write(json)
  if(!passed||status==='failed')process.exitCode=1
  else if(status==='file-symlink-unverified')process.exitCode=2
}
main().catch(error=>{console.error(error);process.exitCode=1})

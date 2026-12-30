'use strict'
// node git-states.cjs <temporary isolated clone> <fresh-result.json>
// Run the real handoff implementation with the bundle and service stubs from
// the original test. Only the scenario between repository setup and cleanup
// changes. The original script is executed independently in verify.cjs.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawnSync} = require('node:child_process')
const hash = data => require('node:crypto').createHash('sha256').update(data).digest('hex')

function scenario() {
  const load = createRequire(resolve('scripts/.workspace-handoff-fixture.cjs'))
  const fs = load('node:fs')
  const path = load('node:path')
  const blobs = join(data, 'blobs')
  function gitDir(dir) {
    const actual = realpathSync(resolve(dir, git(dir, 'rev-parse', '--git-dir')))
    const rel = path.relative(root, actual)
    assert(rel && !rel.startsWith('..') && !path.isAbsolute(rel))
    return actual
  }
  const gitRoot = gitDir(repo)
  const base = git(repo, 'rev-parse', 'HEAD')
  const baseTree = git(repo, 'write-tree')
  const baseId = git(repo, 'rev-parse', 'HEAD:a.txt')
  const keep = join(root, 'kept')
  mkdirSync(keep)
  const rejectCapture = pattern => {
    const index = readFileSync(join(gitRoot, 'index'))
    assert.throws(() => api.captureHandoffFiles(repo, blobs), pattern)
    assert.deepEqual(readFileSync(join(gitRoot, 'index')), index)
    assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), 'base\n')
    assert(!fs.existsSync(blobs))
  }
  // Create markers only inside the disposable test repository. They represent
  // states checked by the handoff gate, not seven full Git workflows.
  for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'index.lock']) {
    const file = join(gitRoot, marker)
    assert(!fs.existsSync(file))
    const dir = ['rebase-merge', 'rebase-apply', 'sequencer'].includes(marker)
    if (dir) mkdirSync(file)
    const contents = dir ? join(file, 'sentinel') : file
    writeFileSync(contents, base + '\n', {flag:'wx'})
    rejectCapture(/请先完成当前 Git 操作/)
    assert.equal(readFileSync(contents, 'utf8'), base + '\n')
    fs.renameSync(file, join(keep, marker))
    pass('capture preserves active marker ' + marker)
  }
  git(repo, 'update-index', '--add', '--cacheinfo', '160000,' + base + ',fixture-submodule')
  assert(git(repo, 'ls-files', '--stage', '--', 'fixture-submodule').startsWith('160000 ' + base + ' 0\t'))
  rejectCapture(/未解决冲突或 Git 子模块/)
  git(repo, 'read-tree', baseTree)
  pass('gitlink index entry blocks capture')
  const blob = text => execFileSync('git', ['hash-object', '-w', '--stdin'], {
    cwd:repo, env:process.env, input:text, encoding:'utf8'
  }).trim()
  const stagedId = blob('staged in source\n')
  const otherId = blob('target changed independently\n')
  execFileSync('git', ['update-index','--index-info'], {cwd:repo, env:process.env, encoding:'utf8',
    input: '0 ' + '0'.repeat(baseId.length) + '\ta.txt\n' +
      [baseId,stagedId,otherId].map((id,i) => '100644 ' + id + ' ' + (i+1) + '\ta.txt\n').join('')})
  assert.equal(git(repo, 'ls-files', '-u').split('\n').length, 3)
  rejectCapture(/未解决冲突或 Git 子模块/)
  git(repo, 'read-tree', baseTree)
  assert.equal(git(repo, 'write-tree'), baseTree)
  pass('unmerged three-stage index blocks capture without MERGE_HEAD')

  const peer = join(root, 'peer')
  git(repo, 'worktree', 'add', '-b', 'peer', peer, 'HEAD')
  const peerLock = join(gitDir(peer), 'index.lock')
  const capture = dir => api.captureHandoffFiles(dir, blobs)
  writeFileSync(join(repo, 'a.txt'), 'source working copy\n')
  writeFileSync(join(repo, 'draft.txt'), 'untracked source\n', {flag:'wx'})
  writeFileSync(join(peer, 'ignored'), 'preserve target cache\n', {flag:'wx'})
  let source = capture(repo), target = capture(peer)
  function state(dir) {
    return {
      head:git(dir, 'rev-parse', 'HEAD'), ref:git(dir, 'symbolic-ref', 'HEAD'),
      index:readFileSync(join(gitDir(dir), 'index')),
      content:readFileSync(join(dir, 'a.txt')), files:readdirSync(dir).sort(),
      ignored: dir === peer ? readFileSync(join(dir, 'ignored')) : undefined
    }
  }
  function blocked(pattern, dest = target) {
    const before = state(dest.root)
    assert.throws(() => api.transferHandoffFiles(source, dest, blobs), pattern)
    assert.deepEqual(state(dest.root), before)
    assert(!fs.existsSync(join(gitDir(dest.root), 'index.lock')))
    assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), 'source working copy\n')
    assert.equal(readFileSync(join(repo, 'draft.txt'), 'utf8'), 'untracked source\n')
  }
  git(repo, 'branch', '-m', 'source-renamed')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), source.head)
  blocked(/目录或分支身份已变化/)
  pass('source branch rename blocks transfer at unchanged HEAD')
  source = capture(repo)
  git(peer, 'branch', '-m', 'peer-renamed')
  assert.equal(git(peer, 'rev-parse', 'HEAD'), target.head)
  blocked(/目录或分支身份已变化/)
  pass('peer branch rename blocks transfer at unchanged HEAD')
  target = capture(peer)
  git(repo, 'commit', '--allow-empty', '-m', 'Independent source commit')
  assert.notEqual(git(repo, 'rev-parse', 'HEAD'), source.head)
  assert.equal(git(repo, 'write-tree'), source.indexTree)
  blocked(/Git 状态在交接期间发生变化/)
  pass('source HEAD change invalidates frozen transfer with unchanged index')
  source = capture(repo)
  git(peer, 'commit', '--allow-empty', '-m', 'Independent target commit')
  assert(![target.head, source.head].includes(git(peer, 'rev-parse', 'HEAD')))
  assert.equal(git(peer, 'write-tree'), target.indexTree)
  blocked(/目标 Git 状态已被其他工作改变/)
  pass('independent peer commit is preserved after rejection')
  target = capture(peer)
  git(repo, 'update-index', '--cacheinfo', '100644,' + stagedId + ',a.txt')
  assert.notEqual(git(repo, 'write-tree'), source.indexTree)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), source.head)
  blocked(/Git 状态在交接期间发生变化/)
  pass('source index-only edit invalidates frozen transfer')
  source = capture(repo)
  git(peer, 'update-index', '--cacheinfo', '100644,' + otherId + ',a.txt')
  assert(![target.indexTree,source.indexTree].includes(git(peer, 'write-tree')))
  assert.equal(git(peer, 'rev-parse', 'HEAD'), target.head)
  blocked(/目标 Git 状态已被其他工作改变/)
  pass('peer index-only edit survives rejection with the handoff lock cleared')
  // Leave peer intact. Use a separate repository to test identity, then a
  // fresh target branch for the successful recovery scenario below.
  const other = join(root, 'other-repo')
  mkdirSync(other)
  git(other, 'init', '-b', 'other')
  writeFileSync(join(other, 'a.txt'), 'unrelated root\n')
  git(other, 'add', 'a.txt')
  git(other, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@invalid.test', 'commit', '-m', 'Separate Git root')
  blocked(/不属于同一个 Git 仓库/, capture(other))
  pass('a different Git repository is refused with its index and files intact')

  const fresh = join(root, 'fresh')
  git(repo, 'worktree', 'add', '-b', 'fresh', fresh, base)
  target = capture(fresh)
  const lock = join(gitDir(fresh), 'index.lock')
  const prefix = 'caogen-workspace-handoff:'
  const sentinel = (one, two) => prefix + api.handoffHash([one.digest, two.digest]) + '\n'
  const wrong = sentinel(target, source)
  writeFileSync(lock, wrong, {flag:'wx'})
  const unchanged = state(fresh)
  assert.throws(() => api.transferHandoffFiles(source, target, blobs), /索引正被其他操作使用/)
  assert.deepEqual(state(fresh), unchanged)
  assert.equal(readFileSync(lock, 'utf8'), wrong)
  fs.renameSync(lock, join(keep,'other-handoff.lock'))
  pass('another handoff sentinel remains owned by its original operation')
  // A previous run wrote one file, then stopped before preparing the index.
  writeFileSync(lock, sentinel(source, target), {flag:'wx'})
  writeFileSync(join(fresh, 'a.txt'), 'source working copy\n')
  api.transferHandoffFiles(source, target, blobs)
  const converged = () => {
    api.assertTransferredHandoffFiles(source, target)
    api.assertHandoffFilesCurrent(source)
    assert(!fs.existsSync(lock))
    assert.equal(git(fresh, 'rev-parse', 'HEAD'), source.head)
    assert.equal(git(fresh, 'symbolic-ref', 'HEAD'), target.ref)
    assert.equal(git(fresh, 'write-tree'), source.indexTree)
    assert.equal(git(fresh, 'rev-parse', ':a.txt'), stagedId)
    assert.equal(readFileSync(join(fresh, 'a.txt'), 'utf8'), 'source working copy\n')
    assert.equal(readFileSync(join(fresh, 'draft.txt'), 'utf8'), 'untracked source\n')
    assert.equal(git(peer, 'rev-parse', ':a.txt'), otherId)
    assert.equal(readFileSync(join(peer, 'ignored'), 'utf8'), 'preserve target cache\n')
    assert(!fs.existsSync(peerLock))
  }
  converged()
  pass('matching interrupted handoff resumes partial bytes, HEAD and staged state')
  api.transferHandoffFiles(source, target, blobs)
  converged()
  pass('idempotent replay preserves committed, staged, working and untracked layers')
  git(fresh, 'update-index', '--cacheinfo', '100644,' + otherId + ',a.txt')
  assert.throws(() => api.assertTransferredHandoffFiles(source, target), /交接后的 Git 状态已变化/)
  assert.equal(git(fresh, 'rev-parse', ':a.txt'), otherId)
  pass('post-transfer verification detects an index-only change without undoing it')
}

const copy = fs.realpathSync(process.argv[2])
const rel = path.relative(fs.realpathSync(os.tmpdir()), copy)
assert.equal(process.platform, 'win32')
assert(rel && !rel.startsWith('..') && !path.isAbsolute(rel) && !fs.existsSync(path.join(copy,'.git')))
const output = path.resolve(process.argv[3])
assert(!fs.existsSync(output))
const {profileEnvironment} = require(path.join(copy,'scripts/session-restart-loopback-required.cjs'))
const entry = 'scripts/workspace-handoff-required.mjs'
const original = fs.readFileSync(path.join(copy,entry),'utf8').replaceAll('\r\n','\n')
const start = original.indexOf("  writeFileSync(join(repo, 'a.txt'), 'staged")
const end = original.indexOf('} finally { rmSync(root,')
assert(start > 0 && end > start)
const fixture = original.slice(0,start) + ';(' + scenario.toString() + ')()\n' + original.slice(end)
const home = fs.mkdtempSync(path.join(os.tmpdir(),'eg-git-states-'))
const env = profileEnvironment(home,0)
Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(home,'empty.gitconfig'),
  GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0'})
const child = spawnSync(process.execPath,['--input-type=module','-'],{
  cwd:copy,env,input:fixture,encoding:'utf8',windowsHide:true,timeout:300000
})
const checks = (child.stdout || '').split(/\r?\n/).filter(l=>l.startsWith('PASS ')).map(l=>l.slice(5))
const ok = child.status === 0 && checks.length === 20 && new Set(checks).size === 20
const report = {
  schemaVersion:1, suite:'worktree-git-states', generatedAt:new Date().toISOString(),
  platform:process.platform, node:process.version, status:ok?'passed':'failed',
  verifier:hash(fs.readFileSync(__filename)),
  hashes:Object.fromEntries([entry,'src/main/git/workspace-handoff-files.ts','src/main/workspace-handoff.ts',
    'src/main/workspace-handoff-operation.ts','src/main/managed-worktree-lifecycle.ts'].map(name=>[name,hash(fs.readFileSync(path.join(copy,name)))])),
  scope:'Isolated Git repositories with real commits, branches, staged objects and handoff calls. Seven marker files or directories simulate active operations. Service and Electron stubs come from the original fixture.',
  exit:child.status, signal:child.signal, fixture:hash(fixture), checks
}
fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(report.status, 'Git states', child.status, checks.length)
if (!ok) {
  process.exitCode = 1
  console.error((child.stderr || child.error?.code || '').replace(/[A-Z]:[\\/]\S+/gi,'<fixture>').slice(-1500))
}

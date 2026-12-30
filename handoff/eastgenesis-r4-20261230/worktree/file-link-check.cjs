'use strict'
// node file-link-check.cjs <isolated temporary clone> <new-results.json>
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const sha = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex')
const tmp = fs.realpathSync(os.tmpdir())
const copy = fs.realpathSync(process.argv[2])
const rel = path.relative(tmp, copy)
assert.equal(process.platform, 'win32')
assert(rel && !rel.startsWith('..') && !path.isAbsolute(rel) && !fs.existsSync(path.join(copy, '.git')))
const resultFile = path.resolve(process.argv[3])
assert(!fs.existsSync(resultFile))
const { profileEnvironment } = require(path.join(copy, 'scripts/session-restart-loopback-required.cjs'))
const entry = 'scripts/workspace-handoff-required.mjs'
const base = fs.readFileSync(path.join(copy, entry), 'utf8').replaceAll('\r\n', '\n')
const before = base.indexOf("  writeFileSync(join(repo, 'a.txt'), 'staged")
const after = base.indexOf('} finally { rmSync(root,')
assert(before > 0 && after > before)
// Reuse the original bundler and real handoff module. Replace only the generated
// supplementary scenario. The original fixture's Electron and service stubs
// remain in place. The handoff methods and Git commands are real.
const fixture = base.slice(0, before) + String.raw`
  const require = createRequire(import.meta.url)
  const fs = require('node:fs')
  const {spawnSync} = require('node:child_process')
  const digest = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex')
  const tools = join(root, 'tools')
  mkdirSync(tools)
  writeFileSync(join(tools, 'a.txt'), 'fixture only\n', {flag: 'wx'})
  const cmd = (program, args) => spawnSync(program, args, {
    cwd:tools, env:process.env, encoding:'utf8', windowsHide:true, timeout:30000
  })
  const probes = []
  function record(tool, name, exit, reason) {
    const filename = join(tools, name)
    const stat = fs.lstatSync(filename, {throwIfNoEntry:false})
    const native = Boolean(stat?.isSymbolicLink())
    if (native) {
      assert.equal(realpathSync(filename), realpathSync(join(tools, 'a.txt')))
      assert.equal(readFileSync(filename, 'utf8'), 'fixture only\n')
    }
    probes.push({tool, exit, reason, native, regular:Boolean(stat?.isFile())})
  }
  try {
    symlinkSync('a.txt', join(tools, 'node-link'), 'file')
    record('Node fs.symlinkSync', 'node-link', 0)
  } catch (e) {
    assert(['EPERM','EACCES'].includes(e.code))
    record('Node fs.symlinkSync','node-link',1,e.code)
  }
  const py = cmd('python.exe', ['-B','-S','-c',
    "import os,sys\ntry: os.symlink('a.txt','python-link')\nexcept OSError as e: print(e.winerror);sys.exit(1)"])
  record('Python os.symlink', 'python-link', py.status,
    py.error?.code || (py.status === 0 ? undefined : /^\d+$/.test(py.stdout.trim()) ? 'WinError ' + py.stdout.trim() : 'failed'))
  const ps = cmd('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop';try {New-Item -ItemType SymbolicLink -Path 'ps-link' -Target '.\\a.txt'|Out-Null} catch {Write-Output $_.Exception.HResult;exit 1}"])
  record('PowerShell New-Item', 'ps-link', ps.status,
    ps.error?.code || (ps.status === 0 ? undefined : /^-?\d+$/.test(ps.stdout.trim()) ? 'HRESULT ' + ps.stdout.trim() : 'failed'))
  git(tools, 'init', '-b', 'main')
  const blob = (dir, text) => execFileSync('git',['hash-object','-w','--stdin'], {
    cwd:dir, input:text, encoding:'utf8', env:process.env
  }).trim()
  const internal = blob(tools, 'a.txt')
  git(tools, 'update-index', '--add', '--cacheinfo', '120000,' + internal + ',git-link')
  const checkout = cmd('git', ['-c', 'core.symlinks=true', 'checkout-index', '--', 'git-link'])
  record('Git checkout core.symlinks=true','git-link',checkout.status,
    checkout.error?.code || (checkout.status === 0 ? undefined :
      /(?:symbolic link|symlink).*(?:permission|permitted|privilege)/i.test(checkout.stderr) ? 'link denied' : 'checkout failed'))
  console.log('PROBES ' + JSON.stringify(probes))

  // The sentinel is outside both Git worktrees but inside this one fixture.
  const sentinel = join(root, 'outside.txt')
  const target = join(root, 'peer')
  const pointer = '../outside.txt'
  const name = 'outside-link'
  const bytes = Buffer.from('synthetic outside contents must remain unchanged\n')
  const blobs = join(data, 'blobs')
  const textHash = digest(Buffer.from(pointer))
  writeFileSync(sentinel, bytes, {flag:'wx'})
  git(repo, 'config', '--local', 'core.symlinks', 'false')
  git(repo, 'worktree', 'add', '-b', 'peer', target, 'HEAD')
  const id = blob(repo, pointer)
  git(repo, 'update-index', '--add', '--cacheinfo', '120000,' + id + ',' + name)
  git(repo, 'checkout-index', '--', name)
  function checkPointer(where) {
    const file = join(where, name)
    assert.equal(fs.lstatSync(file).isFile(), true)
    assert.equal(fs.lstatSync(file).isSymbolicLink(), false)
    assert.equal(readFileSync(file, 'utf8'), pointer)
    assert.equal(git(where,'ls-files','--stage','--',name), '120000 ' + id + ' 0\t' + name)
    assert.equal(git(where,'cat-file','-p', ':' + name), pointer)
  }
  function checkOutside() {
    assert.deepEqual(readFileSync(sentinel), bytes)
    assert(!fs.existsSync(join(blobs, digest(bytes))))
  }
  checkPointer(repo)
  pass('Git mode 120000 materialized as regular pointer text with core.symlinks=false')
  const source = api.captureHandoffFiles(repo, blobs)
  const firstPeer = api.captureHandoffFiles(target, blobs)
  const captured = source.files.find(f=>f.path === name)
  assert.equal(captured.kind,'file')
  assert.equal(captured.sha256,textHash)
  assert.equal(captured.bytes,Buffer.byteLength(pointer))
  assert.equal(readFileSync(join(blobs, textHash),'utf8'), pointer)
  checkOutside()
  pass('capture stores pointer text only and does not import the external sentinel')
  api.transferHandoffFiles(source, firstPeer, blobs)
  api.assertTransferredHandoffFiles(source, firstPeer)
  checkPointer(repo)
  checkPointer(target)
  checkOutside()
  pass('real handoff preserves staged mode 120000 and plain pointer in the peer')
  const peer = api.captureHandoffFiles(target,blobs)
  assert(api.sameHandoffContents(source,peer))
  api.transferHandoffFiles(peer, source, blobs)
  api.assertTransferredHandoffFiles(peer, source)
  checkPointer(repo)
  checkOutside()
  pass('reverse transfer retains Git link identity without writing through the pointer')
  writeFileSync(join(target, name), 'unrelated target edit\n')
  assert.throws(()=>api.transferHandoffFiles(source, peer, blobs), /目标文件|目标出现|修改|改变/)
  assert.equal(readFileSync(join(target,name),'utf8'),'unrelated target edit\n')
  checkOutside()
  checkPointer(repo)
  pass('changed peer pointer blocks repeat transfer without overwriting the edit')
  writeFileSync(join(target, name),pointer)
  writeFileSync(join(repo,name),'../different-target.txt')
  assert.throws(()=>api.assertHandoffFilesCurrent(source),/交接期间发生变化/)
  assert.throws(()=>api.transferHandoffFiles(source,peer,blobs),/交接期间发生变化/)
  checkPointer(target)
  checkOutside()
  pass('changed source pointer invalidates the frozen handoff')
  if (probes[0].native) {
    const nativeDir = join(root,'native-repo')
    const nativePeer = join(root,'native-peer')
    mkdirSync(nativeDir)
    git(nativeDir, 'init', '-b','main')
    git(nativeDir, 'config','--local','user.name','Fixture')
    git(nativeDir, 'config','--local','user.email','fixture@invalid.test')
    writeFileSync(join(nativeDir,'a.txt'),'initial\n')
    git(nativeDir,'add','a.txt')
    git(nativeDir,'commit','-m','fixture')
    git(nativeDir,'worktree','add','-b','peer',nativePeer,'HEAD')
    symlinkSync(pointer,join(nativeDir,name),'file')
    const one = api.captureHandoffFiles(nativeDir,blobs)
    const two = api.captureHandoffFiles(nativePeer,blobs)
    assert.equal(one.files.find(f=>f.path===name).kind,'symlink')
    api.transferHandoffFiles(one,two,blobs)
    assert(fs.lstatSync(join(nativePeer,name)).isSymbolicLink())
    assert.equal(fs.readlinkSync(join(nativePeer,name)).replaceAll('\\','/'),pointer)
    checkOutside()
    pass('native file symlink retained as a link and external bytes excluded')
  }
` + base.slice(after)

function run(code) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'eg-link-probe-')))
  const env = profileEnvironment(home, 0)
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, 'empty.gitconfig'),
    GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0'
  })
  const child = spawnSync(process.execPath, code ? ['--input-type=module', '-'] : [entry], {
    cwd: copy, env, input: code, encoding: 'utf8', windowsHide: true, timeout: 180000
  })
  const lines = child.stdout.split(/\r?\n/)
  const probeLine = lines.find(line => line.startsWith('PROBES '))
  const deniedFileLink = /EPERM: operation not permitted, symlink/.test(child.stderr)
  const assertion = child.stderr.match(/(?:AssertionError|Error|SyntaxError|TypeError)[^\n]{0,130}/)?.[0]
  if (child.status && !deniedFileLink) {
    console.error('fixture', child.status, assertion?.replace(/[A-Z]:[\\/]\S+/gi, '<fixture>'))
    console.error(child.stderr.match(/(?:\[eval\d*\]|<anonymous>):\d+:\d+/)?.[0])
  }
  return { exit: child.status, signal: child.signal, deniedFileLink,
    digest: sha(code || base), checks: lines.filter(l=>l.startsWith('PASS ')).map(l=>l.slice(5)),
    probes: probeLine ? JSON.parse(probeLine.slice(7)) : undefined }
}

const original = run()
const supplemental = run(fixture)
const genuine = original.exit === 0 && original.checks.length === 8
const probes = supplemental.probes || []
const passed = probes.length === 4 && supplemental.exit === 0 &&
  supplemental.checks.length === 6 + Number(probes[0].native)
const report = {
  schemaVersion: 1, suite: 'worktree-file-links', generatedAt: new Date().toISOString(),
  platform: process.platform, node: process.version, verifier: sha(fs.readFileSync(__filename)),
  status: genuine && passed ? 'passed' : original.deniedFileLink && passed ? 'file-symlink-unverified' : 'failed',
  originalFileLinkPassed: genuine, supplementalPassed: passed,
  scope: 'Local temporary repositories and fixtures only. No privilege changes. Git pointer text is not a native Windows symlink.',
  hashes: Object.fromEntries([entry, 'src/main/git/workspace-handoff-files.ts', 'src/main/workspace-handoff.ts',
    'src/main/workspace-handoff-operation.ts', 'src/main/managed-worktree-lifecycle.ts'].map(name =>
      [name, sha(fs.readFileSync(path.join(copy, name)))])),
  original, supplemental
}
fs.writeFileSync(resultFile, JSON.stringify(report,null,2)+'\n', {flag:'wx'})
console.log(report.status, 'original', original.exit, original.checks.length, 'supplemental', supplemental.exit, supplemental.checks.length)
console.log(JSON.stringify(probes))
process.exitCode = report.status === 'passed' ? 0 : report.status === 'file-symlink-unverified' ? 2 : 1

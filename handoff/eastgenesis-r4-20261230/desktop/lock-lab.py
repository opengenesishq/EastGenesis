"""Independent experiment. No edits to the project or existing candidate."""
import argparse
from difflib import unified_diff
import json
from pathlib import Path
import subprocess

from audit import ensure
from frozen import HERE, digest, load, process_env, save, verify
from matrix import checked, destination

SOURCE='src/main/project-workspace/ledger-shadow-lock.ts'
SUPPORT='src/main/project-workspace/errors.ts'


def proposal(s):
    def replace(old,new):
        nonlocal s
        ensure(s.count(old)==1,'Unexpected source')
        s=s.replace(old,new)
    replace("import { lstat, mkdir, open, readFile, unlink }", "import { type FileHandle, lstat, mkdir, open, readFile, unlink }")
    replace("  const startedAt = Date.now()", "  const startedAt = Date.now()\n  let transientOpens = 0")
    replace("      await persistLockOwner(lockPath, owner)", """      // Windows can transiently refuse an exclusive create during lock turnover.
      // Retry only the open, never owner persistence or the protected command.
      const handle = await open(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600)
        .catch((error: NodeJS.ErrnoException) => {
          if (process.platform !== 'win32' || error.code !== 'EPERM' || error.syscall !== 'open' ||
              transientOpens >= 2 || Date.now() - startedAt + LOCK_WAIT_MS >= LOCK_TIMEOUT_MS) throw error
          transientOpens++
          return undefined
        })
      if (!handle) {
        await sleep(LOCK_WAIT_MS)
        continue
      }
      await persistLockOwner(lockPath, owner, handle)""")
    replace("""async function persistLockOwner(lockPath: string, owner: LockOwner): Promise<void> {
  const handle = await open(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600)""",
            """async function persistLockOwner(lockPath: string, owner: LockOwner, handle: FileHandle): Promise<void> {""")
    return s


def run(tag,trial):
    origin=destination(tag,'build')
    m=load(origin/'manifest.json')
    verify(origin,m)
    candidate=load(HERE/tag/'candidate.json')
    ensure(candidate['manifest']==digest(origin/'manifest.json'),'Candidate changed')
    source=origin/SOURCE
    support=origin/SUPPORT
    ensure(digest(source)==m['files'][SOURCE] and digest(support)==m['files'][SUPPORT],'Input pin')
    out=HERE/tag/('lock-'+trial)
    out.mkdir()
    env=process_env(destination(tag+'-bg','desktop'))
    body=source.read_text('utf-8')
    after=proposal(body)
    patch=out/'proposal.patch'
    patch.write_text(''.join(unified_diff(body.splitlines(True),after.splitlines(True),'a/'+SOURCE,'b/'+SOURCE)),
                     encoding='utf-8',newline='\n')
    # Check the exact diff on a clean, disposable two-file copy. The shared
    # project and all candidate directories remain byte-for-byte unchanged.
    work=out/'fixture'
    target=work/SOURCE
    target.parent.mkdir(parents=True)
    target.write_bytes(source.read_bytes())
    (work/SUPPORT).write_bytes(support.read_bytes())
    subprocess.run(['git','-c','core.autocrlf=false','apply','--check',str(patch)],cwd=work,env=env,check=True)
    subprocess.run(['git','-c','core.autocrlf=false','apply',str(patch)],cwd=work,env=env,check=True)
    ensure(target.read_text('utf-8')==after,'Applied diff differs')
    project=work/'tsconfig.json'
    project.write_text(json.dumps({'extends':Path(*(['..']*(len(work.relative_to(HERE.parents[2]).parts))),'tsconfig.node.json').as_posix(),
        'include':[SOURCE,SUPPORT]},indent=2)+'\n',encoding='utf-8')
    runner=HERE/'lock-lab.cjs'
    with (out/'typecheck.log').open('xb') as stream:
        subprocess.run(['node',str(origin/'node_modules/typescript/bin/tsc'),'-p',str(project),'--noEmit'],
                       cwd=work,env=env,stdout=stream,stderr=subprocess.STDOUT,check=True)
    with (out/'tests.log').open('xb') as stream:
        subprocess.run(['node',str(runner),str(source),str(target),str(out/'results.json')],cwd=work,
                       env=env,stdout=stream,stderr=subprocess.STDOUT,check=True)
    verify(origin,m)
    rec=load(out/'results.json')
    ensure(rec['source']==digest(source) and rec['proposal']==digest(target) and
           rec['suite']==digest(runner) and rec['passed'] is True,'Proof changed')
    proof=dict(status='passed',scope='isolated-diagnostic-only',candidate=candidate,input=digest(source),
               diff=digest(patch),approximation=digest(target),fixture=digest(runner),
               output=digest(out/'results.json'),script=digest(Path(__file__)),cases=len(rec['cases']),
               expectedFailure=rec['cases'][1],compiler='tsc --noEmit',originUnchanged=True)
    save(out/'proof.json',proof)
    print(proof['status'],proof['cases'],proof['expectedFailure'],rec['contention'])


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('tag')
    p.add_argument('trial')
    args=p.parse_args()
    run(checked(args.tag),checked(args.trial))

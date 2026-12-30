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
    replace("""    try {
      await persistLockOwner(lockPath, owner)
      return owner
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (await reapAbandonedLock(lockPath)) continue
      await sleep(LOCK_WAIT_MS)
    }""","""    let handle: FileHandle
    try {
      handle = await open(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600)
    } catch (error) {
      const { code, syscall } = error as NodeJS.ErrnoException
      if (code === 'EEXIST') {
        if (await reapAbandonedLock(lockPath)) continue
      } else if (process.platform === 'win32' && code === 'EPERM' && syscall === 'open' &&
                 transientOpens < 2 && Date.now() - startedAt + LOCK_WAIT_MS < LOCK_TIMEOUT_MS) {
        // Retry only an exclusive create that did not return a handle.
        transientOpens++
      } else {
        throw error
      }
      await sleep(LOCK_WAIT_MS)
      continue
    }
    await persistLockOwner(lockPath, owner, handle)
    return owner""")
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
    script='scripts/project-workspace-shadow-lock-required.cjs'
    runner=HERE/Path(script).name
    patch=out/'proposal.patch'
    trial_body=''.join(unified_diff(body.splitlines(True),after.splitlines(True),'a/'+SOURCE,'b/'+SOURCE))
    test_body=''.join(unified_diff([],runner.read_text('utf-8').splitlines(True),'/dev/null','b/'+script))
    patch.write_text(trial_body+'diff --git a/'+script+' b/'+script+'\nnew file mode 100644\n'+test_body,encoding='utf-8',newline='\n')
    work=out/'fixture'
    target=work/SOURCE
    target.parent.mkdir(parents=True)
    target.write_bytes(source.read_bytes())
    (work/SUPPORT).write_bytes(support.read_bytes())
    control=out/'control'
    (control/SOURCE).parent.mkdir(parents=True)
    (control/SOURCE).write_bytes(source.read_bytes())
    (control/SUPPORT).write_bytes(support.read_bytes())
    (control/script).parent.mkdir()
    (control/script).write_bytes(runner.read_bytes())
    subprocess.run(['git','-c','core.autocrlf=false','apply','--check',str(patch)],cwd=work,env=env,check=True)
    subprocess.run(['git','-c','core.autocrlf=false','apply',str(patch)],cwd=work,env=env,check=True)
    ensure(target.read_text('utf-8')==after and (work/script).read_text('utf-8')==runner.read_text('utf-8'),'Applied diff differs')
    project=work/'tsconfig.json'
    project.write_text(json.dumps({'extends':Path(*(['..']*(len(work.relative_to(HERE.parents[2]).parts))),'tsconfig.node.json').as_posix(),
        'include':[SOURCE,SUPPORT]},indent=2)+'\n',encoding='utf-8')
    with (out/'typecheck.log').open('xb') as stream:
        subprocess.run(['node',str(origin/'node_modules/typescript/bin/tsc'),'-p',str(project),'--noEmit'],
                       cwd=work,env=env,stdout=stream,stderr=subprocess.STDOUT,check=True)
    rows={}
    for label,folder in [('original',control),('experiment',work)]:
        with (out/(label+'.json')).open('xb') as stream:
            result=subprocess.run(['node',script],cwd=folder,env=env,stdout=stream)
        data=load(out/(label+'.json'))
        ensure(result.returncode==int(label=='original') and data['total']==len(data['rows'])==20,'Regression')
        rows[label]={'code':result.returncode,'passed':data['passed'],'total':data['total'],
                     'cases':digest(out/(label+'.json')),'failed':[r['name'] for r in data['rows'] if not r['ok']]}
    ensure(rows['experiment']['passed']==20 and not rows['experiment']['failed']
           and 'EEXIST in write' in rows['original']['failed'],'Negative control')
    contention=HERE/'lock-lab.cjs'
    with (out/'tests.log').open('xb') as stream:
        subprocess.run(['node',str(contention),str(source),str(target),str(out/'results.json')],cwd=work,
                       env=env,stdout=stream,stderr=subprocess.STDOUT,check=True)
    verify(origin,m)
    rec=load(out/'results.json')
    ensure(rec['source']==digest(source) and rec['proposal']==digest(target) and
           rec['suite']==digest(contention) and rec['passed'] is True,'Proof changed')
    proof=dict(status='passed',scope='isolated-diagnostic-only',candidate=candidate,input=digest(source),
               diff=digest(patch),experiment=digest(target),fixture=digest(runner),checks=rows,
               output=digest(out/'results.json'),script=digest(Path(__file__)),physicalCases=len(rec['cases']),
               contention=rec['contention'],compiler='tsc --noEmit',originUnchanged=True)
    save(out/'proof.json',proof)
    print(proof['status'],rows,rec['contention'])


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('tag')
    p.add_argument('trial')
    args=p.parse_args()
    run(checked(args.tag),checked(args.trial))

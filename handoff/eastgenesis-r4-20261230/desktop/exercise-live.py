"""Use one private Chrome and one isolated Electron window. Never run alongside other desktop checks."""
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from frozen import HERE, digest, load, process_env, save, verify

root = Path(sys.argv[1]).resolve(strict=True)
out = Path(sys.argv[2]).resolve()
mode = sys.argv[3]
focus = sys.argv[4] if len(sys.argv)>4 else 'background'
if focus not in ('background','focused'):
    raise ValueError(focus)
if mode not in ('browser','app'):
    raise ValueError(mode)
manifest = load(root / 'manifest.json')
verify(root, manifest)
out.mkdir()
runner = HERE / 'exercise-live.cjs'
exercise = HERE / '上手' / '双开关练习.html'
owner = HERE / 'exercise-owner.cjs'
result = dict(start=datetime.now(timezone.utc).isoformat(),status='running',source=manifest['inputGroupDigest'],focus=focus,owner=digest(owner),
              build=manifest['outputGroupDigest'],driver=digest(runner),exercise=digest(exercise),layout=mode)
save(out / 'proof.json',result)
work = subprocess.run(['node',str(runner),str(out),mode,focus],cwd=root,env=process_env(root),creationflags=subprocess.CREATE_NO_WINDOW)
verify(root,manifest)
trace = load(out/'result.json')
ok = work.returncode == 0 and trace['stage'] == 'passed' and trace['exercise'] == result['exercise'] == digest(exercise) and digest(runner) == result['driver']
if focus == 'focused':
    ok &= trace.get('ownerFocused') == 2 and digest(owner) == result['owner']
result.update(finish=datetime.now(timezone.utc).isoformat(),status='passed' if ok else 'failed',unchanged=True,code=work.returncode,record=digest(out/'result.json'))
save(out / 'proof.json',result)
if not ok:
    sys.exit(1)


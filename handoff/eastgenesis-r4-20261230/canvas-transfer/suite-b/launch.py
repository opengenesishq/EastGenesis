"""Use an isolated release clone under TEMP. No user profile or network provider."""
from pathlib import Path
import sys,os,subprocess
BASE=Path(__file__).resolve().parent
sys.path.insert(0,str(BASE.parents[1]))
import matrix as m
action,tag=sys.argv[1:3]
assert action in ['bind','loopback','partial','overfit','live']
src=m.destination(m.checked(tag),'addon')
inventory=m.load(src/'manifest.json')
m.verify_files(src,inventory)
env=m.process_env(src,gpu=action=='live')
env.update(TEMP=str(m.TEMP),TMP=str(m.TEMP))
def run(*argv):
    return subprocess.run(['node',*map(str,argv)],cwd=src,env=env).returncode
if action=='bind':
    status=run(BASE/'bind.cjs',src,'create')
elif action=='live':
    status=run('--require',BASE/'observe.cjs',BASE/'run.cjs',src,'live-first','live','direct','original')
else:
    status=run(BASE/'run.cjs',src,action+'-direct',action,'direct','original')
m.verify_files(src,inventory)
sys.exit(status)

"""Observe the Electron entry condition in an external diagnostic copy only."""
import argparse,subprocess,sys
from rerun import m,TEST,OLD

new="""if(process.versions.electron) fs.appendFileSync(path.join(__dirname,'entry-observed.jsonl'), JSON.stringify({isElectron:!!process.versions.electron, isMainModule: require.main===module, designated:process.env.EG_DESKTOP_SCRIPT===__filename})+'\\n')
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)"""
def expected_source(folder):
    original=(folder/TEST).read_text('utf8')
    if original.count(OLD.decode())!=1 or original.count("require('./")!=2:
        raise ValueError('Probe applies only to the old guarded script')
    return original.replace(OLD.decode(),new).replace("require('./","require('./scripts/")

def run(origin,tag):
    build=m.destination(origin,'build')
    manifest=m.load(build/'manifest.json')
    m.verify_files(build,manifest)
    dest=m.initialize(tag,'goal',build)
    m.verify_files(dest,manifest)
    external=dest/'goal-execution-loopback-required.cjs'
    external.write_text(expected_source(dest),'utf8')
    job=subprocess.run(['node',external.name,'probe-results'],cwd=dest,env=m.process_env(dest))
    m.verify_files(dest,manifest)
    print((dest/'entry-observed.jsonl').read_text('utf8'))
    return job.returncode

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('origin')
    ap.add_argument('tag')
    args=ap.parse_args()
    sys.exit(run(args.origin,args.tag))

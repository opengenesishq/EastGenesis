"""Run from project root with python -S -X utf8 matrix.py <unique tag> <lanes...>.
Every lane uses the exact same compiled build and clean data directories.
On Windows the compact root also avoids long paths in native dependencies.
"""
import concurrent.futures as futures
import sys,os,json,subprocess,hashlib,time,shutil,re
from pathlib import Path
BASE=Path(__file__).resolve().parent
R3=BASE.parent/'eastgenesis-goal-20261229'
REPO=BASE.parents[1]
TEMP=Path(os.environ['TEMP']).resolve()
LAB=TEMP/'EastGenesis-DeskLab-20261229-91ee'
def digest(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def load(f):return json.loads(f.read_text('utf-8-sig'))
def save(f,record):
    stage=f.with_name(f.name+'.part')
    stage.write_text(json.dumps(record,ensure_ascii=False,indent=2)+'\n','utf-8')
    stage.replace(f)
def checked(token):
    if not re.fullmatch('[a-z0-9][a-z0-9-]{0,22}',token):raise ValueError('invalid lane or build tag')
    return token
def destination(tag,lane):return TEMP/('eg4-'+checked(tag)+'-'+checked(lane))
def observer(manifest):
    # The second fixture only collects a new audit event. Keep the original
    # probe and the original input pins for rechecking previously run builds.
    pins={
      '2bd009929730674738b84a017625ff17607c64110f55351e8823fb53fe7be2f9':('capture-model.cjs','02355ba5fcea134cf9f343f1bf4013176af84740c6bdb4686ca5f33642b0b2ee'),
      '8a2d91a977ca6b3000d7664c26f1e1e7a71367cc7c335348937002a1240fafad':('capture-model-status.cjs','aa8bafa54d708d01b67e47f7ee2348b65cda45d812c898e3045c67e263e47eaa')
    }
    name,sha=pins[manifest['files']['scripts/context-meaning-local-model.cjs']]
    p=BASE/'context-review'/name
    if digest(p)!=sha:raise ValueError('unrecognized model observer')
    return p
def npm(*keys):return ['npm:test:'+key+':required' for key in keys]
LANES={
 'core':npm('agent-core'),
 'full':['npm:test'],
 'continuity':npm('agent-continuity'),
 'interaction':npm('agent-experience')+['provider-context-loopback-required.cjs'],
 'display':['plan-budget-press-required.cjs','composer-overflow-required.mjs'],
 'original-gates':['context-fidelity-loopback-required.cjs']+npm('context-pack','context-pack-lifecycle','outbound-context','local-plan-session'),
 'safety':npm('canonical-request-budget','agent-resilience'),
 'proof':['proof:original','proof:plain','proof:explicit']+npm('completed-tool-handoff'),
 'code':npm('project-authority','workbench-batch','workbench-project')+['ui'],
 'git':npm('project-git-review','headless-review','team-dag'),
 'context':npm('context-decisions')+['scope','compound','faults'],
 'receipts':['transport','decision','follow'],
 'report':npm('workbench','office-csv-pair','research-report'),
 'goal':npm('monthly-usage','goal-completion','goal-execution','maintenance')+['tsx:goal-objective-boundary-required.ts'],
 'parallel':npm('team-capacity','project-revision'),
 'meter':['tsx:openai-stream-termination-required.ts','model-attempt-usage-required.mjs','request-budget-reconciliation-required.mjs'],
 'graph':['graph'],
 'resources':['provider-restart-recheck.mjs']+npm('office-local-revision','task-effect-recovery','session-model-handoff',
    'session-routing-recovery','session-model-change')+['side-chat-required.mjs'],
 'early':['approval-early'],'wait':['approval-wait'],
 'deskapi':npm('desktop-takeover')+['npm:test:desktop-assist:evidence','audio'],
 'contracts':npm('effect-entry-inventory','task-budget','verified-delivery','office-requirements-audit')+['request-budget-reconciliation-required.mjs','composer-outbound-preview-required.mjs','desktop-control-inventory-required.mjs','desktop-form-matrix-required.mjs','provider-first-save-restart-loopback-required.cjs'],
 'office':npm('office-delivery'),
 'officegit':npm('office-delivery'),
 'tree':['workspace-handoff-required.mjs'],
 'gpu':['long-all','craft','transfer','resume','boundary','decision-local','project-local'],
 'team':['team'],
 'choices':['choice-original','choice-r4','choice-challenge'],
 'focus':npm('project-authority','maintenance','office-csv-pair','research-report','team-dag','goal-completion'),
 'build':[],'package':[],'desktop':[],'ui':[],'modeldesk':[],'holdout':[],'packaudit':[],'addon':[]
}
COMMANDS={
 'graph':'team-graph-required.mjs graph',
 'ui':'workbench-project-required.cjs review-ui ui',
 'compound':'context-tool-scope-required.cjs compound --compound',
 'scope':'context-tool-scope-required.cjs scope',
 'faults':'context-summary-faults-required.cjs faults',
 'transport':'transport-receipts-loopback-required.cjs transport',
 'decision':'decision-loopback-required.cjs decisions',
 'follow':'workbench-followup-loopback-required.cjs follow',
 'team':'team-dag-loopback-required.cjs team',
 'audio':'desktop-practice-audio-required.cjs',
 'long-r4':'context-meaning-local-model.cjs long-r4 --r4 archive harbor',
 'long-all':'context-meaning-local-model.cjs long-all --all harbor archive museum depot',
 'long':'context-meaning-local-model.cjs original-long',
 'craft':'workbench-local-model.cjs craft',
 'transfer':'workbench-transfer-local-model.cjs transfer',
 'resume':'workbench-continuity-local-model.cjs resume',
 'boundary':'decision-boundary-local-model.cjs boundary',
 'decision-local':'decision-evidence-local-model.cjs evidence-local',
 'project-local':'workbench-project-required.cjs project-local live',
 'choice-original':'context-pending-loopback-required.cjs pending',
 'choice-r4':'context-pending-loopback-required.cjs pending-r4 --r4',
 'choice-challenge':'context-pending-loopback-required.cjs challenged --challenge'
}
# Keep only system + locale variables for the outer process. The Electron
# fixtures replace the inner user profile again and reject unexpected requests.
def process_env(where,gpu=False,host_paths=False):
    allow='path pathext systemroot windir comspec programfiles programfiles(x86) programw6432 homedrive systemdrive number_of_processors processor_architecture os lang programdata allusersprofile public computername'.split()
    if host_paths:allow.extend('home userprofile localappdata appdata'.split())
    env={k:v for k,v in os.environ.items() if k.lower() in allow}
    for key,part in {'USERPROFILE':'home','HOME':'home','LOCALAPPDATA':'local','APPDATA':'roaming','TEMP':'tmp','TMP':'tmp'}.items():
        env.setdefault(key,str(where/part))
    env.update(npm_config_offline='true',npm_config_update_notifier='false',npm_config_cache=str(where/'tmp/cache'),
        CAOGEN_USER_DATA_DIR=str(where/'tmp/app-data'),CAOGEN_MEMORY_DIR=str(where/'tmp/memory'),
        GIT_CONFIG_NOSYSTEM='1',GIT_CONFIG_GLOBAL=os.devnull,GIT_TERMINAL_PROMPT='0',GIT_ALLOW_PROTOCOL='file',
        CSC_IDENTITY_AUTO_DISCOVERY='false')
    if gpu:
        model=LAB/'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'
        env.update(EG_LLAMA_EXE=str(LAB/'runtime/llama-server.exe'),EG_LLAMA_GGUF=str(model))
    return env
def verify_files(where,m):
    for part in ['files','outputs','support']:
        for name,h in m[part].items():
            path=where/name
            if not path.is_file() or digest(path)!=h:raise ValueError('input changed: '+name)
    for sub,part in [('src','files'),('scripts','files'),('resources','files'),('out','outputs')]:
        extras=[p.relative_to(where).as_posix() for p in (where/sub).rglob('*') if p.is_file() and p.relative_to(where).as_posix() not in m[part]]
        if extras:raise ValueError('unexpected files: '+str(extras[:5]))
def initialize(tag,name,origin):
    dest=destination(tag,name)
    if dest.exists():raise FileExistsError(dest.name)
    m=load(origin/'manifest.json')
    if not all(v['code']==0 for v in load(origin/'stage-run.json')):raise ValueError('build failed')
    cmd=[sys.executable,'-S','-X','utf8',str(R3/'isolate.py'),'package' if name=='package' else 'clone',str(dest),str(origin)]
    subprocess.run(cmd,cwd=REPO,check=True)
    if m!=load(dest/'inputs.json'):raise ValueError('candidate mismatch')
    save(dest/'manifest.json',m)
    if name=='officegit':
        env=process_env(dest)
        for command in [['init','-q'],['-c','core.autocrlf=false','add','-f','--','src','scripts','resources','package.json','package-lock.json'],
                    ['-c','core.hooksPath=NUL','-c','user.name=Local QA','-c','user.email=local@example.invalid','commit','-qm','Isolated test fixture']]:
            subprocess.run(['git']+command,cwd=dest,env=env,check=True)
    return dest
def execute(tag,name,jobs=None,origin_tag=None):
    origin=destination(origin_tag or tag,'build')
    tasks=LANES[name] if jobs is None else jobs
    dest=initialize(tag,name,origin)
    bad=[]
    trace=[]
    for item in tasks:
        print(dest.name,item,'begin',flush=True)
        start=time.monotonic()
        if item in COMMANDS or item in ('approval-early','approval-wait'):
            if item.startswith('approval-'):
                probe=R3/'approval-states.cjs'
                shutil.copyfile(probe,dest/'approval-states.cjs')
                if digest(dest/'approval-states.cjs')!=digest(probe):raise ValueError('approval fixture changed')
                request=['node','approval-states.cjs',item.split('-')[1]]
            else:
                request=['node','scripts/'+COMMANDS[item].split()[0]]+COMMANDS[item].split()[1:]
                if item=='long-all':
                    probe=observer(load(dest/'manifest.json'))
                    shutil.copy2(probe,dest/'capture-model.cjs')
                    (dest/'a02').mkdir(exist_ok=False)
                    shutil.copy2(BASE/'context-review/a02/cases.json',dest/'a02/cases.json')
                    request[1:1]=['--require','./capture-model.cjs']
            env=process_env(dest,name=='gpu' or item in LANES['gpu'],host_paths=item=='graph')
            out=dest/'logs'/(item+'.txt')
            with out.open('xb') as log:
                run=subprocess.run(request,cwd=dest,env=env,stdout=log,stderr=subprocess.STDOUT)
            result={'id':item,'code':run.returncode,'command':' '.join(request),'signal':None,'ms':round((time.monotonic()-start)*1000)}
            if item.startswith('approval-') or item=='long-all':result['probeSha256']=digest(probe)
        else:
            env=process_env(dest,host_paths=True)
            record='job-'+str(len(trace))
            run=subprocess.run(['node','run.cjs',record,item],cwd=dest,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
            result=load(dest/(record+'-run.json'))[0]
            if result['code']==0 and run.returncode!=0:raise ValueError('exit disagreement')
            out=dest/'logs'/(result['id']+'.txt')
        result['rawLogDigest']=digest(out)
        trace.append(result)
        save(dest/'results-index.json',trace)
        if result['code']!=0:bad.append(item)
        print(dest.name,item,result['code'],result['ms'],flush=True)
    if tasks:
        verify_files(dest,load(origin/'manifest.json'))
        save(dest/'checked.json',{'input':digest(origin/'manifest.json'),'trace':digest(dest/'results-index.json'),'jobs':len(tasks),'nonzero':bad})
    return bad
def main():
    import argparse
    ap=argparse.ArgumentParser()
    ap.add_argument('tag')
    ap.add_argument('lanes',nargs='+',choices=sorted(LANES))
    ap.add_argument('--workers',type=int,default=4)
    ap.add_argument('--origin')
    ap.add_argument('--only',nargs='+')
    args=ap.parse_args()
    if 'build' in args.lanes or len(set(args.lanes))!=len(args.lanes) or args.only and len(args.lanes)!=1:raise ValueError('Use a new lane per job')
    errors={}
    with futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        queue={pool.submit(execute,args.tag,lane,args.only,args.origin):lane for lane in args.lanes}
        for future in futures.as_completed(queue):
            name=queue[future]
            try:
                bad=future.result()
                if bad:errors[name]=bad
            except Exception as ex:errors[name]=str(ex)
            print('finished',name,errors.get(name,'OK'),flush=True)
    if errors:print(json.dumps(errors,ensure_ascii=False));sys.exit(1)
if __name__=='__main__':main()

"""Construct an isolated candidate for an explicit per-function input boundary."""
from pathlib import Path
import sys,os,subprocess,hashlib,json,difflib
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
from matrix import destination, digest, load, checked, R3, REPO, process_env
from collect import group,require,json_bytes

def write(path, data):
    with path.open('xb') as handle:handle.write(data)

def prepare(tag,origin='r403'):
    source=destination(origin,'build')
    before=load(source/'manifest.json')
    base=destination(tag,'build')
    require(not base.exists(),'pre-existing experiment')
    subprocess.run([sys.executable,'-B','-S','-X','utf8',str(R3/'isolate.py'),'prepare',str(base)],cwd=REPO,check=True)
    initial=load(base/'inputs.json')
    require(initial['files']==before['files'] and initial['support']==before['support'] and not initial['outputs'],'base changes')
    write(base/'pristine.json',(base/'inputs.json').read_bytes())
    changes=[]
    def modify(filename,substitutions):
        old=(base/filename).read_bytes()
        normalized=old.decode('utf8').replace('\r\n','\n')
        updated=normalized
        for old_text,new_text in substitutions:
            require(updated.count(old_text)==1, 'text must be present once: '+old_text[:70])
            updated=updated.replace(old_text,new_text)
        if b'\r\n' in old:updated=updated.replace('\n','\r\n')
        (base/filename).write_bytes(updated.encode('utf8'))
        changes.extend(difflib.unified_diff(old.decode('utf8').splitlines(True),updated.splitlines(True),'a/'+filename,'b/'+filename))
        initial['files'][filename]=digest(base/filename)
    modify('src/main/agent/code-edit-review.ts',[
      ("uniqueLine?: boolean }","uniqueLine?: boolean; parametersOnly?: boolean }"),
      ("    const file = JSON.stringify(step.path)","""    const file = JSON.stringify(step.path)
    // Keep the prompt independent of all source text, even on a correction.
    const local = step.singleReturn && step.uniqueLine && step.parametersOnly"""),
      ("      : step.singleReturn && step.uniqueLine","""      : local
      ? 'Edit one return line in ' + file + '. Only implement the step described by THIS function. ' +
        'Use only its own parameters as inputs. For a pipeline, consume the previous result as given. ' +
        'Do not repeat earlier steps or use variables from other files. Preserve the original indentation and line ending. Then read back.'
      : step.singleReturn && step.uniqueLine"""),
      ("new_str: { type: 'string', ...line, description: step.uniqueLine","""new_str: { type: 'string', ...line, description: local
            ? '保留缩进的完整新行。只用当前函数签名里的输入。分步处理时，上一步的结果已作为值传入，直接用它完成这一步。'
            : step.uniqueLine""")
    ])
    modify('src/main/native-tool-runtime.ts',[
      ("      uniqueLine: this.returnAnchor?.path === path","      parametersOnly: this.parametersOnly,\n      uniqueLine: this.returnAnchor?.path === path")
    ])
    write(HERE/(tag+'.patch'),''.join(changes).encode('utf8'))
    initial['inputGroupDigest']=group(initial['files'])
    (base/'inputs.json').write_bytes(json_bytes(initial))
    return base

def run(tag):
    out=HERE/tag
    out.mkdir()
    base=prepare(tag)
    env=process_env(base,host_paths=True)
    tests=['code-edit-review','return-expression-review','return-parameter-review']
    for name in tests:
        args=['node','--import','tsx','scripts/'+name+'-required.cjs',str(out/(name+'.json'))]
        with (out/(name+'.txt')).open('xb') as log:
            subprocess.run(args,cwd=base,env=env,stdout=log,stderr=subprocess.STDOUT,check=True)
    print('verified runtime',tag,flush=True)
    subprocess.run(['node','run.cjs','stage','npm:build','npm:typecheck'],cwd=base,check=True,env=env)
    subprocess.run([sys.executable,'-B','-S','-X','utf8',str(R3/'isolate.py'),'manifest',str(base)],cwd=base,check=True)
    current=load(base/'manifest.json')
    old=load(base/'pristine.json')
    files={k:v for k,v in current['files'].items() if old['files'].get(k)!=v}
    require(len(files)==2 and old['files'].keys()==current['files'].keys(),'only change prompt formatting')
    write(out/'provenance.json',json_bytes(dict(base=old['inputGroupDigest'],source=current['inputGroupDigest'],
        compiled=current['outputGroupDigest'],files=files,patch=digest(HERE/(tag+'.patch')),runs=load(base/'stage-run.json'))))
    print('ready',tag)

if __name__=='__main__':run(checked(sys.argv[1]))

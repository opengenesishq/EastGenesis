"""Evaluate overlapping worker startup with the existing wait in a separate, synthetic fixture.
No production file or original test is altered. Only the new temporary checkout contains the proposal.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from difflib import unified_diff
import json
from pathlib import Path
import subprocess

from audit import ensure
from frozen import HERE,digest,load,verify,process_env
from matrix import checked,destination,initialize,save

REL='src/main/ipc/desktop-assist-handlers.ts'
SUITE='scripts/desktop-takeover-required.cjs'


def proposal(text):
    a=text.index('      if (delay) {',text.index('async function initialChromePreview'))
    b=text.index('      if (attempt === 2) {',a)
    c=text.index('      try {\n        const view = await picker.bridge.observe',b)
    guard=text[a:b]
    swap=text[b:c]
    ensure('await pause(delay' in guard and 'new WindowsAssistBridge()' in swap,'Unexpected source')
    swap=swap.replace('        // Two document-less reads on the same selected Chrome window. Rebind\n'
                      '        // UIA once without listing windows again or carrying any control map.\n'
                      '        // No other result can enter this path, including a changed document.',
                      '        // After two empty documents, start only the replacement UIA process\n'
                      '        // during the existing wait. Read after the delay and fresh checks.\n'
                      '        check(true)')
    return text[:a]+swap+guard+text[c:]


def run(tag,label):
    origin=destination(tag,'build')
    meta=load(origin/'manifest.json')
    verify(origin,meta)
    out=HERE/tag/label
    out.mkdir()
    work=initialize(checked(tag+'-'+label),'desktop',origin)
    verify(work,meta)
    ensure(not (work/REL).samefile(origin/REL),'Source is linked')
    text=(work/REL).read_text('utf-8')
    change=proposal(text)
    patch=out/'proposal.patch'
    patch.write_text(''.join(unified_diff(text.splitlines(True),change.splitlines(True),'a/'+REL,'b/'+REL)),
                     encoding='utf-8',newline='\n')
    source=(work/SUITE).read_text('utf-8')
    source=source[:source.index('async function initialPreviews()')]
    ext=source.replace('this.worker=++fixture.workers','this.worker=++fixture.workers;fixture.workerStarted=performance.now()')
    env=process_env(work)
    timing=work/'scripts'/'observe-prewarm.cjs'
    guard=work/'scripts'/'guard-prewarm.cjs'
    timing.write_text(ext+(HERE/'warmup-timings.cjs.txt').read_text('utf-8'),encoding='utf-8')
    guard.write_text(source+(HERE/'df401a'/'guard-extra-source.txt').read_text('utf-8'),encoding='utf-8')
    def execute(name,file,*params):
        result=subprocess.run(['node',str(file),*params],cwd=work,env=env,capture_output=True)
        (out/(name+'.json')).write_bytes(result.stdout)
        if result.stderr:(out/(name+'.log')).write_bytes(result.stderr)
        return result.returncode
    original=execute('original',timing,'original')
    for params in [['--check'],[]]:
        subprocess.run(['git','-c','core.autocrlf=false','apply',*params,str(patch)],cwd=work,env=env,check=True)
    ensure((work/REL).read_text('utf-8')==change and digest(work/SUITE)==meta['files'][SUITE],'Wrong change')
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks=[pool.submit(execute,*args) for args in [('experiment',timing,'experiment'),
               ('stock',work/SUITE),('additional',guard)]]
        rc=[original]+[t.result() for t in tasks]
    reports={key:load(out/(key+'.json')) for key in ['original','experiment','stock','additional']}
    for key,data in reports.items():
        print(key,data['passed'],data['total'],data.get('timings'),[item for item in data['rows'] if not item['passed']],flush=True)
    ensure(not any(rc) and all(v['passed']==v['total']==len(v['rows']) for v in reports.values()),'Failed tests')
    ensure([data['total'] for data in reports.values()]==[12,12,52,5],'Wrong inventory')
    ensure(digest(work/SUITE)==meta['files'][SUITE] and digest(origin/REL)==meta['files'][REL],'Source changed')
    with (out/'typecheck.log').open('xb') as stream:
        subprocess.run(['node','node_modules/typescript/bin/tsc','-p','tsconfig.node.json','--noEmit'],
                       cwd=work,env=env,stdout=stream,stderr=subprocess.STDOUT,check=True)
    verify(origin,meta)
    save(out/'proof.json',dict(status='passed',scope='diagnostic only, synthetic timing, no real window',
                origin=digest(origin/'manifest.json'),source=meta['files'][REL],experiment=digest(work/REL),patch=digest(patch),
                stock=digest(work/SUITE),tool=digest(Path(__file__)),fixture=digest(timing),guard=digest(guard),
                reports={key:digest(out/(key+'.json')) for key in reports},typecheck='tsc --noEmit',unchanged=True))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('label')
    args=parser.parse_args()
    run(checked(args.tag),checked(args.label))

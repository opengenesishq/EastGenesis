"""Time only the first selection against the app's own UIA workers.
The instrumented fixture cannot replace a regular cold run, even if it succeeds.
"""
from datetime import datetime, timezone
import argparse
import json
from pathlib import Path
import subprocess

from audit import ensure
from frozen import HERE, verify, load, save, digest, process_env
from matrix import checked, destination


def create(out):
    owner=HERE/'exercise-owner.cjs'
    script=HERE/'exercise-live.cjs'
    observer=HERE/'trace-preview.cjs'
    body=script.read_text('utf-8')
    patched=out/'observe-owner.cjs'
    patched.write_text("'use strict'\n;(()=>{\n"+observer.read_text('utf-8')+"\n})();\n"+owner.read_text('utf-8'),encoding='utf-8')
    def replace(old,new):
        nonlocal body
        ensure(body.count(old)==1,'Cannot instrument fixture '+old)
        body=body.replace(old,new)
    replace("path.join(__dirname,'exercise-owner.cjs')","path.join(__dirname,'observe-owner.cjs')")
    replace("path.join(__dirname,'上手','双开关练习.html')",json.dumps(str(HERE/'上手'/'双开关练习.html')))
    replace("if(withFocus)env.EG_DRILL_BUILD=root","if(withFocus)env.EG_DRILL_BUILD=root\n    env.EG_EXERCISE_PID=String(chrome.process().pid)")
    replace("r.stage='read-'+turn","r.stage='read-'+turn\n        const started=performance.now()")
    replace("r.selections.push({turn,attempt:n,ok})", """const ms=Math.round(performance.now()-started)
        const after=await page.evaluate(()=>{
          const warning=document.querySelector('.da-footer-status[role=alert]')?.textContent||''
          const categories=[
            ['browser-pending','浏览器尚未'],['unsupported','不支持安全'],['cancelled','已停止'],
            ['target','目标窗口已切换'],['changed','内容已变化'],['unavailable','暂时无法读取'],
            ['no-list','不在当前列表'],['busy','正在处理'],['no-auth','授权'],['sensitive','敏感'],
            ['no-control','控件'],['new-read','重新选择'],['permission','许可']
          ]
          return {focus:document.hasFocus(),hidden:document.hidden,
            code:!warning?'':categories.find(pair=>warning.includes(pair[1]))?.[0]||'other'}
        })
        r.selections.push({turn,attempt:n,ok,ms,after})
        return""")
    replace("const first=await begin(1)","const first=await begin(1);r.stage='diagnosis-only';return")
    runner=out/'diagnose-preview.cjs'
    runner.write_text(body,encoding='utf-8')
    return {p.name:digest(p) for p in (owner,script,observer,patched,runner)}


def run(tag,label,prepare=False):
    out=HERE/tag/label
    out.mkdir()
    fingerprints=create(out)
    for file in ('diagnose-preview.cjs','observe-owner.cjs'):
        subprocess.run(['node','--check',str(out/file)],check=True)
    if prepare:return
    front=destination(tag,'desktop')
    candidate=load(HERE/tag/'candidate.json')
    meta=load(front/'manifest.json')
    ensure(digest(front/'manifest.json')==candidate['manifest'],'Wrong build')
    verify(front,meta)
    proof=dict(status='started',scope='diagnostic-only',candidate=candidate,
               started=datetime.now(timezone.utc).isoformat(),originalCold=digest(HERE/tag/'cold-review.json'),
               files=fingerprints)
    save(out/'proof.json',proof)
    with (out/'run.log').open('xb') as log:
        command=['node',str(out/'diagnose-preview.cjs'),str(out),'browser','focused']
        work=subprocess.run(command,cwd=front,env=process_env(front),creationflags=subprocess.CREATE_NO_WINDOW,
                            stdout=log,stderr=subprocess.STDOUT)
    verify(front,meta)
    ensure(work.returncode==0,'Diagnostic process failed')
    raw=load(out/'result.json')
    native=load(out/'native-phases.json')
    ensure(raw['stage']=='passed' and raw['exits']==[0] and raw['requests']==0 and raw['ownerFocused']==1
           and len(raw['selections'])==1 and not native['issues'],'Unsafe or incomplete')
    calls=[item for worker in native['workers'] for item in worker['calls']]
    ensure(len(calls) in (2,3,4) and calls[0]['op']=='list' and calls[0]['outcome']=='ok' and all(
           item['op']=='observe' and item['owned'] and item['sameTarget'] and item.get('outcome')
           for item in calls[1:]),'Unexpected preview or re-selection')
    ensure(all(item['outcome']=='browser-pending' for item in calls[1:-1]),'Unexpected retry')
    selected=raw['selections'][0]
    ensure(selected['ok']==(not selected['after']['code']),'Unexpected terminal')
    proof.update(status='diagnosed',unchanged=True,exit=work.returncode,finished=datetime.now(timezone.utc).isoformat(),
                 result=digest(out/'result.json'),native=digest(out/'native-phases.json'),selection=selected,
                 calls=[{'operation':r['op'],'result':r['outcome'],'ms':r.get('firstByteMs',r.get('abortedAfter'))}
                        for r in calls])
    save(out/'proof.json',proof)
    print(label,selected,proof['calls'])


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('tag')
    p.add_argument('label')
    p.add_argument('--prepare',action='store_true')
    args=p.parse_args()
    run(checked(args.tag),checked(args.label),args.prepare)

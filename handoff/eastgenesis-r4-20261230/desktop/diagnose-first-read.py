"""Diagnose an owned Chrome fixture. Never accept this instrumented run as a cold-start pass."""
import argparse
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from frozen import digest, verify, load, save, process_env, HERE

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('clone',type=Path)
parser.add_argument('out',type=Path)
parser.add_argument('--first-only',action='store_true',help='Do not insert a page read before selection, finish after the first native read')
args=parser.parse_args()
clone=args.clone.resolve(strict=True)
manifest=load(clone/'manifest.json')
verify(clone,manifest)
out=args.out.resolve()
out.mkdir()
runner=out/'diagnose-owned.cjs'
base=HERE/'exercise-live.cjs'
script=base.read_text('utf-8')
key="r.stage='read-'+turn"
row="r.selections.push({turn,attempt:n,ok})"
assert script.count(key)==script.count(row)==1
new=script.replace(key,key+"""
        const started=performance.now()
        const before=FIRST_ONLY?null:await page.evaluate(()=>({focus:document.hasFocus(),hidden:document.hidden,pending:!!document.querySelector('.da-footer-status[role=alert]')}))""").replace(row,"""
        const ms=Math.round(performance.now()-started)
        const after=await page.evaluate(()=>{
          const warning=document.querySelector('.da-footer-status[role=alert]')?.textContent||''
          const states=[
            ['browser-pending','浏览器尚未'],['unsupported','不支持安全'],['cancelled','已停止'],
            ['target','目标窗口已切换'],['changed','内容已变化'],['unavailable','暂时无法读取'],
            ['no-list','不在当前列表'],['busy','正在处理'],['no-auth','授权'],['sensitive','敏感'],
            ['no-control','控件'],['new-read','重新选择'],['permission','许可']
          ]
          return {focus:document.hasFocus(),hidden:document.hidden,
            code:!warning?'':states.find(pair=>warning.includes(pair[1]))?.[0]||'other'}
        })
        r.selections.push({turn,attempt:n,ok,ms,before,after})
        fs.writeFileSync(path.join(directory,'selections.json'),JSON.stringify(r.selections,null,2))
        if(FIRST_ONLY)return
""").replace('__dirname',json.dumps(str(HERE)))
new=new.replace('FIRST_ONLY',json.dumps(args.first_only))
if args.first_only:
    needle='const first=await begin(1)'
    assert new.count(needle)==1
    new=new.replace(needle,needle+";r.stage='diagnosis-only';return")
runner.write_text(new,'utf-8')
record={'purpose':'diagnostics only','status':'running','started':datetime.now(timezone.utc).isoformat(),
        'manifest':digest(clone/'manifest.json'),'cloneSource':manifest['inputGroupDigest'],'compiled':manifest['outputGroupDigest'],
        'original':digest(base),'instrumented':digest(runner),'owner':digest(HERE/'exercise-owner.cjs')}
save(out/'proof.json',record)
with (out/'run.log').open('xb') as log:
    result=subprocess.run(['node',str(runner),str(out),'browser','focused'],cwd=clone,env=process_env(clone),
                          stdout=log,stderr=subprocess.STDOUT,creationflags=subprocess.CREATE_NO_WINDOW)
verify(clone,manifest)
record.update(status='diagnosed' if result.returncode==0 else 'failed',exitCode=result.returncode,
              finished=datetime.now(timezone.utc).isoformat(),selections=load(out/'selections.json'))
save(out/'proof.json',record)
print(json.dumps(record['selections'],ensure_ascii=False))
raise SystemExit(result.returncode)

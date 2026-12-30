"""Preserve R403's original core timeout and its same-build isolated Goal rerun."""
from audit import HERE, m, one, require_text, validate_cases

source=m.destination('r403','build')
manifest=m.load(source/'manifest.json')
digest=m.digest(source/'manifest.json')
assert digest=='d527432623cf9256c04fa61ca100dbc7ffb95fc5017f0888ecd3607532bfcc59'
assert all(job['code']==0 for job in m.load(source/'stage-run.json'))
m.verify_files(source,manifest)
receipts={}
def verify(tag,group,timeout=False):
    d=m.destination(tag,group)
    assert m.digest(d/'manifest.json')==digest and m.load(d/'inputs.json')==manifest
    m.verify_files(d,manifest)
    jobs=m.load(d/'results-index.json')
    check=m.load(d/'checked.json')
    assert check['input']==digest and check['trace']==m.digest(d/'results-index.json') and check['jobs']==len(jobs)
    assert check['nonzero']==(['npm:test:agent-core:required'] if timeout else [])
    logs={}
    for job in jobs:
        p=d/'logs'/(job['id']+'.txt')
        assert m.digest(p)==job['rawLogDigest']
        logs[job['id']]=p.read_text('utf8')
        if timeout:
            assert len(jobs)==1 and job['code'] is None and job['signal']=='SIGTERM' and job['ms']==1100019
            require_text(logs[job['id']],'ETIMEDOUT','goal-continuation-required: 30/30','PASS composer-attachments 20 checks')
        else:
            assert job['code']==0
    receipts[d.name]={'indexSha256':check['trace'],'jobs':jobs}
    return d,logs

verify('r403','core',True)
rerun,tests=verify('gpc403','core')
assert len(tests)==3
require_text(tests['npm_test_goal-contract_required'],'10/10 checks passed across 3 Electron launches')
require_text(tests['npm_test_goal-intake_required'],'Project goal preparation: 15/15','Project goal start: 11/11 passed')
require_text(tests['npm_test_goal-continuation_required'],'goal-continuation-required: 30/30',
    'PASS replacement goal, fresh acceptance','PASS stale plans and both stale entity revisions refused',
    'PASS portable revised-goal receipt','PASS clear retires queued inputs','PASS generic dispatch gate refuses retired requests',
    'unknown dispatch keeps the reserved turn','approval waits in the original task','concurrent reservations, repeated confirmation')
for report,n,status in [
    (one(rerun,'test-results/goal-contract/*/report.json'),10,'pass'),
    (rerun/'test-results/goal-intake/latest.json',16,'passed')]:
    data=m.load(report)
    assert data['status']==status and len(data['checks'])==n and all(c['status']==status for c in data['checks'])
g,goal=verify('r403','goal')
require_text(goal['npm_test_goal-execution_required'],'{"passed":2,"total":2}','{"passed":8,"total":8}')
require_text(goal['npm_test_goal-completion_required'],'{"passed":2,"total":2}')
require_text(goal['tsx_goal-objective-boundary-required'],'goal-objective-boundary-required: 6/6')
require_text(goal['npm_test_monthly-usage_required'],'Monthly request accounting 14/14 passed, 0 network calls','Local receipt review 22/22 passed')
_,cont=verify('r403','continuity')
require_text(cont['npm_test_agent-continuity_required'],'PASS goal-billing-deadline 19','Billing reconciliation 43/43 passed, 0 external transports',
    'year boundary: one Goal holds summary, media and sibling requests across a restart','PASS T-1 allows, T and T+1 block')
_,full=verify('r403','full')
require_text(full['npm_test'],'Goal requirements: explicit extraction','long objectives passed. No Provider calls.')
records={k:validate_cases(g,k) for k in ('execution','limits','completion')}
counts={k:sum(c[k] for group in records.values() for c in group['cases']) for k in ('requests','automatic','cleanExits','unknownCount')}
assert counts==dict(requests=12,automatic=9,cleanExits=24,unknownCount=1)
out=HERE/'r403'
m.save(out/'targeted.json',dict(origin='r403',manifestSha256=digest,scope='GOAL-02 isolated rerun only',
    initialCore='timeout',targetedCoreCommandsPassed=3,realBilling=False,humanAcceptance=False,
    matrix=receipts,counts=counts,**records))
(out/'targeted.md').write_text("""# R403　目标专项单独复跑

原始 core 在第 1,100,019 毫秒超时，进程收到 SIGTERM，未取得正常退出码。最后输出涉及桌面对话操作。保留本次超时原判，以下三个命令只复验目标部分。

在同一构建的独立副本运行目标契约、目标接入、持续推进，三个命令退出码均为零。核对了契约 10 项、接入 16 项、修订 5 项、持续推进 30 项。另核对同版 goal、continuity、full 的目标相关证据。执行 2/2、限额 8/8、完成 2/2，共 24 次正常退出。12 次模拟请求中 9 次为自动请求，1 笔用量缺失，重启仍待核对。

所有副本匹配同一清单。详见[原始超时、各命令摘要和逐场核对](targeted.json)。全组结果另计，不能将本次复跑与同一批场景重复相加。没有核对真实账单或真人试用。

在保留原临时副本时，可从仓库根目录执行以下命令重验。

```powershell
python -B -S -X utf8 test-results/eastgenesis-r4-20261230/goal-audit/targeted.py
```
""",'utf8')
print('R403 original core timeout retained. Three isolated commands passed.',counts)

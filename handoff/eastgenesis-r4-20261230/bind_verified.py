"""Bind the 43 board rows to one authenticated local build. No live providers.
An archived earlier build may be validated in memory, never promoted by this tool.
"""
import argparse, json, re
from pathlib import Path
from collections import Counter
from board_data import HERE, HISTORY, rows, digest, data, reference, require, check_frozen
from privacy_audit import audit

MAP = HERE / 'board-map.csv'
PIN = '5ba51f56f0bfa62e54065dc745d0a47b62a2dee7900858c65f66fd32350a2d8e'
UI = {'qa01': {'MODE-01','UI-01','UI-02','UI-03','QA-01'},
      'controls':{'DS-01','DS-02','DS-03','DS-04','DS-05','E2E-01'},
      'knowledge':{'IDEA-02'}}


def load(name):
    return data(HERE / reference(name))


def as_json(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + '\n'


def store(name, obj):
    f = HERE / name
    text = as_json(obj)
    if f.exists():
        require(f.read_text('utf8') == text, '已有不同结果，保留原件 ' + name)
    else:
        f.parent.mkdir(exist_ok=True,parents=True)
        with f.open('x',encoding='utf-8',newline='\n') as stream:
            stream.write(text)


def build(tag, history=False):
    require(re.fullmatch('r4[0-9]{2,}',tag),'候选名称格式错误')
    prefix = f'history/{tag}/' if history else ''
    path = lambda name: prefix + name
    get = lambda name: load(path(name))
    evidence = lambda name: get('evidence/'+name+'.json')
    manifest = path('verified/manifest.json')
    identity = digest(HERE / manifest)
    m = load(manifest)
    run = get('verified/run.json')
    require(run['manifestSha256']==identity and run['candidate']==tag and not run['preview'] and
            run['source']==m['inputGroupDigest'] and run['output']==m['outputGroupDigest'] and
            not run['pending'] and (history or not run['unexpected']), '校验记录未通过')
    index = get('verified/index.json')
    for name,sha in index.items():
        require(digest(HERE/reference(path(name)))==sha,'已归档的证据变化 '+name)
    require('verified/manifest.json' in index and 'verified/run.json' in index, '缺少清单或复验记录')
    require(digest(MAP)==PIN,'条目映射变化')
    base = rows(HISTORY / 'current.csv')
    mapping = rows(MAP)
    ids = [r['编号'] for r in base]
    require([x['编号'] for x in mapping]==ids and len(set(ids))==43,'条目与历史不符')
    def resolve(name):
        name=name.format(tag=tag)
        if name in index:
            return reference(path(name))
        require(tag in name.split('/') or (tag+'-') in name,'候选记录没有独立来源 '+name)
        return reference(name)
    refs = {r['编号']: [resolve(p) for p in r['候选证据相对路径模板'].split('|') if p] for r in mapping}
    named = {}
    def add(key, state, text, extra=()):
        require(key not in named and key in refs,'重复条目 '+key)
        paths = list(dict.fromkeys([resolve(x) for x in extra]+refs[key]))
        require(paths,'缺少证明 '+key)
        named[key] = {'id':key,'status':state,'summary':text,'evidence':paths}
    for sub, members in UI.items():
        route = f'ui-probes/{sub}/{tag}/board.json'
        if history and sub=='knowledge' and not (HERE/route).exists():
            add('IDEA-02','blocked','此历史版本没有单列知识库引用核验。',['verified/run.json'])
            continue
        report=load(route)
        require(report['manifestSha256']==identity and not report.get('preview') and
                {r['id'] for r in report['checks']}==members,'界面专项的清单或条目不匹配 '+sub)
        for r in report['checks']:
            add(r['id'], r['status'], r['summary'], [*r['evidence'],route])
    t=run['tallies']
    n=t['context']
    p=t['planInputs']
    v=t['protocols']
    g=t['model']
    derived=g['long']
    require(t['series']['groups']=={'core':21,'full':67} and t['required']==16 and
            len(rows(HERE/path('required.csv')))==16,'原入口执行不全')
    require(n['receipts']==30 and n['literalChecks']==182 and n['restoredQueries']==6 and
            n['staleRejections']==9 and evidence('context/comparison')['manifest']==identity,'上下文回执')
    require(t['singleEffects']==28 and t['approvalModes']==13 and
            t['providerRechecks']==25 and t['graph']==118 and t['parallel']>=21,'多窗口或并行专项')
    require(p['heldEnter']==[['approve',1]] and p['presses']==31 and p['keyboard']==14 and
            p['overflow']==130 and v['faults']==12 and v['decisions']==42,'操作核对')
    groups=evidence('series/core/release-gates')['groups']
    require(all(groups[k]=={'passed':a,'total':a} for k,a in [('replay',24),('REL-01',17),('REL-02',8)]),'发行契约')
    release=len(evidence('series/full/release-workflow-contract')['checks'])
    require(release>=265,'缺少发布检查')
    workflow=evidence('series/original-gates/context-pack-electron-runtime')['requestOutput']
    require(len(workflow['checks'])>=31 and all(s['total']<=int(k) for k,s in workflow['sizes'].items()),'窗口上限')
    require(evidence('series/resources/provider-restart-recheck')['pass']==10,'重启路由')
    require(len(evidence('series/core/native-tool-audit')['checks'])==50,'工具审计')
    budget=load(f'goal-audit/{tag}/summary.json')
    require(budget['manifestSha256']==identity and budget['frozenStatus']=='passed' and
            [budget[k]['passed'] for k in ('execution','limits','completion')]==[2,8,2] and
            not budget['realProviderBillingVerified'],'预算生命周期')
    pack=load(f'packaging/{tag}-combined.json')
    independent=load(f'packaging/{tag}-cross-check.json')
    require(pack['manifestSHA256']==identity and pack['status']==independent['status']=='passed' and
            independent['installer']==pack['installer'] and independent['passedByKind']==
            {'ui-click':1,'task-loopback':12,'failover-loopback':12} and pack['passed']==25 and
            pack['source']==run['source'] and pack['output']==run['output'] and
            'unsigned' in pack['mode'] and not pack['sensitiveMatches'],'打包内容或启动证据不一致')
    desk=load(f'desktop/{tag}/core-crosscheck.json')
    detail=load(f'desktop/{tag}/scenario-review.json')
    require(desk['candidate']['source']==run['source'] and desk['candidate']['build']==run['output'] and
            desk['status']=='passed' and not desk['unexpectedRequests'] and not desk['postsWithPrivateDataOrAuth'],'桌面来源')
    c=detail['counts']
    total=sum(c[k]['total'] for k in ('desktop','step','lesson'))
    passed=sum(c[k]['passed'] for k in ('desktop','step','lesson'))
    require(total==87 and (detail['status']=='passed')==(passed==total),'桌面首轮')
    require(evidence('gpu/audit-gpu')['input']==run['source'] and g['total']==41 and
            evidence('gpu/audit-candidate')['output']==run['output'] and
            g['suites']['long-all']==[derived['passed'],4],'本地推理')
    audit=evidence('gpu/project-local/results')[0]
    require([audit['tests'][x]['status'] for x in ['before','after','partial']]==
            ['failed','passed','failed'] and audit['undo']['ok'],'局部撤销')
    concurrency=[]
    budget_note=''
    if not history:
        a=f'parallel-budget/{tag}.json'
        b=load(a)
        require(b.get('manifestSha256')==identity,'并行计量版本')
        concurrency=[a]
        budget_note='另验并发预留、回执迟到及记账故障。'
    add('PLAN-01','passed','计划与额度面板实测 31 组，含键盘 14 组。长按回车只批准一次，旧计划与双窗竞争均有结算记录。')
    add('PACK-01','passed','三种目标变体共 30 份接收记录，6 次重启追问、182 次逐字核对。工具交接与无效压缩包回退通过。')
    add('CTX-01','passed',f"本机进程完成 {len(workflow['checks'])} 项请求检查，含窗口覆盖、两处压力边界、中文、输出预留和工具。三档窗口均未超限。")
    add('GOAL-01','passed','目标入口 16 项、计划界面 14 项通过。改版后旧批准失效，重开仍指向修订目标，待批时不派发。')
    add('GOAL-02','passed','执行 2/2、上限 8/8、完成 2/2，覆盖等待、核销与重启。'+budget_note+'金额均为本机模拟，未比对厂商账单。',concurrency)
    meaning=(f"四组长对话严格通过 {derived['passed']}/4。原始模型 {derived['modelFields']}/28 字段准确，应用最终 {derived['applicationFields']}/28，收悉 {derived['exactAcks']}/12。"
             '生成摘要的自由叙述及跨语言泛化仍需新材料检验。')
    add('PACK-02','partial' if derived['passed']==4 else 'failed',meaning)
    add('PACK-03','passed','草稿和超限恢复 130 项、摘要异常 12 组通过。核对正文、附件、重试与不自动发送。')
    add('CTX-02','passed',f"发送前预览 {t['forms']['preview']} 项，9 次过期请求均被拒绝。覆盖乱序、主进程重核及三种协议。")
    add('CTX-03','partial',f"三种协议传输 {v['transport']} 例、文件与工具范围 {v['scope']} 例。回执、请求摘要与接收方可追溯。多媒体、排队与切换账号的组合待补。")
    add('CTX-04','passed','压缩包写入、重启读取和篡改拒绝通过，复验归档、独立清理、损坏条目、跨会话保护和失败重试。')
    add('CORE-QA','passed','原 16 条入口全部通过。默认 67 组、核心 21 组完成，按入口计数，存在复用。'+f"另存 {t['series']['reports']} 份结构化记录。")
    add('SES-01','passed','原会话点击、回车与关闭窗口后重开均通过。双窗读取一致，追问只发一次，历史恢复竞态另有独立测试。')
    add('APR-01','passed','13 种审批场景通过，28 次单次尝试与单次效果检查。两组状态故障注入均阻止未确认写入。')
    add('ROUTE-01','passed','服务配置回环 25 组，重启复查 10 组通过。冷却期间走合格备用，固定、同厂商限制与不可用时保留草稿。')
    add('REL-01','passed','发布校验规则重放 24/24，身份与并发登记 17/17。重复、冲突、写入失败及扩展规则独立核对。')
    add('REL-02','blocked','目标选择 8/8。安装器和解包程序为未签名本机候选，缺少装后实物、发布者、证书链与可信时间戳。',['evidence/series/core/release-gates.json'])
    add('KEY-01','partial','本地凭据身份轮换 8 项和配置重启回环已核。真实服务轮换、系统保管库故障与撤权尚未联验。')
    add('AUD-01','passed','两种引擎与两种存储的工具审计 50 项、选择与审批回环 42 项通过，覆盖效果来源缺失、迟到、撤权与中断。')
    add('QA-02','blocked',f'发布契约 {release} 项，本机解包启动 25 次。安装、升级中断恢复、卸载和数据核对待授权环境。')
    add('UI-04','partial','任务图 118 项覆盖中英文和多种宽度。平台键名、所有权限说明、读屏文案仍需逐页实测。')
    note=f"首轮桌面 {passed}/{total}，含协作 {c['desktop']['passed']}/29、单步 {c['step']['passed']}/30、教学 {c['lesson']['passed']}/28。"
    add('E2E-02','partial' if passed==total else 'failed',note+'自动操作和合成语音不计为真人。实体键鼠、触摸、麦克风、读屏与跨平台缩放待验。',[f'desktop/{tag}/scenario-review.json'])
    add('E2E-03','partial',f"本机模型严格通过 {g['passed']}/{g['total']}，共 {g['requests']} 次请求。回环覆盖首问、切换、中断与恢复。实际外部厂商尚未验收。",
        ['evidence/gpu/audit-gpu.json','evidence/gpu/audit-candidate.json'])
    add('E2E-04','partial',f"Office 在独立临时 Git 项目通过 {t['officeFixture']['checks']} 项，原目录缺少 Git 历史。团队并发 {t['parallel']} 项，成功、失败后重启均无重放。调试、插件及完整工作树仍有缺口。",
        ['evidence/logs/parallel/npm_test_team-capacity_required.txt','evidence/logs/office/npm_test_office-delivery_required.txt'])
    add('E2E-05','blocked',f"打包载荷 {pack['fileCount']} 件，复核 {len(m['outputs'])} 个编译输出。解包程序 1 次点击、12 次首问、12 次主备切换通过。签名、升级和多环境性能未验收。")
    add('NEXT-01','partial','本机双文件实模修复前 4/8、修改后 8/8、仅撤回一处后 6/8。旧通过结果失效，已验重启。跨任务、任意分块接受和新题表现另查。',
        ['evidence/logs/parallel/npm_test_project-revision_required.txt'])
    add('NEXT-02','partial','本机无头评审 40 项通过，覆盖分支与暂存差异、旧证据和测试失败。仍待外部持续集成与人工发布批准。')
    add('NEXT-03','partial','执行入口清单覆盖工具、插件和连接器。跨工作区授权、撤权、缓存与重启的全周期验证待补。')
    add('NEXT-04','partial',meaning+' 图片与视频的多模型完整问答需另验。')
    add('IDEA-01','partial','简化工作区界面 11 项已检查，入口分组、项目资料与旧流程的产品范围尚待确定。')
    add('IDEA-03','partial','已有办公文件和研究报告专项。浏览器原始证据、文档引用与多角色成稿仍需串联。')
    add('IDEA-04','partial',f"本机 {g['model']} 完成 {g['jobs']} 套共 {g['total']} 例，严格通过 {g['passed']} 例。团队并发独立验证，其他本地后端和协作平台待确认。")
    result={'candidate':tag.upper(),'manifest':manifest,'manifestSha256':identity,'checks':[named[key] for key in ids]}
    _,_,grouped=check_frozen(result,set(ids))
    require(len(grouped)==43, '有未关联条目')
    files={name for c in named.values() for name in c['evidence']}
    summary=dict(candidate=tag,manifestSha256=identity,archivedFiles=len(index),
                 sources={f:digest(HERE/f) for f in sorted(files)},
                 inputs={name:digest(HERE/name) for name in ['board-map.csv','bind_verified.py','board_data.py','privacy_audit.py']},
                 rows=len(grouped),observed=Counter(c['status'] for c in named.values()))
    return result,summary,prefix


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('tag')
    parser.add_argument('--history',action='store_true', help='Check a prior build without writing to the current board')
    parser.add_argument('--bind',action='store_true')
    args=parser.parse_args()
    require(not(args.bind and args.history),'禁止将历史记录改作当前候选')
    result,summary,prefix=build(args.tag,args.history)
    print({**summary,'sources':len(summary['sources']),'inputs':len(summary['inputs'])})
    checks={HERE/p for p in summary['sources']}
    checks.update(HERE/prefix/p for p in load(prefix+'verified/index.json'))
    verification=audit(checks)
    print({**verification,'findings':verification['findings'][:8]})
    if args.bind:
        require(verification['passed'],'归档文本需要进一步审查')
        store('verified/board-privacy.json',verification)
        store('verified/board-index.json',summary)
        store('frozen-results.json',result)

if __name__=='__main__':
    main()

"""Read-only tests for the freeze importer. No test record is published or counted."""
from unittest.mock import patch
import sys
sys.dont_write_bytecode = True
import board_data as b

ids = {r['编号'] for r in b.rows(b.HISTORY / 'current.csv')}
assertions = []


def ensure(ok, label):
    if not ok:
        raise RuntimeError(label)
    assertions.append(label)


def reject(call, label):
    try:
        call()
    except (ValueError, KeyError):
        assertions.append(label)
    else:
        raise RuntimeError('Accepted invalid case ' + label)


def validate(document):
    return b.check_frozen(document, ids)


for raw in ['https://example.invalid/fixture', 'C:/redacted/input.csv', '/path/to/fixture.json',
            '..\\..\\..\\outside.csv', '..\\desktop-assist-20261229\\absent-fixture.json',
            'board.html#MODE-01', 'board.html?q=1', 'board.html|current.csv', 'board.js']:
    reject(lambda: b.reference(raw), 'reject malformed or missing source')
for raw in ['=cmd', '+cmd', '@formula', 'C:/redacted/file', 'u@example.invalid',
            'https://example.invalid/', 'one\ntwo', '']:
    reject(lambda: b.safe_text(raw), 'reject private or unsafe summary')

one = dict(id='PACK-02', summary='仅作内存测试', status='passed', evidence=['evidence/probe.json'])
doc = dict(candidate='TEST', manifest='verified/manifest.json', checks=[one])
# Validate the schema and fail-closed priority in memory. Probes and manifest below have no disk representation.
with patch.object(b, 'reference', lambda name:name), patch.object(b, 'data', lambda _: {'passed':True}), \
     patch.object(b, 'digest', lambda _: 'a' * 64):
    ensure(validate(doc)[0] == 'TEST', 'accept valid declaration')
    ensure(validate(dict(doc, manifestSha256='a' * 64))[1] == doc['manifest'], 'accept matching manifest hash')
    reject(lambda: validate(dict(doc, manifestSha256='b' * 64)), 'reject incorrect manifest hash')
    reject(lambda: validate(dict(doc, manifest='../eastgenesis-goal-20261229/verified/manifest.json')), 'reject older manifest')
    reject(lambda: validate(dict(doc, manifest='board-sources.json')), 'reject generated file as manifest')
    reject(lambda: validate(dict(doc, preview=True)), 'reject provisional document')
    reject(lambda: validate(dict(doc, manifest='ui-probes/a02/manifest.json')), 'reject provisional manifest')
    for field, value in [
        ('id','OTHER'),('status','unknown'),('candidate','OTHER'),('evidence',[]),('evidence','invalid'),
        ('preview',True),('evidence',['ui-probes/a02/summary.json']),('evidence',['ui-probes/graph-dev2/zh-360.png']),
        ('evidence',['verified/manifest.json']),('evidence',['frozen-results.json']),('evidence',['current.csv']),
        ('evidence',['../eastgenesis-goal-20261229/input.json']),('evidence',['../../package.json']),
        ('summary',''),('summary','=formula')
    ]:
        reject(lambda:validate(dict(doc,checks=[dict(one, **{field:value})])), 'reject invalid ' + field)
    for status, expected in b.VERDICTS.items():
        entries = validate(dict(doc, checks=[one,dict(one,status=status)]))[2]['PACK-02']
        ensure(b.verdict(entries) == expected == b.verdict(entries[::-1]), 'conservative aggregation ' + status)
        ensure(entries[0][0] == status, 'first evidence matches conservative status ' + status)
    for payload in [{'passed':False}, {'status':'failed'}, {'complete':False}, {'preview':True}, {'scope':'R3-self-test'}]:
        with patch.object(b, 'data', lambda _: payload):
            reject(lambda: validate(doc), 'reject failed or provisional evidence declared as a pass')
    later = dict(doc,candidate='R402')
    reject(lambda: validate(dict(later,manifest='ui-probes/r401/manifest.json')), 'reject another build as manifest')
    for name in ['ui-probes/r401/summary.json','ui-probes/qa01/r401/comparison.csv',
                 'ui-probes/controls-dev/panelafter/results.json','ui-probes/qa01/repair-control.json',
                 'ui-probes/knowledge/min4/panel/multi.png','ui-probes/knowledge/dev/integration/browser/results.json',
                 'packaging/r401/receipt.png','approval/a04/results.json',
                 '../desktop-assist-20261229/transfer-index4/receipt.json']:
        reject(lambda: validate(dict(later,checks=[dict(one,evidence=[name])])), 'reject stale evidence '+name)
    reject(lambda: validate(dict(later,checks=[dict(one,manifestSha256='b'*64)])), 'reject per-check hash mismatch')
    for payload in [{'manifestSha256':'b'*64}, {'candidate':'r401'},
                    {'candidate':{'inputGroupDigest':'d'*64,'sha256':'b'*64}}]:
        with patch.object(b, 'data', lambda _: payload):
            reject(lambda: validate(later), 'reject stale receipt contents')
    exact = dict(one,evidence=['ui-probes/qa01/r402/comparison.csv','evidence/ui/preview/results.json'])
    ensure(validate(dict(later,checks=[exact]))[0]=='R402','allow matching candidate and product preview test')

passed = [('passed','',[])]
ensure(b.row_state('PLAN-01','专项通过',[]) == '未复验', 'no carry-forward of old passes')
ensure(b.row_state('E2E-02','待实测',[]) == '待实测', 'device checks need a real record')
ensure(b.row_state('PACK-02','部分验证',passed) == '专项通过', 'explicit new pass')
for key in b.RELEASE:
    ensure(b.row_state(key,'发布阻断',passed) == '发布阻断', 'release blocker retained')
for key, state in [('NEXT-01','后续'),('IDEA-03','待定')]:
    ensure(b.row_state(key,state,passed) == state, 'scope stays unchanged')
print(len(assertions))

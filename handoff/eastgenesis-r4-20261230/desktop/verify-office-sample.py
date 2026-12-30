"""Independent read-back of the synthetic Office sample. No Office process or profile needed."""
import argparse
import csv
import hashlib
from io import BytesIO, StringIO
import json
from decimal import Decimal
from pathlib import Path
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED, ZipInfo

from audit import audit, ensure
from frozen import HERE, digest, load
from matrix import checked, destination


def parts(data):
    with ZipFile(BytesIO(data)) as package:
        names = package.namelist()
        ensure(package.testzip() is None and len(names) == len(set(names)), 'Corrupt package')
        documents = {}
        for name in names:
            ensure(not ('..' in Path(name).parts or name.startswith('/') or
                        name.lower().endswith(('.bin', '.exe', '.vba', '.js'))), 'Unexpected entry')
            if name.endswith(('.xml', '.rels')):
                item = ET.fromstring(package.read(name))
                if name.endswith('.rels'):
                    ensure(not any(r.get('TargetMode') == 'External' for r in item), 'External link')
                documents[name] = item
        return documents


def editable(doc, ns):
    return [x.text.strip() for x in doc.iter('{' + ns + '}t') if x.text and x.text.strip()]


def slides(data):
    docs = parts(data)
    names = sorted(n for n in docs if re.fullmatch(r'ppt/slides/slide[0-9]+\.xml', n))
    ensure(names == ['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml'], 'Slides')
    return [editable(docs[n], 'http://schemas.openxmlformats.org/drawingml/2006/main') for n in names]


def verify(data):
    reader = csv.DictReader(StringIO(data['weekly.csv'].decode('utf-8-sig')))
    totals = {}
    accepted = 0
    rows = list(reader)
    for row in rows:
        if row['签收'] != '已签收':
            continue
        area = row['区域']
        totals[area] = totals.get(area, Decimal()) + Decimal(row['到账额（万元）'])
        accepted += 1
    ensure(len(rows) == 4 and accepted == 3 and totals == {'华东': Decimal('14.05'), '华南': Decimal('19.25')}, 'Fixture')
    total = sum(totals.values())
    line = '，'.join('「' + label + '」 ' + str(value.normalize()) for label, value in [*totals.items(), ('合计', total)])
    line += '。数据取自 weekly.csv，按「区域」汇总「签收」为「已签收」的记录的「到账额（万元）」。'
    word = editable(parts(data['weekly.docx'])['word/document.xml'],
                    'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
    original, revision = (slides(data[filename]) for filename in ('review.pptx', 'review-v2.pptx'))
    ensure([word[i] for i in (1,3,5)] == ['进展', '问题', '计划'] and word[2] == line, 'Word sections or totals')
    ensure(original[0].count(line) == 1 and original[1] == revision[1], 'Slide total or unchanged second page')
    ensure(revision[0] == ['本页签收金额待复核。' if x == line else x for x in original[0]], 'Revised page')
    return {'rows':len(rows), 'included':accepted, 'totals':{k: str(v) for k,v in totals.items()},
            'total':str(total), 'wordSections':3, 'slideCounts':[len(original),len(revision)],
            'changed': '修订版第一页将金额替换为待复核，第二页可编辑文字保持不变。'}


def main(tag, target):
    clone = destination(checked(tag + '-bg'), 'desktop')
    folder = HERE / tag / 'offline'
    record = folder / 'raw' / 'office-csv-pair'
    current = audit(clone, [folder], 'offline')
    ensure(current == load(folder / 'share' / 'audit.json'), 'Audit mismatch')
    proof = load(folder / 'proof.json')
    summary = load(record / 'summary.json')
    ensure(summary['scope'] == 'synthetic local engineering check', 'Synthetic input only')
    files = {item['file']: (record / item['file']).read_bytes() for item in summary['files']}
    checks = verify(files)
    first, second, revision = summary['outputs']
    source = 'sha256:' + hashlib.sha256(files['weekly.csv']).hexdigest()
    for row, name in zip((first,second,revision), ('weekly.docx','review.pptx','review-v2.pptx')):
        ensure(row['digest']=='sha256:'+hashlib.sha256(files[name]).hexdigest() and row['effect']=='confirmed', name)
    for item in (first,second):
        evidence = item['csvVerification']
        ensure(item['sourceHash']==source and item['version']==1 and evidence['matched']==checks['included'] and
               evidence['scanned']==checks['rows'] and Decimal(str(evidence['total']))==Decimal(checks['total']) and
               evidence['blockVerified'] is True, 'Source proof')
    ensure(first['csvVerification']['summaryDigest']==second['csvVerification']['summaryDigest'] and
           revision['supersedesId']==second['artifactId'] and revision['version']==2 and
           'csvVerification' not in revision, 'Revision proof')
    inventory = {n: hashlib.sha256(d).hexdigest() for n,d in files.items()}
    metadata = {'scope':'合成样例，脚本指定统计口径和审批，未做真人验收。','source':current['source'],
                'compiled':current['compiled'],'files':inventory,'readback':checks,'decision':summary['humanDecision']}
    files['checks.json'] = (json.dumps(metadata,ensure_ascii=False,indent=2)+'\n').encode('utf-8')
    text = f'''EastGenesis · 周报和两页汇报
{proof["finished"][:10]}  |  候选构建 {current["compiled"][:16]}

本包用于演示同一份合成数据如何生成周报与汇报，再指定位置修订。包内含核对答案，供内部复查。

1. 打开 weekly.csv。四行记录中，三行已签收。华东 14.20 万元扣除 0.15 万元，净额 14.05 万元。华南 19.25 万元。华北 88.70 万元待签收，本期不计入。合计 {checks["total"]} 万元。
2. 打开 weekly.docx 的“进展”和 review.pptx 第一页。两处均应写明区域、到账额、签收条件和来源。显示 33.3 万元与 33.30 万元数值相等。
3. 打开 review-v2.pptx。第一页金额应变成“本页签收金额待复核。”。第二页可编辑文字与原稿相同。初版的金额核验结果没有沿用到修订版。
4. checks.json 记录四个文件的 SHA-256、构建摘要和独立复算结果。

工程脚本指定统计口径和审批，使用合成输入。脚本已从实际 Office 文件读回文字，未由真实模型自主选择口径，也未验证真人审阅或客户环境中的显示效果。
'''
    files['先读我.txt'] = text.replace('\n','\r\n').encode('utf-8-sig')
    path = target or (folder / 'Office-同源交付样例.zip')
    with ZipFile(path, 'x') as archive:
        for name, value in files.items():
            stamp = (*map(int, proof['finished'][:10].split('-')), 0, 0, 0)
            archive.writestr(ZipInfo(name,stamp), value, compress_type=ZIP_DEFLATED)
    with ZipFile(path) as archive:
        ensure(archive.testzip() is None and archive.namelist()==list(files), 'Archive')
        ensure(all(archive.read(n)==v for n,v in files.items()), 'Archive content')
    print(json.dumps({'archive':path.name,'bytes':path.stat().st_size,'sha256':digest(path),
                      'entries':len(files),'readback':checks}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('--save', type=Path)
    args = parser.parse_args()
    main(checked(args.tag),args.save)

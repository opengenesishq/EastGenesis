"""Exercise the merge with R3 logs and throwaway matrix metadata. No GUI launches."""
import csv
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import merge
from subcommands import ENTRIES, ROOT, R3, digest, obj, read
import board_data


def save(file, value):
    file.write_bytes(merge.json_bytes(value))


def fixture(parent):
    pkg = ROOT / 'package.json'
    required = list(csv.DictReader(read(R3 / 'required.csv').splitlines()))
    manifest = dict(selfTest=True, files={'package.json': digest(pkg)})
    for name, (lane, _) in ENTRIES.items():
        meta = next(r for r in required if r['套件'] == lane)
        raw = R3 / meta['日志']
        if digest(raw) != meta['归档日志 SHA-256'] or meta['退出码'] != '0':
            raise AssertionError('R3 archive changed')
        folder = parent / lane
        (folder / 'logs').mkdir(parents=True)
        (folder / 'package.json').write_bytes(pkg.read_bytes())
        save(folder / 'manifest.json', manifest)
        command_id = 'npm_' + name.replace(':', '_')
        source = folder / 'logs' / (command_id + '.txt')
        source.write_bytes(raw.read_bytes())
        record = dict(id=command_id, command='npm run ' + name, code=0, signal=None, rawLogDigest=digest(source))
        save(folder / 'results-index.json', [record])
        save(folder / 'checked.json', dict(input=digest(folder / 'manifest.json'),
             trace=digest(folder / 'results-index.json'), jobs=1, nonzero=[]))
    folder = parent / 'ui'
    folder.mkdir()
    save(folder / 'manifest.json', manifest)
    metrics = [dict(ids=list(range(12)), ui=25, contracts=24, drafts=11, runtime=12, localPlans=16),
               [dict(css=t, scenarios=23, checks=318, initial=9, focus=15, blocked=12, approval=12, stop=15)
                for t in ('source', 'built')], [dict(checks=n) for n in (120, 122, 122, 120)],
               [dict(checks=n) for n in (101, 234, 234)]]
    report = dict(rows=[dict(id=key, names=['fixture.json'], metrics=metric)
                        for key, metric in zip(merge.IDS, metrics)], evidence={})
    save(folder / 'fixture.json', dict(selfTest=True))
    save(folder / 'summary.json', report)


class MergeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='eg-ui-metadata-')
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        for module, key in [(merge, 'BOARD'), (board_data, 'ROOT'), (board_data, 'HERE')]:
            edit = patch.object(module, key, self.base)
            edit.start()
            self.addCleanup(edit.stop)
        fixture(self.base)
        self.ui = self.base / 'ui'
        self.lanes = (self.base / 'full', self.base / 'core')
        self.report = obj(self.ui / 'summary.json')
        self.identity = digest(self.ui / 'manifest.json')

    def test_only_frozen_can_merge(self):
        preview = merge.assemble_ui(self.ui, self.report, self.identity)
        self.assertEqual(preview['checks'], [])
        with self.assertRaises(ValueError):
            merge.combine(self.ui, preview, *self.lanes)
        with self.assertRaises(ValueError):
            merge.assemble_ui(self.ui, self.report, merge.PRECHECK, 'self-test')
        self.assertFalse((self.ui / 'subcommands.csv').exists())

    def test_csv_and_board_rows(self):
        doc = merge.assemble_ui(self.ui, self.report, self.identity, 'self-test')
        result = merge.combine(self.ui, doc, *self.lanes)
        self.assertEqual(len(doc['checks']), 4)
        self.assertEqual([c['status'] for c in result['checks']], ['passed'] * 4 + ['partial'])
        audit = obj(self.ui / 'regression.json')
        table = self.ui / 'subcommands.csv'
        self.assertEqual(audit['csvSha256'], digest(table))
        self.assertEqual(result, merge.combine(self.ui, doc, *self.lanes))
        self.assertEqual([audit[k] for k in ('groups', 'distinctGroups', 'expanded', 'distinctExpanded')],
                         [88, 87, 144, 137])
        rows = list(csv.DictReader(io.StringIO(read(table))))
        self.assertEqual(len(rows), 88)
        expected = list(csv.DictReader(io.StringIO(read(R3 / 'subcommands.csv'))))
        for a, b in zip(rows, expected):
            self.assertTrue(all(a[k] == b[k] for k in ('入口', '顺序', '命令', '启动日志', '判定')))
        table.write_text('stale', encoding='utf8')
        with self.assertRaises(ValueError):
            merge.combine(self.ui, doc, *self.lanes)

    def test_broken_files(self):
        for folder in self.lanes:
            for filename in ('manifest.json', 'package.json', 'results-index.json',
                             next((folder / 'logs').glob('*.txt')).relative_to(folder)):
                with self.subTest(lane=folder.name, filename=filename):
                    file = folder / filename
                    before = file.read_bytes()
                    file.write_bytes(before + b' ')
                    with self.assertRaises(ValueError):
                        merge.regression(self.identity, *self.lanes)
                    file.write_bytes(before)

    def test_inconsistent_exit(self):
        for folder in self.lanes:
            index, checked = folder / 'results-index.json', folder / 'checked.json'
            trace, check = obj(index), obj(checked)
            for field, value in [('signal', 'terminated'), ('code', 1), ('code', False),
                                 ('command', 'npm run other'), ('id', 'not-the-parent')]:
                with self.subTest(lane=folder.name, field=field, value=value):
                    save(index, [{**trace[0], field: value}])
                    save(checked, dict(check, trace=digest(index)))
                    with self.assertRaises(ValueError):
                        merge.regression(self.identity, *self.lanes)
            save(index, trace)
            for key, value in [('jobs', True), ('nonzero', ['failure']), ('input', 'changed')]:
                with self.subTest(lane=folder.name, key=key):
                    save(checked, {**check, key: value})
                    with self.assertRaises(ValueError):
                        merge.regression(self.identity, *self.lanes)
            save(checked, check)


if __name__ == '__main__':
    unittest.main(verbosity=2)

"""Offline negative controls for the historical assertion index, without any app launches."""
import copy
import unittest
from unittest.mock import patch
import audit as a
import verify as v


class AssertionMap(unittest.TestCase):
    folder = v.HERE/'r401'

    def setUp(self):
        self.runs = a.data(self.folder/'runs.json')
        self.summary = a.data(self.folder/'summary.json')

    def checked(self):
        return a.verify_rows(self.folder,self.runs,self.summary)

    def test_archived_failures_stay_visible(self):
        rows,proof = self.checked()
        self.assertEqual((150,124,43,81,12), (len(rows),proof['distinctCommandChecks'],
                          proof['nowMatching'],proof['withoutFailure'],len(proof['mismatches'])))
        self.assertEqual(a.rows(self.folder/'comparison.csv'),rows)
        self.assertEqual(a.data(self.folder/'comparison.json')['csvSha256'],a.digest(self.folder/'comparison.csv'))
        self.assertEqual('failed',a.merged(self.folder,proof)['checks'][-1]['status'])

    def test_rejects_changed_source_or_summary(self):
        for key in ('runsSha256','csvSha256','manifestSha256','candidate','compatible','mismatches'):
            before = self.summary[key]
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.summary[key]=None
                self.checked()
            self.summary[key]=before

    def test_failure_is_not_converted_to_success(self):
        rows = self.runs['jobs']['store-stream']['report']['checks']
        sample = next(x for x in rows if not x['pass'])
        for key,value in [('pass',True),('actual',sample['expected']),('expected',sample['actual']),('id','missing')]:
            before = sample[key]
            with self.subTest(key=key), self.assertRaises(ValueError):
                sample[key] = value
                self.checked()
            sample[key]=before

    def test_repeated_or_missing_record(self):
        rows = self.runs['jobs']['store-races-adapted']['report']['checks']
        for change in [rows[:-1],rows+[rows[-1]]]:
            with self.assertRaises(ValueError):
                self.runs['jobs']['store-races-adapted']['report']['checks']=change
                self.checked()

    def test_reused_check_cannot_be_counted_twice(self):
        original=a.rows(self.folder/'assertions.csv')
        item=next(r for r in original if r['执行复用']=='是')
        for field in ['执行复用','组别','原编号','期望','实测','现版入口','现版结果']:
            copyrows=copy.deepcopy(original)
            copyrows[original.index(item)][field]='different'
            with self.subTest(field=field),patch.object(a,'rows',return_value=copyrows),self.assertRaises(ValueError):
                self.checked()

    def test_baseline_integrity(self):
        controls=a.control_index()
        early=controls[1][1]['retry-on-select']
        early['expected']=['changed']
        with patch.object(a,'control_index',return_value=controls),self.assertRaises(ValueError):
            self.checked()


if __name__=='__main__':
    unittest.main()


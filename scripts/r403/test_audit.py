"""Negative controls use only in-memory mutations of authenticated reports."""
import copy
import unittest
from unittest.mock import patch

from evidence import (B1, BUDGET, CODING, COMPOSER, FIRST, NEW, OLD, TREE, UI_RETRY, UPDATE,
                      build_rows, crosscheck)
from identity import Archive
from development import WORK, development


class EvidenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = Archive()
        cls.manifest, cls.receipt, cls.missing = cls.archive.verify()

    def test_refuse_loss_or_reassignment_of_failures(self):
        read = self.archive.load
        for path, keys, value in [
            (FIRST, ("chromeFirstRead",), 3), (FIRST, ("scenarioCounts", "all", "passed"), 87),
            (NEW, ("passed",), 4), (OLD, ("modelFields",), 28),
            (B1, ("input",), self.receipt["source"]), (BUDGET, ("externalBillingVerified",), True),
            (COMPOSER, ("fourth", "visible"), []), (TREE, ("result", "original", "exits"), [0, 0]),
            (UPDATE, ("originalGuardCode",), 0), (UI_RETRY, ("initial", "signal"), None),
            *((p, ("after", "hidden", "passed"), -1) for p in CODING),
        ]:
            record = read(path)
            item = record
            for key in keys[:-1]:
                item = item[key]
            item[keys[-1]] = value
            with self.subTest(path=path, keys=keys), patch.object(
                    self.archive, "load", lambda name: record if name == path else read(name)):
                with self.assertRaises(ValueError):
                    crosscheck(self.archive, self.manifest, self.receipt)

    def test_missing_originals_and_experiments_are_separate(self):
        rows = {r["id"]: r for r in build_rows(self.archive, self.missing)}
        self.assertIn(B1, rows["PACK-02"]["separate"])
        self.assertNotIn(B1, rows["PACK-02"]["files"])
        self.assertTrue(all(r["files"] and r["original"] and r["exit"] for r in rows.values()))
        self.assertEqual({k for k, r in rows.items() if r["grade"] == "发布阻断"},
                         {"REL-02", "QA-02", "E2E-05"})
        for key in ("GOAL-02", "PACK-02", "NEXT-01", "E2E-02", "E2E-04"):
            self.assertEqual(rows[key]["grade"], "发现失败")
        self.assertTrue(any(v for r in rows.values() for v in r["absent"].values()))
        self.assertEqual(len(rows), 43)

    def test_missing_or_reordered_scope_fails(self):
        rows = self.archive.rows
        for name in ("board-map.csv", "current.csv", "next.csv"):
            broken = copy.deepcopy(rows(name))
            broken.pop()
            with self.subTest(name=name), patch.object(self.archive, "rows", lambda n: broken if n == name else rows(n)):
                with self.assertRaises(ValueError):
                    build_rows(self.archive, self.missing)

    def test_development_records_are_additive(self):
        rows = build_rows(self.archive, self.missing)
        originals = copy.deepcopy(rows)
        updated = list(development(rows))
        self.assertEqual(rows, originals)
        for previous, current in zip(originals, updated, strict=True):
            self.assertEqual(previous, {k: current[k] for k in previous})
        for bad in [("", []), ("发现局部进展", ["missing"]), ("重复", ["coding", "coding"])]:
            with self.subTest(bad=bad), patch.dict(WORK, {"NEXT-01": bad}):
                with self.assertRaises(ValueError):
                    list(development(rows))
        with self.assertRaises(ValueError):
            list(development(list(reversed(rows))))


if __name__ == "__main__":
    unittest.main()

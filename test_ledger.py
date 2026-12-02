import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier

from ledger import Ledger


def meal(date, label, kcal):
    return {"kind": "meal", "date": date, "label": label, "kcal": kcal}


def profile_item(date, **fields):
    return {"kind": "profile", "date": date, **fields}


class LedgerTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "mealquest.sqlite3"
        self.ledger = self.open_ledger()

    def open_ledger(self):
        ledger = Ledger(self.path)
        self.addCleanup(ledger.close)
        return ledger

    def test_empty_day_and_leap_year_history(self):
        self.assertEqual(self.ledger.day("2024-02-29"), {
            "date": "2024-02-29", "entries": [], "total_kcal": 0,
            "profile": None, "streak": 0,
        })
        self.assertEqual(self.ledger.history("2024-03-01", 3), {
            "days": [
                {"date": "2024-02-28", "total_kcal": 0, "count": 0},
                {"date": "2024-02-29", "total_kcal": 0, "count": 0},
                {"date": "2024-03-01", "total_kcal": 0, "count": 0},
            ],
            "weights": [],
        })

    def test_confirmed_meals_are_dated_distinct_and_persistent(self):
        day = "2024-03-01"
        meal_item = meal(day, "豆浆", 100)
        items = [meal_item, meal_item.copy(), meal("2024-03-02", "米饭", 205)]
        self.assertIsNone(self.ledger.confirm("breakfast", items))
        result = self.ledger.day(day)
        self.assertEqual(result["total_kcal"], 200)
        entries = result["entries"]
        self.assertEqual(len(entries), 2)
        self.assertNotEqual(entries[0]["id"], entries[1]["id"])
        for entry in entries:
            self.assertEqual(entry, {"id": entry["id"], "date": day, "label": "豆浆", "kcal": 100})
        self.assertEqual(self.open_ledger().day(day), result)
        self.assertEqual(json.loads(json.dumps(result, allow_nan=False)), result)
        self.assertEqual(self.ledger.history(day, 1), {
            "days": [{"date": day, "total_kcal": 200, "count": 2}], "weights": [],
        })

    def test_streak_ends_on_selected_date_and_responds_to_backfills(self):
        self.ledger.confirm("week", [
            meal("2024-02-27", "面条", 280), meal("2024-02-28", "茶", 0),
            meal("2024-03-01", "粥", 70), meal("2024-03-02", "紫薯", 100),
            profile_item("2024-02-29", weight_kg=72),
        ])
        self.assertEqual(self.ledger.day("2024-02-28")["streak"], 2)
        self.assertEqual(self.ledger.day("2024-02-29")["streak"], 0)
        self.assertEqual(self.ledger.day("2024-03-02")["streak"], 2)
        self.ledger.confirm("backfill", [meal("2024-02-29", "汤", 50)])
        self.assertEqual(self.ledger.day("2024-03-01")["streak"], 4)
        self.assertEqual(self.ledger.day("2024-03-02")["streak"], 5)
        self.assertEqual(self.ledger.day("2024-03-03")["streak"], 0)

    def test_profile_backfill_merges_fields_by_effective_date(self):
        self.ledger.confirm("later", [profile_item("2024-04-04", age=32)])
        self.assertEqual(self.ledger.day("2024-04-04")["profile"], {
            "height_cm": None, "weight_kg": None, "age": 32,
        })
        self.assertIsNone(self.ledger.profile("2024-04-01", 174, 70.5, 31))
        self.ledger.confirm("changes", [
            profile_item("2024-04-02", weight_kg=69.5),
            profile_item("2024-04-02", height_cm=175),
            profile_item("2024-04-02", weight_kg=69.8),
            profile_item("2024-04-06", weight_kg=68.5),
        ])
        self.assertIsNone(self.ledger.day("2024-03-31")["profile"])
        for day, height, weight, age in [
            ("2024-04-01", 174, 70.5, 31),
            ("2024-04-02", 175, 69.8, 31),
            ("2024-04-03", 175, 69.8, 31),
            ("2024-04-05", 175, 69.8, 32),
            ("2024-04-06", 175, 68.5, 32),
        ]:
            with self.subTest(day=day):
                self.assertEqual(self.ledger.day(day)["profile"], {
                    "height_cm": height, "weight_kg": weight, "age": age,
                })
        history = self.ledger.history("2024-04-05", 4)
        self.assertEqual(history["weights"], [{"date": "2024-04-02", "weight_kg": 69.8}])
        self.assertTrue(all(d["count"] == 0 and d["total_kcal"] == 0 for d in history["days"]))

    def test_retry_persists_after_restart_without_reapplying_profile(self):
        day = "2024-04-01"
        items = [meal(day, "燕麦", 150), profile_item(day, weight_kg=70)]
        self.ledger.confirm("request", items)
        self.ledger.profile(day, 175, 69.5, 35)
        before = self.ledger.day(day)
        reopened = self.open_ledger()
        reordered_keys = [dict(reversed(list(item.items()))) for item in items]
        reordered_keys[0]["kcal"] = 150.0
        self.assertIsNone(reopened.confirm("request", reordered_keys))
        with self.assertRaisesRegex(ValueError, "[\u4e00-\u9fff]"):
            reopened.confirm("request", [meal(day, "燕麦", 175)])
        self.assertEqual(reopened.day(day), before)

    def test_pasted_label_is_saved_as_single_line_text(self):
        day = "2024-03-01"
        self.ledger.confirm("lunch", [meal(day, "米饭\t套餐", 300)])
        self.assertEqual(self.ledger.day(day)["entries"][0]["label"], "米饭 套餐")

    def test_invalid_batch_rolls_back_and_request_id_can_be_retried(self):
        day = "2024-06-01"
        good = [meal(day, "米饭", 205), profile_item(day, age=34)]
        for bad in [meal("2024-02-30", "面条", 300), profile_item(day, weight_kg=-1)]:
            with self.subTest(bad=bad):
                with self.assertRaisesRegex(ValueError, "[\u4e00-\u9fff]"):
                    self.ledger.confirm("correctable", good + [bad])
                self.assertEqual(self.ledger.day(day)["entries"], [])
                self.assertIsNone(self.ledger.day(day)["profile"])
        self.ledger.confirm("correctable", good)
        self.assertEqual(self.ledger.day(day)["total_kcal"], 205)
        self.assertEqual(self.ledger.day(day)["profile"]["age"], 34)

    def test_storage_failure_rolls_back_all_changes_including_request_id(self):
        day = "2024-06-01"
        items = [profile_item(day, age=34), meal(day, "米饭", 205)]
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("""CREATE TRIGGER fail_meal BEFORE INSERT ON meals BEGIN
                              SELECT RAISE(ABORT, 'injected failure');
                          END""")
            with self.assertRaisesRegex(sqlite3.IntegrityError, "injected failure"):
                self.ledger.confirm("retry", items)
            db.execute("DROP TRIGGER fail_meal")
        self.assertEqual(self.ledger.day(day)["entries"], [])
        self.assertIsNone(self.ledger.day(day)["profile"])
        self.ledger.confirm("retry", items)
        self.assertEqual(self.ledger.day(day)["total_kcal"], 205)
        self.assertEqual(self.ledger.day(day)["profile"]["age"], 34)

    def test_rejects_malformed_requests_and_items(self):
        day = "2024-06-01"
        good = meal(day, "汤", 50)
        cases = [
            (None, [good]), ("   ", [good]), (" id", [good]), ("a\tb", [good]), (1, [good]),
            ("test", []), ("test", good), ("test", [None]),
            ("test", [{"kind": "unknown", "date": day}]),
            ("test", [dict(good, weight_kg=65)]),
            ("test", [profile_item(day, age=32, kcal=120)]),
            ("test", [profile_item(day)]), ("test", [profile_item(day, age=None)]),
            ("test", [profile_item(day, weight_kg=True)]),
            ("test", [profile_item(day, height_cm=float("inf"))]),
            ("test", [profile_item(day, weight_kg=float("nan"))]),
            ("test", [profile_item(day, age=2.5)]),
            ("test", [meal(day, "  ", 50)]), ("test", [meal(day, 4, 50)]),
            ("test", [meal(day, "汤", True)]), ("test", [meal(day, "汤", -1)]),
            ("test", [meal(day, "汤", 1.5)]), ("test", [meal(day, "汤", 20001)]),
            ("test", [meal(day, "汤", "20")]), ("test", [meal(day, "汤", float("nan"))]),
        ]
        for request_id, items in cases:
            with self.subTest(request_id=request_id, items=items):
                with self.assertRaisesRegex(ValueError, "[\u4e00-\u9fff]"):
                    self.ledger.confirm(request_id, items)
        self.assertEqual(self.ledger.day(day)["entries"], [])
        self.assertIsNone(self.ledger.day(day)["profile"])

    def test_rejects_malformed_dates_history_windows_and_full_profiles(self):
        day = "2024-06-01"
        for invalid in ["2024-2-01", "2024-02-30", "20240201", None, 20240201]:
            with self.subTest(date=invalid):
                for method, args in [
                    (self.ledger.day, (invalid,)), (self.ledger.history, (invalid, 1)),
                    (self.ledger.profile, (invalid, 170, 65, 35)),
                ]:
                    with self.assertRaisesRegex(ValueError, "[\u4e00-\u9fff]"):
                        method(*args)
        for days in [0, -1, 3661, 1.5, True, "2", None]:
            with self.subTest(days=days):
                with self.assertRaisesRegex(ValueError, "[\u4e00-\u9fff]"):
                    self.ledger.history(day, days)
        with self.assertRaisesRegex(ValueError, "[\u4e00-\u9fff]"):
            self.ledger.history("0001-01-01", 2)
        self.ledger.profile(day, 174, 70.5, 31)
        before = self.ledger.day(day)
        for fields in [(True, 70, 31), (170, None, 31), (170, 70, -1), (-1, 70, 31)]:
            with self.subTest(fields=fields):
                with self.assertRaisesRegex(ValueError, "[\u4e00-\u9fff]"):
                    self.ledger.profile(day, *fields)
        self.assertEqual(self.ledger.day(day), before)

    def test_concurrent_confirm_retries_and_distinct_requests(self):
        # Share each ledger across workers as ThreadingHTTPServer does. The
        # second instance rules out relying on an instance-local lock alone.
        ledgers = [self.ledger, self.open_ledger()]
        gate = Barrier(8, timeout=10)
        day = "2024-06-01"

        def confirm(index):
            ledger = ledgers[index % 2]
            gate.wait()
            ledger.confirm("shared", [meal(day, "茶", 0)])
            ledger.confirm(f"meal-{index}", [meal(day, "粥", 100 + index)])

        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(confirm, range(8)))
        result = self.ledger.day(day)
        self.assertEqual(len(result["entries"]), 9)
        self.assertEqual(result["total_kcal"], sum(range(100, 108)))
        self.assertEqual(len({row["id"] for row in result["entries"]}), 9)

    def test_concurrent_conflicting_requests_have_one_winner(self):
        day = "2024-06-01"
        gate = Barrier(2, timeout=10)
        ledgers = [self.ledger, self.open_ledger()]

        def confirm(index):
            gate.wait()
            try:
                ledgers[index].confirm("shared", [meal(day, "粥", 100 + index)])
            except ValueError:
                return False
            return True

        with ThreadPoolExecutor(max_workers=2) as pool:
            winners = list(pool.map(confirm, range(2)))
        self.assertEqual(winners.count(True), 1)
        result = self.ledger.day(day)
        self.assertEqual(len(result["entries"]), 1)
        self.assertEqual(result["total_kcal"], 100 + winners.index(True))


if __name__ == "__main__":
    unittest.main()

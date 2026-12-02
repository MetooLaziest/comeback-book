"""Date and extraction regressions use a mock provider, with no external service."""

import io
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request

from intake import _NoRedirect, preview


class PreviewTests(unittest.TestCase):
    def test_relative_to_selected_date_across_year(self):
        item = preview("2026-01-01", "昨晚苹果 95 kcal", {})["items"][0]
        self.assertEqual(item, {"kind": "meal", "date": "2025-12-31", "label": "苹果", "kcal": 95})

    def test_spoken_dates(self):
        for prefix, expected in (("昨日", "2026-02-28"), ("昨儿", "2026-02-28"),
                                 ("今儿", "2026-03-01"), ("前日", "2026-02-27")):
            with self.subTest(prefix=prefix):
                self.assertEqual(preview("2026-03-01", prefix + "苹果95 kcal", {})["items"][0]["date"], expected)

    def test_iso_beats_reference_and_relative_leap_day(self):
        for note in ("2024-02-29 梨 85 大卡", "昨天梨 85 大卡", "昨日梨 85 大卡"):
            with self.subTest(note=note):
                self.assertEqual(preview("2024-03-01", note, {})["items"][0]["date"], "2024-02-29")

    def test_ambiguous_invalid_multiple_dates_never_reach_model(self):
        for note in ("元旦 苹果95 kcal", "跨年夜 苹果95 kcal", "礼拜天 苹果95 kcal",
                     "3.15 苹果95 kcal", "6.1 苹果95 kcal", "那会儿 苹果95 kcal", "前阵子 苹果 90 kcal", "前两天 苹果 90 kcal", "前些日子 苹果 90 kcal", "星期三 苹果 90 kcal", "2月29日 苹果 90 kcal",
                     "昨天苹果 90 kcal，今天牛奶 70 kcal", "2026-02-29 苹果 90 kcal"):
            with self.subTest(note=note), patch("intake.build_opener") as opener:
                with self.assertRaises(ValueError):
                    preview("2026-03-01", note, {"base_url": "http://localhost", "model": "demo"})
                opener.assert_not_called()

    def test_explicit_profile_edits_remain_partial(self):
        result = preview("2026-09-10", "今天我的体重更新为 136 斤，身高 1.75 米", {})
        self.assertEqual(result, {"source": "local", "items": [
            {"kind": "profile", "date": "2026-09-10", "weight_kg": 68, "height_cm": 175}]})

    def test_decimal_portions_and_weighed_myself(self):
        for note in ("我今天称了 68.5 公斤", "今天称重 68.5 公斤", "昨天体重 68.5 kg"):
            with self.subTest(note=note):
                self.assertEqual(preview("2026-03-01", note, {})["items"][0]["weight_kg"], 68.5)
        self.assertEqual(preview("2026-03-01", "1.5 个苹果 128 千卡", {})["items"][0]["kcal"], 128)

    def test_partial_offline_note_is_not_silently_truncated(self):
        for note in ("体重 68 kg 还有一碗米饭", "如果吃苹果 95 kcal", "想吃火锅", "体重 68 岁"):
            with self.subTest(note=note), self.assertRaises(ValueError):
                preview("2026-12-01", note, {})

    def model(self, note, data):
        envelope = {"choices": [{"message": {"content": json.dumps(data)}}]}
        with patch("intake.build_opener") as opener:
            opener.return_value.open.return_value = io.BytesIO(json.dumps(envelope).encode())
            result = preview("2026-01-01", note, {
                "base_url": "https://example.test/v1/", "model": "chosen",
                "api_key": "test-only", "unrelated_history": "MUST NOT SEND",
            })
            req = opener.return_value.open.call_args.args[0]
            self.assertEqual(req.full_url, "https://example.test/v1/chat/completions")
            self.assertEqual(req.get_header("Authorization"), "Bearer test-only")
            self.assertEqual(json.loads(req.data)["model"], "chosen")
            self.assertNotIn(b"MUST NOT SEND", req.data)
            self.assertNotIn(b"test-only", req.data)
            return result

    def test_model_estimate_stamped_by_server(self):
        result = self.model("昨天晚餐一碗牛肉面", {"items": [{"kind": "meal", "label": "一碗牛肉面", "kcal": 450}]})
        self.assertEqual(result, {"source": "llm", "items": [
            {"kind": "meal", "date": "2025-12-31", "label": "一碗牛肉面", "kcal": 450}]})

    def test_reject_unsupported_model_claims(self):
        for row in (
            {"kind": "meal", "label": "馒头", "kcal": 200},
            {"kind": "meal", "label": "米饭", "kcal": True},
            {"kind": "meal", "label": "米饭", "kcal": float("nan")},
            {"kind": "meal", "label": "米饭", "kcal": 30, "date": "2020-03-01"},
            {"kind": "profile", "weight_kg": 65},
        ):
            with self.subTest(row=row), self.assertRaises(ValueError):
                self.model("昨天我吃了米饭", {"items": [row]})
        with self.assertRaises(ValueError):
            self.model("那会儿我吃了面", {"clarify": True})

    def test_cross_origin_redirect_and_sanitized_provider_errors(self):
        req = Request("https://example.test/v1", headers={"Authorization": "Bearer test-only"})
        self.assertIsNone(_NoRedirect().redirect_request(req, None, 302, "", {}, "https://other.test/v1"))
        with patch("intake.build_opener") as opener:
            opener.return_value.open.side_effect = HTTPError(req.full_url, 401, "test-only", {}, io.BytesIO(b""))
            with self.assertRaisesRegex(ValueError, "401") as error:
                preview("2026-01-01", "吃了米饭", {"base_url": req.full_url, "model": "demo"})
            self.assertNotIn("test-only", str(error.exception))


if __name__ == "__main__":
    unittest.main()

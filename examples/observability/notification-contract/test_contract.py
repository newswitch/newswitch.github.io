import copy
import json
from pathlib import Path
import unittest

from contract import (classify_response, dingtalk_signature, normalize,
                      render_text, robot_payload, snapshot_key)


class NotificationContractTests(unittest.TestCase):
    def setUp(self):
        self.payload = json.loads(Path(__file__).with_name("alertmanager-payload.json").read_text(encoding="utf-8"))

    def test_mixed_state_keeps_individual_status(self):
        text = render_text(self.payload)
        self.assertIn("group=firing firing=1 resolved=1 truncated=2", text)
        self.assertIn("[firing] MetricsTargetDown service=order instance=order-a", text)
        self.assertIn("[resolved] MetricsTargetDown service=order instance=order-b", text)

    def test_state_change_is_not_duplicate(self):
        other = copy.deepcopy(self.payload)
        other["alerts"][0]["status"] = "resolved"
        other["status"] = "resolved"
        self.assertNotEqual(snapshot_key(self.payload), snapshot_key(other))

    def test_order_does_not_change_snapshot_key(self):
        other = copy.deepcopy(self.payload)
        other["alerts"].reverse()
        self.assertEqual(snapshot_key(self.payload), snapshot_key(other))

    def test_next_incident_is_not_duplicate(self):
        other = copy.deepcopy(self.payload)
        other["alerts"][0]["startsAt"] = "2026-12-10T02:00:00Z"
        self.assertNotEqual(snapshot_key(self.payload), snapshot_key(other))

    def test_annotation_change_is_deliberately_not_in_key(self):
        other = copy.deepcopy(self.payload)
        other["alerts"][0]["annotations"]["summary"] = "new details"
        self.assertEqual(snapshot_key(self.payload), snapshot_key(other))

    def test_truncated_group_can_be_firing_with_included_resolved_only(self):
        self.payload["alerts"] = [self.payload["alerts"][1]]
        self.assertEqual(normalize(self.payload)["status"], "firing")
        self.payload["truncatedAlerts"] = 0
        with self.assertRaises(ValueError):
            normalize(self.payload)

    def test_invalid_fields_fail_closed(self):
        for name, value in (("version", "3"), ("alerts", []), ("truncatedAlerts", -1), ("status", "ok")):
            with self.subTest(name=name):
                other = copy.deepcopy(self.payload)
                other[name] = value
                with self.assertRaises(ValueError):
                    normalize(other)

    def test_naive_start_rejected(self):
        self.payload["alerts"][0]["startsAt"] = "2026-12-10T01:00:00"
        with self.assertRaises(ValueError):
            normalize(self.payload)

    def test_utf8_budget_and_no_mentions(self):
        self.payload["alerts"][0]["annotations"]["summary"] = "@all\n" + "中文" * 1000
        text = render_text(self.payload, 256)
        self.assertLessEqual(len(text.encode("utf-8")), 256)
        self.assertNotIn("@all", text)
        self.assertIn("[文本已截断]", text)

    def test_robot_bodies_are_distinct(self):
        self.assertEqual(robot_payload("dingtalk", self.payload)["at"], {"isAtAll": False})
        self.assertNotIn("at", robot_payload("wecom", self.payload))
        with self.assertRaises(ValueError):
            robot_payload("other", self.payload)

    def test_signature_vector(self):
        # Expected value is independently checked by Node crypto in the article checker.
        signature = dingtalk_signature(1700000000000, "SEC_SYNTHETIC_NOT_A_SECRET")
        self.assertEqual(signature, "PHcoLxCOuDMcYmFAB3krT2OjJN2pwm979EqnkE7WBKE=")
        self.assertNotEqual(signature, dingtalk_signature(1700000000001, "SEC_SYNTHETIC_NOT_A_SECRET"))
        with self.assertRaises(ValueError):
            dingtalk_signature(0, "")

    def test_business_success_not_just_http(self):
        self.assertEqual(classify_response(200, {"errcode": 0}), "accepted")
        self.assertEqual(classify_response(200, {"errcode": 123}), "reject")
        self.assertEqual(classify_response(200, {"errcode": False}), "unknown")
        self.assertEqual(classify_response(200, {"errcode": "0"}), "unknown")
        self.assertEqual(classify_response(200, None), "unknown")

    def test_bounded_retry_classification(self):
        self.assertEqual(classify_response(429, None), "retry")
        self.assertEqual(classify_response(503, None), "retry")
        self.assertEqual(classify_response(401, {"errcode": 0}), "reject")
        self.assertEqual(classify_response(None, None), "unknown")
        self.assertEqual(classify_response(200, {"errcode": 123}, (123,)), "retry")


if __name__ == "__main__":
    unittest.main()

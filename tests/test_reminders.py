"""Reminder Lambda tests. Run: python -m unittest discover -s tests"""
import importlib.util
import os
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

os.environ.update(TABLE_NAME="DocVaultData", AWS_DEFAULT_REGION="us-east-1",
                  AWS_ACCESS_KEY_ID="testing", AWS_SECRET_ACCESS_KEY="testing")
import boto3  # noqa: E402
from moto import mock_aws  # noqa: E402

spec = importlib.util.spec_from_file_location(
    "docvault_reminders", Path(__file__).resolve().parents[1] / "backend/reminders/lambda_function.py")
reminders = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reminders)
TODAY = date(2026, 6, 15)


def doc(item_id="1", offset=5, **extra):
    return {"id": item_id, "type": "document", "name": "Policy", "category": "Insurance",
            "expiryDate": (TODAY + timedelta(offset)).isoformat(), "reminderDays": 7, **extra}


class DueLogic(unittest.TestCase):
    def test_window(self):
        for offset, expected in [(8, False), (7, True), (0, True), (-1, False)]:
            self.assertEqual(bool(reminders.due_reminder(doc(offset=offset), TODAY)), expected, offset)

    def test_ignored_items(self):
        for extra in [{"deletedAt": "x"}, {"noExpiry": True}, {"reminderDays": None},
                      {"expiryDate": ""}, {"type": "link"}]:
            self.assertIsNone(reminders.due_reminder({**doc(), **extra}, TODAY), extra)

    def test_marker_blocks_repeat_until_settings_change(self):
        item = doc()
        marker, _ = reminders.due_reminder(item, TODAY)
        self.assertIsNone(reminders.due_reminder({**item, "reminderSentKey": marker}, TODAY))
        self.assertTrue(reminders.due_reminder({**item, "reminderSentKey": marker, "reminderDays": 15}, TODAY))


class Handler(unittest.TestCase):
    def setUp(self):
        self.mock = mock_aws()
        self.mock.start()
        self.addCleanup(self.mock.stop)
        reminders._table = reminders._sns = None
        boto3.client("dynamodb").create_table(
            TableName="DocVaultData", BillingMode="PAY_PER_REQUEST",
            KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}],
            AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}])
        os.environ["SNS_TOPIC_ARN"] = boto3.client("sns").create_topic(Name="t")["TopicArn"]
        patcher = mock.patch.object(reminders, "today", return_value=TODAY)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_sends_once(self):
        reminders.table().put_item(Item=doc())
        reminders.table().put_item(Item=doc("2", offset=60))
        self.assertEqual(reminders.lambda_handler({}, None)["sent"], 1)
        self.assertEqual(reminders.lambda_handler({}, None)["sent"], 0)

    def test_failed_publish_is_retried_next_run(self):
        reminders.table().put_item(Item=doc())
        with mock.patch.object(reminders, "sns") as broken:
            broken.return_value.publish.side_effect = RuntimeError("down")
            with self.assertRaises(RuntimeError):
                reminders.lambda_handler({}, None)
        self.assertEqual(reminders.lambda_handler({}, None)["sent"], 1)


if __name__ == "__main__":
    unittest.main()

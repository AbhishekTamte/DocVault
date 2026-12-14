"""DocVault daily expiry reminder, invoked by EventBridge."""
import logging
import os
from datetime import date, datetime, timezone

import boto3
from botocore.exceptions import ClientError

logger = logging.getLogger()
logger.setLevel(logging.INFO)

_table = None
_sns = None


def table():
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
    return _table


def sns():
    global _sns
    if _sns is None:
        _sns = boto3.client("sns")
    return _sns


def today():
    return datetime.now(timezone.utc).date()


def scan_all():
    items, kwargs = [], {}
    while True:
        page = table().scan(**kwargs)
        items.extend(page.get("Items", []))
        if not page.get("LastEvaluatedKey"):
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def due_reminder(item, current_date):
    """Return (marker, days_left) when a reminder should be sent now, else None."""
    if item.get("type") != "document" or item.get("deletedAt") or item.get("noExpiry"):
        return None
    expiry, reminder = item.get("expiryDate"), item.get("reminderDays")
    if not expiry or not reminder:
        return None
    days_left = (date.fromisoformat(expiry) - current_date).days
    marker = f"{expiry}|{int(reminder)}"
    if 0 <= days_left <= int(reminder) and item.get("reminderSentKey") != marker:
        return marker, days_left
    return None


def mark_sent(item_id, marker):
    try:
        table().update_item(
            Key={"id": item_id},
            UpdateExpression="SET reminderSentKey = :m, reminderSentAt = :t",
            ConditionExpression="attribute_exists(id)",
            ExpressionAttributeValues={
                ":m": marker, ":t": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")})
    except ClientError as err:
        if err.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise  # a condition failure only means the document was deleted meanwhile


def lambda_handler(event, context):
    topic = os.environ["SNS_TOPIC_ARN"]
    current_date = today()
    items = scan_all()
    sent = failed = 0
    for item in items:
        try:
            due = due_reminder(item, current_date)
            if not due:
                continue
            marker, days_left = due
            when = "today" if days_left == 0 else f"in {days_left} day(s)"
            sns().publish(
                TopicArn=topic,
                Subject="DocVault: a document is expiring soon",
                Message=(f"\"{item['name']}\" ({item.get('category', 'Other')}) expires {when}, "
                         f"on {item['expiryDate']}.\n\nOpen DocVault to review it."))
            mark_sent(item["id"], marker)
            sent += 1
        except Exception:
            failed += 1
            logger.exception("Reminder failed for item %s", item.get("id"))
    result = {"scanned": len(items), "sent": sent, "failed": failed}
    logger.info("Reminder run complete: %s", result)
    if failed:  # surface in CloudWatch metrics; sent reminders are already marked
        raise RuntimeError(f"{failed} reminder(s) failed")
    return result

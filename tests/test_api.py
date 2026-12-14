"""API tests against moto's in-memory AWS. Run: python -m unittest discover -s tests"""
import importlib.util
import json
import os
import unittest
import uuid
from datetime import timedelta
from pathlib import Path

os.environ.update(TABLE_NAME="DocVaultData", DOCUMENT_BUCKET="docvault-test-bucket",
                  ALLOWED_ORIGIN="http://localhost:5500", AWS_DEFAULT_REGION="us-east-1",
                  AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="testing", AWS_SECRET_ACCESS_KEY="testing")
import boto3  # noqa: E402
import requests  # noqa: E402
from moto import mock_aws  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


api = load("docvault_api", ROOT / "backend/api/lambda_function.py")


class Base(unittest.TestCase):
    def setUp(self):
        self.mock = mock_aws()
        self.mock.start()
        self.addCleanup(self.mock.stop)
        api._table = api._s3 = None
        boto3.client("dynamodb").create_table(
            TableName="DocVaultData", BillingMode="PAY_PER_REQUEST",
            KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}],
            AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}])
        self.s3 = boto3.client("s3")
        self.s3.create_bucket(Bucket="docvault-test-bucket")
        self.s3.put_bucket_versioning(Bucket="docvault-test-bucket",
                                      VersioningConfiguration={"Status": "Enabled"})

    def call(self, method, path, body=None, query=None, expect=None):
        event = {"rawPath": path, "requestContext": {"http": {"method": method}},
                 "queryStringParameters": query,
                 "body": body if isinstance(body, str) or body is None else json.dumps(body)}
        result = api.lambda_handler(event, None)
        payload = json.loads(result["body"]) if result["body"] else {}
        if expect:
            self.assertEqual(result["statusCode"], expect, payload)
        return payload.get("data")

    def upload(self, name="passport.pdf", content=b"%PDF-1.4 demo", **fields):
        ticket = self.call("POST", "/documents/upload-url",
                           {"fileName": name, "fileSize": len(content)}, expect=200)
        put = requests.put(ticket["uploadUrl"], data=content, headers=ticket["headers"])
        self.assertEqual(put.status_code, 200, put.text)
        return self.call("POST", "/documents/confirm-upload",
                         {"documentId": ticket["documentId"], "objectKey": ticket["objectKey"],
                          "fileName": name, "fileSize": len(content), **fields}, expect=201)

    def folder(self, name, parent=None):
        return self.call("POST", "/folders", {"name": name, "parentId": parent}, expect=201)

    def versions_in_s3(self, doc_id):
        page = self.s3.list_object_versions(Bucket="docvault-test-bucket", Prefix=f"documents/{doc_id}")
        return page.get("Versions", []) + page.get("DeleteMarkers", [])


class RoutingAndValidation(Base):
    def test_health_and_response_shape(self):
        result = api.lambda_handler({"rawPath": "/health", "requestContext": {"http": {"method": "GET"}}}, None)
        self.assertEqual(sorted(json.loads(result["body"])), ["data", "message", "success"])
        self.assertEqual(result["headers"]["Access-Control-Allow-Origin"], "http://localhost:5500")

    def test_preflight_unknown_route_and_method(self):
        options = {"rawPath": "/documents", "requestContext": {"http": {"method": "OPTIONS"}}}
        self.assertEqual(api.lambda_handler(options, None)["statusCode"], 204)
        self.call("GET", "/nope", expect=404)
        self.call("PATCH", "/health", {}, expect=405)

    def test_named_stage_prefix_is_stripped(self):
        event = {"rawPath": "/prod/health",
                 "requestContext": {"stage": "prod", "http": {"method": "GET"}}}
        self.assertEqual(api.lambda_handler(event, None)["statusCode"], 200)

    def test_bad_json_ids_and_fields(self):
        self.call("POST", "/folders", "{oops", expect=400)
        self.call("POST", "/folders", "[1]", expect=400)
        self.call("GET", "/documents/abc", expect=400)
        self.call("GET", f"/documents/{uuid.uuid4()}", expect=404)
        self.call("POST", "/folders", {"name": "x", "evil": 1}, expect=400)

    def test_upload_validation(self):
        for body, status in [({"fileName": "a.exe", "fileSize": 5}, 400),
                             ({"fileName": "a.pdf", "fileSize": 0}, 400),
                             ({"fileName": "a.pdf", "fileSize": True}, 400),
                             ({"fileName": "a.pdf", "fileSize": api.MAX_FILE_SIZE + 1}, 413),
                             ({"fileName": "../a.pdf", "fileSize": 5}, 400)]:
            self.call("POST", "/documents/upload-url", body, expect=status)

    def test_confirm_needs_object_and_matching_key(self):
        doc_id = str(uuid.uuid4())
        body = {"documentId": doc_id, "objectKey": f"documents/{doc_id}.pdf", "fileName": "a.pdf", "fileSize": 3}
        self.call("POST", "/documents/confirm-upload", body, expect=400)
        self.call("POST", "/documents/confirm-upload", {**body, "objectKey": "other.pdf"}, expect=400)

    def test_confirm_rejects_size_mismatch_and_removes_object(self):
        doc_id = str(uuid.uuid4())
        key = f"documents/{doc_id}.pdf"
        self.s3.put_object(Bucket="docvault-test-bucket", Key=key, Body=b"123456", ContentType="application/pdf")
        self.call("POST", "/documents/confirm-upload",
                  {"documentId": doc_id, "objectKey": key, "fileName": "a.pdf", "fileSize": 3}, expect=400)
        self.assertEqual(self.versions_in_s3(doc_id), [])

    def test_unsafe_urls_and_secret_fields(self):
        for url in ["javascript:alert(1)", "data:text/html,x", "ftp://a.com", "https://u:p@a.com", "https://"]:
            self.call("POST", "/links", {"name": "x", "url": url}, expect=400)
        self.call("POST", "/credential-references", {"serviceName": "Mail", "password": "x"}, expect=400)


class Documents(Base):
    def test_upload_download_and_metadata(self):
        doc = self.upload(category="Identity", tags=["id", "ID", "travel"])
        self.assertEqual((doc["versionCount"], doc["tags"]), (1, ["id", "travel"]))
        self.assertNotIn("s3Key", doc)
        link = self.call("GET", f"/documents/{doc['id']}/download", query={"disposition": "inline"}, expect=200)
        fetched = requests.get(link["url"])
        self.assertEqual(fetched.content, b"%PDF-1.4 demo")
        self.assertIn("inline", fetched.headers["content-disposition"])
        updated = self.call("PATCH", f"/documents/{doc['id']}",
                            {"name": "My Passport", "starred": True}, expect=200)
        self.assertEqual((updated["name"], updated["starred"]), ("My Passport", True))
        self.assertEqual(len(self.call("GET", "/documents", expect=200)), 1)

    def test_date_consistency_and_expiry_status(self):
        doc = self.upload()
        path = f"/documents/{doc['id']}"
        self.call("PATCH", path, {"validFrom": "2030-01-02", "expiryDate": "2030-01-01"}, expect=400)
        self.call("PATCH", path, {"expiryDate": "2030-02-30"}, expect=400)
        today = api.today()
        for offset, status in [(-1, "expired"), (0, "expiring"), (30, "expiring"), (31, "valid")]:
            view = self.call("PATCH", path, {"expiryDate": (today + timedelta(offset)).isoformat()}, expect=200)
            self.assertEqual((view["expiryStatus"], view["daysToExpiry"]), (status, offset))
        view = self.call("PATCH", path, {"noExpiry": True, "reminderDays": 7}, expect=200)
        self.assertEqual((view["expiryStatus"], view["expiryDate"], view["reminderDays"]), ("none", "", None))

    def test_reminder_marker_resets_when_expiry_changes(self):
        doc = self.upload(expiryDate="2030-01-01", reminderDays=7)
        item = api.get_entity(doc["id"], "document")
        item["reminderSentKey"] = "2030-01-01|7"
        api.save(item)
        self.call("PATCH", f"/documents/{doc['id']}", {"notes": "x"}, expect=200)
        self.assertIn("reminderSentKey", api.get_entity(doc["id"], "document"))
        self.call("PATCH", f"/documents/{doc['id']}", {"reminderDays": 15}, expect=200)
        self.assertNotIn("reminderSentKey", api.get_entity(doc["id"], "document"))

    def test_copy_is_independent(self):
        doc = self.upload()
        copy = self.call("POST", f"/documents/{doc['id']}/copy", expect=201)
        self.assertEqual(copy["name"], "passport (copy).pdf")
        self.call("DELETE", f"/documents/{doc['id']}", expect=200)
        self.call("DELETE", f"/trash/{doc['id']}", expect=200)
        link = self.call("GET", f"/documents/{copy['id']}/download", expect=200)
        self.assertEqual(requests.get(link["url"]).content, b"%PDF-1.4 demo")

    def test_versioning_and_restore(self):
        doc = self.upload("notes.txt", b"one")
        base = f"/documents/{doc['id']}"
        self.call("POST", f"{base}/versions/upload-url", {"fileName": "n.pdf", "fileSize": 3}, expect=400)
        self.call("POST", f"{base}/versions/confirm", {"fileName": "notes.txt", "fileSize": 3}, expect=409)
        ticket = self.call("POST", f"{base}/versions/upload-url",
                           {"fileName": "notes.txt", "fileSize": 6}, expect=200)
        self.assertEqual(ticket["objectKey"], f"documents/{doc['id']}.txt")
        requests.put(ticket["uploadUrl"], data=b"second", headers=ticket["headers"])
        newer = self.call("POST", f"{base}/versions/confirm", {"fileName": "notes.txt", "fileSize": 6}, expect=201)
        self.assertEqual(newer["versionCount"], 2)
        history = self.call("GET", f"{base}/versions", expect=200)
        old = history[-1]
        link = self.call("GET", f"{base}/download", query={"versionId": old["versionId"]}, expect=200)
        self.assertEqual(requests.get(link["url"]).content, b"one")
        self.call("POST", f"{base}/versions/restore", {"versionId": history[0]["versionId"]}, expect=409)
        restored = self.call("POST", f"{base}/versions/restore", {"versionId": old["versionId"]}, expect=200)
        self.assertEqual((restored["versionCount"], restored["size"]), (3, 3))
        link = self.call("GET", f"{base}/download", expect=200)
        self.assertEqual(requests.get(link["url"]).content, b"one")
        self.call("GET", f"{base}/download", query={"versionId": "bogus"}, expect=404)

    def test_soft_delete_restore_and_permanent_delete(self):
        doc = self.upload()
        path = f"/documents/{doc['id']}"
        self.call("DELETE", f"/trash/{doc['id']}", expect=404)  # not trashed yet
        self.call("DELETE", path, expect=200)
        self.call("GET", path, expect=404)
        self.assertEqual(len(self.call("GET", "/trash", expect=200)["documents"]), 1)
        self.call("POST", f"{path}/restore", expect=200)
        self.call("GET", path, expect=200)
        self.call("DELETE", path, expect=200)
        self.s3.delete_object(Bucket="docvault-test-bucket", Key=f"documents/{doc['id']}.pdf")  # marker
        self.call("DELETE", f"/trash/{doc['id']}", expect=200)
        self.assertEqual(self.versions_in_s3(doc["id"]), [])

    def test_purge_handles_more_than_one_page(self):
        key = f"documents/{uuid.uuid4()}.txt"
        for _ in range(1005):
            self.s3.put_object(Bucket="docvault-test-bucket", Key=key, Body=b"x")
        self.s3.put_object(Bucket="docvault-test-bucket", Key=key + ".keep", Body=b"x")
        api.purge_object(key)
        left = self.s3.list_object_versions(Bucket="docvault-test-bucket", Prefix=key)["Versions"]
        self.assertEqual([v["Key"] for v in left], [key + ".keep"])


class FoldersAndRecords(Base):
    def test_default_folders_seeded_once(self):
        self.assertEqual(len(self.call("GET", "/folders", expect=200)), 9)
        folders = self.call("GET", "/folders", expect=200)
        self.assertEqual(len(folders), 9)
        self.call("DELETE", f"/folders/{folders[0]['id']}", expect=409)

    def test_hierarchy_rules(self):
        a = self.folder("A")
        b = self.folder("B", a["id"])
        c = self.folder("C", b["id"])
        self.call("POST", "/folders", {"name": "a"}, expect=409)
        for target in (a, b, c):
            self.call("PATCH", f"/folders/{a['id']}", {"parentId": target["id"]}, expect=409)
        self.call("PATCH", f"/folders/{c['id']}", {"parentId": None}, expect=200)
        self.call("DELETE", f"/folders/{a['id']}", expect=409)  # still holds B

    def test_non_empty_delete_restore_and_orphans(self):
        parent = self.folder("Parent")
        child = self.folder("Child", parent["id"])
        doc = self.upload(folderId=child["id"])
        self.call("DELETE", f"/folders/{child['id']}", expect=409)
        self.call("DELETE", f"/documents/{doc['id']}", expect=200)
        self.call("DELETE", f"/folders/{child['id']}", expect=200)
        self.call("DELETE", f"/folders/{parent['id']}", expect=200)
        self.assertIsNone(self.call("POST", f"/folders/{child['id']}/restore", expect=200)["parentId"])
        self.call("DELETE", f"/folders/{child['id']}", expect=200)
        self.assertIsNone(self.call("POST", f"/documents/{doc['id']}/restore", expect=200)["folderId"])
        self.call("DELETE", f"/trash/{parent['id']}", expect=200)

    def test_links_and_credentials_crud(self):
        for path, body in [("/links", {"name": "Portal", "url": "https://example.com", "tags": ["a"]}),
                           ("/credential-references", {"serviceName": "Mail", "username": "demo@example.com"})]:
            record = self.call("POST", path, body, expect=201)
            updated = self.call("PATCH", f"{path}/{record['id']}", {"notes": "hi"}, expect=200)
            self.assertEqual(updated["notes"], "hi")
            self.assertEqual(len(self.call("GET", path, expect=200)), 1)
            self.call("DELETE", f"{path}/{record['id']}", expect=200)
            self.assertEqual(self.call("GET", path, expect=200), [])

    def test_dashboard_uses_real_totals(self):
        self.upload(content=b"12345", expiryDate=(api.today() - timedelta(2)).isoformat())
        self.upload(content=b"123", expiryDate=(api.today() + timedelta(2)).isoformat())
        data = self.call("GET", "/dashboard", expect=200)
        self.assertEqual([data[k] for k in ("totalDocuments", "totalFolders", "expiringSoon",
                                            "expired", "storageUsed")], [2, 9, 1, 1, 8])
        self.assertEqual(len(self.call("GET", "/notifications", expect=200)), 2)
        self.assertEqual(self.call("GET", "/activity", expect=200)[0]["action"], "uploaded")


if __name__ == "__main__":
    unittest.main()

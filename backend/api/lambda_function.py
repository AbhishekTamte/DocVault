"""DocVault HTTP API (API Gateway HTTP API, payload format 2.0).

Single-user academic prototype: there is NO authentication. Dummy data only.
"""
import base64
import json
import logging
import os
import re
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from urllib.parse import quote, urlsplit

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

logger = logging.getLogger()
logger.setLevel(logging.INFO)

MAX_FILE_SIZE = 10 * 1024 * 1024
UPLOAD_TTL = 300
DOWNLOAD_TTL = 300
CATEGORIES = ["Education", "Identity", "Finance", "Medical", "Warranty",
              "Insurance", "Employment", "Personal", "Other"]
FOLDER_COLORS = ["blue", "indigo", "green", "red", "amber", "teal", "purple", "pink", "slate"]
REMINDER_CHOICES = (1, 7, 15, 30)
FILE_TYPES = {
    "pdf": "application/pdf",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "txt": "text/plain",
}
PREVIEWABLE = {"pdf", "jpg", "jpeg", "png", "webp", "txt"}
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

_table = None
_s3 = None


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


# ---------------------------------------------------------------- AWS clients
def table():
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
    return _table


def s3():
    global _s3
    if _s3 is None:
        region = os.environ.get("AWS_REGION") or boto3.session.Session().region_name or "us-east-1"
        options = {"signature_version": "s3v4", "s3": {"addressing_style": "virtual"}}
        try:  # newer SDKs add checksums that browsers cannot satisfy on presigned PUTs
            config = Config(request_checksum_calculation="when_required", **options)
        except TypeError:
            config = Config(**options)
        suffix = ".cn" if region.startswith("cn-") else ""
        _s3 = boto3.client("s3", region_name=region, config=config,
                           endpoint_url=f"https://s3.{region}.amazonaws.com{suffix}")
    return _s3


def bucket():
    return os.environ["DOCUMENT_BUCKET"]


# ---------------------------------------------------------------- DynamoDB
def plain(value):
    """Convert DynamoDB Decimals back into ints."""
    if isinstance(value, list):
        return [plain(v) for v in value]
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, Decimal):
        return int(value)
    return value


def scan_all():
    items, kwargs = [], {"ConsistentRead": True}
    while True:
        page = table().scan(**kwargs)
        items.extend(plain(page.get("Items", [])))
        if not page.get("LastEvaluatedKey"):
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def of_type(items, kind, deleted=False):
    return [i for i in items if i.get("type") == kind and bool(i.get("deletedAt")) == deleted]


def get_entity(entity_id, kind, deleted=False):
    valid_id(entity_id)
    item = table().get_item(Key={"id": entity_id}, ConsistentRead=True).get("Item")
    if not item or item.get("type") != kind or (deleted is not None and bool(item.get("deletedAt")) != deleted):
        raise ApiError(404, f"{kind.replace('_', ' ').capitalize()} not found")
    return plain(item)


def save(item):
    table().put_item(Item=item)
    return item


def log_activity(action, kind, name, entity_id):
    stamp = now()
    save({"id": str(uuid.uuid4()), "type": "activity", "action": action, "entityType": kind,
          "entityId": entity_id, "name": name, "createdAt": stamp})


# ---------------------------------------------------------------- validation
def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def today():
    return datetime.now(timezone.utc).date()


def valid_id(value):
    if not isinstance(value, str) or not UUID_RE.match(value):
        raise ApiError(400, "Invalid identifier")
    return value


def text(value, field, limit, required=False):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ApiError(400, f"{field} must be text")
    value = value.strip()
    if required and not value:
        raise ApiError(400, f"{field} is required")
    if len(value) > limit:
        raise ApiError(400, f"{field} must be at most {limit} characters")
    return value


def name_value(value, field="name", limit=150):
    value = text(value, field, limit, required=True)
    if re.search(r'[\x00-\x1f\x7f/\\]', value):
        raise ApiError(400, f"{field} cannot contain slashes or control characters")
    return value


def url_value(value, field="url", required=False):
    value = text(value, field, 2000, required)
    if not value:
        return ""
    try:
        parts = urlsplit(value)
        parts.port  # raises ValueError for a malformed port
    except ValueError:
        raise ApiError(400, f"{field} is not a valid URL")
    if (parts.scheme.lower() not in ("http", "https") or not parts.hostname
            or re.search(r"[\s\\\x00-\x1f]", value) or "@" in parts.netloc):
        raise ApiError(400, f"{field} must be an http:// or https:// address without embedded credentials")
    return value


def date_value(value, field):
    if value in (None, ""):
        return ""
    if not isinstance(value, str) or not re.match(r"^\d{4}-\d{2}-\d{2}$", value):
        raise ApiError(400, f"{field} must use the YYYY-MM-DD format")
    try:
        date.fromisoformat(value)
    except ValueError:
        raise ApiError(400, f"{field} is not a real date")
    return value


def boolean(value, field):
    if not isinstance(value, bool):
        raise ApiError(400, f"{field} must be true or false")
    return value


def category_value(value):
    if value in (None, ""):
        return "Other"
    if value not in CATEGORIES:
        raise ApiError(400, "Unknown category")
    return value


def tags_value(value):
    if value in (None, ""):
        return []
    if not isinstance(value, list) or len(value) > 20:
        raise ApiError(400, "tags must be a list of at most 20 items")
    seen = []
    for tag in value:
        tag = text(tag, "tag", 30)
        if tag and tag.lower() not in [t.lower() for t in seen]:
            seen.append(tag)
    return seen


def reject_unknown(body, allowed):
    unknown = sorted(set(body) - set(allowed))
    if unknown:
        raise ApiError(400, "Unsupported field(s): " + ", ".join(unknown)[:200])


def file_info(body):
    """Validate fileName and fileSize; return (file name, extension, size)."""
    file_name = name_value(body.get("fileName"), "fileName", 200)
    ext = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else ""
    if ext not in FILE_TYPES:
        raise ApiError(400, "Unsupported file type. Allowed: " + ", ".join(FILE_TYPES).upper())
    size = body.get("fileSize")
    if type(size) is not int or size <= 0:
        raise ApiError(400, "fileSize must be a positive whole number (empty files are not allowed)")
    if size > MAX_FILE_SIZE:
        raise ApiError(413, "File exceeds the 10 MB limit")
    return file_name, ext, size


DOC_FIELDS = ("name", "description", "category", "folderId", "documentNumber", "issuer", "validFrom",
              "expiryDate", "noExpiry", "websiteUrl", "tags", "notes", "reminderDays", "starred")


def document_changes(body):
    out = {}
    limits = {"description": 1000, "documentNumber": 100, "issuer": 150, "notes": 4000}
    for field, value in body.items():
        if field not in DOC_FIELDS:
            continue
        if field == "name":
            out[field] = name_value(value)
        elif field in limits:
            out[field] = text(value, field, limits[field])
        elif field == "category":
            out[field] = category_value(value)
        elif field == "folderId":
            if value not in (None, ""):
                get_entity(value, "folder")
            out[field] = value or None
        elif field in ("validFrom", "expiryDate"):
            out[field] = date_value(value, field)
        elif field == "websiteUrl":
            out[field] = url_value(value, field)
        elif field == "tags":
            out[field] = tags_value(value)
        elif field == "reminderDays":
            if value is not None and (type(value) is not int or value not in REMINDER_CHOICES):
                raise ApiError(400, "reminderDays must be 1, 7, 15, 30 or null")
            out[field] = value
        else:
            out[field] = boolean(value, field)
    return out


def check_dates(doc):
    if doc.get("noExpiry"):
        doc["expiryDate"] = ""
    if not doc.get("expiryDate"):
        doc["reminderDays"] = None
    if doc.get("validFrom") and doc.get("expiryDate") and doc["expiryDate"] < doc["validFrom"]:
        raise ApiError(400, "Expiry date cannot be before the valid-from date")


# ---------------------------------------------------------------- views
def expiry_status(doc):
    if doc.get("noExpiry") or not doc.get("expiryDate"):
        return "none", None
    days = (date.fromisoformat(doc["expiryDate"]) - today()).days
    if days < 0:
        return "expired", days
    return ("expiring" if days <= 30 else "valid"), days


def doc_view(doc):
    view = {k: v for k, v in doc.items() if k not in ("versions", "s3Key", "reminderSentKey", "type")}
    view["versionCount"] = len(doc.get("versions", []))
    view["expiryStatus"], view["daysToExpiry"] = expiry_status(doc)
    return view


def entity_view(item):
    return {k: v for k, v in item.items() if k != "type"}


def newest(items, key="updatedAt"):
    return sorted(items, key=lambda i: i.get(key, ""), reverse=True)


# ---------------------------------------------------------------- S3 helpers
def head(key, version_id=None):
    kwargs = {"Bucket": bucket(), "Key": key}
    if version_id:
        kwargs["VersionId"] = version_id
    try:
        return s3().head_object(**kwargs)
    except ClientError as err:
        # S3 answers 403 for a missing key when the role cannot list the whole bucket
        if err.response["Error"]["Code"] in ("404", "403", "400", "NoSuchKey", "NoSuchVersion"):
            raise ApiError(400, "Uploaded file was not found in storage. Please upload again.")
        raise


def verify_object(key, ext, version_id=None):
    meta = head(key, version_id)
    size = meta["ContentLength"]
    found_version = meta.get("VersionId")
    if not found_version or found_version == "null":
        raise ApiError(500, "S3 versioning is not enabled on the document bucket")
    if size <= 0 or size > MAX_FILE_SIZE or meta.get("ContentType") != FILE_TYPES[ext]:
        s3().delete_object(Bucket=bucket(), Key=key, VersionId=found_version)
        raise ApiError(400, "Uploaded file failed the size or type check and was removed")
    return size, found_version


def presign_put(key, ext, size):
    url = s3().generate_presigned_url(
        "put_object", ExpiresIn=UPLOAD_TTL,
        Params={"Bucket": bucket(), "Key": key, "ContentType": FILE_TYPES[ext], "ContentLength": size})
    return {"uploadUrl": url, "headers": {"Content-Type": FILE_TYPES[ext]}, "expiresIn": UPLOAD_TTL}


def copy_version(source_key, version_id, target_key):
    result = s3().copy_object(Bucket=bucket(), Key=target_key,
                              CopySource={"Bucket": bucket(), "Key": source_key, "VersionId": version_id})
    if not result.get("VersionId") or result["VersionId"] == "null":
        raise ApiError(500, "S3 versioning is not enabled on the document bucket")
    return result["VersionId"]


def purge_object(key):
    """Delete every version and delete marker of one key, across all pages."""
    kwargs, targets = {"Bucket": bucket(), "Prefix": key}, []
    while True:  # list everything first: deleting while paging can skip entries
        page = s3().list_object_versions(**kwargs)
        targets += [{"Key": v["Key"], "VersionId": v["VersionId"]}
                    for v in page.get("Versions", []) + page.get("DeleteMarkers", []) if v["Key"] == key]
        if not page.get("IsTruncated"):
            break
        kwargs["KeyMarker"] = page["NextKeyMarker"]
        if page.get("NextVersionIdMarker"):
            kwargs["VersionIdMarker"] = page["NextVersionIdMarker"]
    for start in range(0, len(targets), 1000):  # delete_objects accepts at most 1000
        result = s3().delete_objects(Bucket=bucket(),
                                     Delete={"Objects": targets[start:start + 1000], "Quiet": True})
        if result.get("Errors"):
            raise ApiError(502, "Storage could not delete every version. Try again.")


def version_entry(version_id, size, file_name, note):
    return {"versionId": version_id, "size": size, "fileName": file_name, "note": note, "createdAt": now()}


# ---------------------------------------------------------------- folders
def ensure_default_folders():
    stamp = now()
    for name, color in zip(CATEGORIES, FOLDER_COLORS):
        folder_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"docvault/default-folder/{name}"))
        try:
            table().put_item(
                Item={"id": folder_id, "type": "folder", "name": name, "parentId": None, "color": color,
                      "isDefault": True, "createdAt": stamp, "updatedAt": stamp},
                ConditionExpression="attribute_not_exists(id)")
        except ClientError as err:
            if err.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise


def name_taken(folders, name, parent_id, ignore_id=None):
    return any(f["id"] != ignore_id and f.get("parentId") == parent_id and f["name"].lower() == name.lower()
               for f in folders)


def list_folders(req):
    items = scan_all()
    if not any(i.get("isDefault") for i in items):
        ensure_default_folders()
        items = scan_all()
    folders = sorted(of_type(items, "folder"), key=lambda f: f["name"].lower())
    return 200, [entity_view(f) for f in folders], "Folders loaded"


def create_folder(req):
    body = req["body"]
    reject_unknown(body, ("name", "parentId", "color"))
    name = name_value(body.get("name"), limit=80)
    parent_id = body.get("parentId") or None
    if parent_id:
        get_entity(parent_id, "folder")
    color = body.get("color") or "blue"
    if color not in FOLDER_COLORS:
        raise ApiError(400, "Unknown folder colour")
    if name_taken(of_type(scan_all(), "folder"), name, parent_id):
        raise ApiError(409, "A folder with this name already exists here")
    stamp = now()
    folder = save({"id": str(uuid.uuid4()), "type": "folder", "name": name, "parentId": parent_id,
                   "color": color, "isDefault": False, "createdAt": stamp, "updatedAt": stamp})
    log_activity("created", "folder", name, folder["id"])
    return 201, entity_view(folder), "Folder created"


def update_folder(req, folder_id):
    folder = get_entity(folder_id, "folder")
    body = req["body"]
    reject_unknown(body, ("name", "parentId", "color"))
    folders = of_type(scan_all(), "folder")
    action = "updated"
    if "name" in body:
        folder["name"] = name_value(body["name"], limit=80)
        action = "renamed"
    if "color" in body:
        if body["color"] not in FOLDER_COLORS:
            raise ApiError(400, "Unknown folder colour")
        folder["color"] = body["color"]
    if "parentId" in body:
        parent_id = body["parentId"] or None
        if parent_id:
            get_entity(parent_id, "folder")
            parents = {f["id"]: f.get("parentId") for f in folders}
            cursor, seen = parent_id, set()
            while cursor and cursor not in seen:
                if cursor == folder_id:
                    raise ApiError(409, "A folder cannot be moved into itself or one of its subfolders")
                seen.add(cursor)
                cursor = parents.get(cursor)
        if parent_id != folder.get("parentId"):
            action = "moved"
        folder["parentId"] = parent_id
    if name_taken(folders, folder["name"], folder.get("parentId"), folder_id):
        raise ApiError(409, "A folder with this name already exists here")
    folder["updatedAt"] = now()
    save(folder)
    log_activity(action, "folder", folder["name"], folder_id)
    return 200, entity_view(folder), "Folder updated"


def delete_folder(req, folder_id):
    folder = get_entity(folder_id, "folder")
    if folder.get("isDefault"):
        raise ApiError(409, "Default folders cannot be deleted")
    items = scan_all()
    subfolders = sum(f.get("parentId") == folder_id for f in of_type(items, "folder"))
    documents = sum(d.get("folderId") == folder_id for d in of_type(items, "document"))
    if subfolders or documents:
        raise ApiError(409, f"This folder is not empty ({documents} document(s), {subfolders} subfolder(s)). "
                            "Move or delete its contents first.")
    folder["deletedAt"] = folder["updatedAt"] = now()
    save(folder)
    log_activity("trashed", "folder", folder["name"], folder_id)
    return 200, entity_view(folder), "Folder moved to Trash"


def restore_folder(req, folder_id):
    folder = get_entity(folder_id, "folder", deleted=True)
    folders = of_type(scan_all(), "folder")
    if folder.get("parentId") not in {f["id"] for f in folders}:
        folder["parentId"] = None
    base, number = folder["name"], 1
    while name_taken(folders, folder["name"], folder["parentId"]):
        number += 1
        folder["name"] = f"{base} ({number})"
    folder.pop("deletedAt")
    folder["updatedAt"] = now()
    save(folder)
    log_activity("restored", "folder", folder["name"], folder_id)
    return 200, entity_view(folder), "Folder restored"


# ---------------------------------------------------------------- documents
def list_documents(req):
    docs = newest(of_type(scan_all(), "document"))
    return 200, [doc_view(d) for d in docs], "Documents loaded"


def get_document(req, doc_id):
    return 200, doc_view(get_entity(doc_id, "document")), "Document loaded"


def upload_url(req):
    reject_unknown(req["body"], ("fileName", "fileSize"))
    _, ext, size = file_info(req["body"])
    doc_id = str(uuid.uuid4())
    key = f"documents/{doc_id}.{ext}"
    data = {"documentId": doc_id, "objectKey": key, **presign_put(key, ext, size)}
    return 200, data, "Upload URL created"


def confirm_upload(req):
    body = req["body"]
    reject_unknown(body, DOC_FIELDS + ("documentId", "objectKey", "fileName", "fileSize", "versionId"))
    doc_id = valid_id(body.get("documentId"))
    file_name, ext, declared = file_info(body)
    key = f"documents/{doc_id}.{ext}"
    if body.get("objectKey") != key:
        raise ApiError(400, "objectKey does not match this upload")
    existing = table().get_item(Key={"id": doc_id}, ConsistentRead=True).get("Item")
    if existing:
        raise ApiError(409, "This upload has already been confirmed")

    fields = {"name": file_name, "description": "", "category": "Other", "folderId": None,
              "documentNumber": "", "issuer": "", "validFrom": "", "expiryDate": "", "noExpiry": False,
              "websiteUrl": "", "tags": [], "notes": "", "reminderDays": None, "starred": False}
    fields.update(document_changes(body))
    check_dates(fields)
    size, version_id = verify_object(key, ext, body.get("versionId"))
    if size != declared:
        purge_object(key)
        raise ApiError(400, "Uploaded size does not match the selected file")
    stamp = now()
    doc = {"id": doc_id, "type": "document", **fields, "fileName": file_name, "extension": ext,
           "mimeType": FILE_TYPES[ext], "size": size, "s3Key": key, "currentVersionId": version_id,
           "versions": [version_entry(version_id, size, file_name, "Original upload")],
           "createdAt": stamp, "updatedAt": stamp}
    save(doc)
    log_activity("uploaded", "document", doc["name"], doc_id)
    return 201, doc_view(doc), "Document uploaded"


def update_document(req, doc_id):
    doc = get_entity(doc_id, "document")
    reject_unknown(req["body"], DOC_FIELDS)
    changes = document_changes(req["body"])
    before = (doc.get("expiryDate"), doc.get("reminderDays"))
    action = "updated"
    if "name" in changes and changes["name"] != doc["name"]:
        action = "renamed"
    elif "folderId" in changes and changes["folderId"] != doc.get("folderId"):
        action = "moved"
    elif set(changes) == {"starred"}:
        action = "starred" if changes["starred"] else "unstarred"
    doc.update(changes)
    check_dates(doc)
    if before != (doc.get("expiryDate"), doc.get("reminderDays")):
        doc.pop("reminderSentKey", None)
    if set(changes) != {"starred"}:
        doc["updatedAt"] = now()
    save(doc)
    log_activity(action, "document", doc["name"], doc_id)
    return 200, doc_view(doc), "Document updated"


def delete_document(req, doc_id):
    doc = get_entity(doc_id, "document")
    doc["deletedAt"] = now()
    save(doc)
    log_activity("trashed", "document", doc["name"], doc_id)
    return 200, doc_view(doc), "Document moved to Trash"


def restore_document(req, doc_id):
    doc = get_entity(doc_id, "document", deleted=True)
    message = "Document restored"
    if doc.get("folderId") and doc["folderId"] not in {f["id"] for f in of_type(scan_all(), "folder")}:
        doc["folderId"] = None
        message = "Document restored to My Files because its folder no longer exists"
    doc.pop("deletedAt")
    doc["updatedAt"] = now()
    save(doc)
    log_activity("restored", "document", doc["name"], doc_id)
    return 200, doc_view(doc), message


def copy_document(req, doc_id):
    source = get_entity(doc_id, "document")
    new_id, ext = str(uuid.uuid4()), source["extension"]
    key = f"documents/{new_id}.{ext}"
    version_id = copy_version(source["s3Key"], source["currentVersionId"], key)
    stamp = now()
    suffix = f".{ext}"
    name = source["name"]
    if name.lower().endswith(suffix):
        name = f"{name[:-len(suffix)][:135]} (copy){name[-len(suffix):]}"
    else:
        name = f"{name[:143]} (copy)"
    doc = {**source, "id": new_id, "name": name, "s3Key": key, "currentVersionId": version_id,
           "starred": False, "createdAt": stamp, "updatedAt": stamp,
           "versions": [version_entry(version_id, source["size"], source["fileName"], "Copied document")]}
    doc.pop("reminderSentKey", None)
    save(doc)
    log_activity("copied", "document", name, new_id)
    return 201, doc_view(doc), "Copy created"


def find_version(doc, version_id):
    for entry in doc["versions"]:
        if entry["versionId"] == version_id:
            return entry
    raise ApiError(404, "Version not found")


def download_document(req, doc_id):
    doc = get_entity(doc_id, "document", deleted=None)
    version_id = req["query"].get("versionId") or doc["currentVersionId"]
    entry = find_version(doc, version_id)
    ext = doc["extension"]
    inline = req["query"].get("disposition") == "inline" and ext in PREVIEWABLE
    file_name = doc["name"] if doc["name"].lower().endswith(f".{ext}") else f"{doc['name']}.{ext}"
    ascii_name = re.sub(r'[^A-Za-z0-9._ ()-]', "_", file_name)
    disposition = (f"{'inline' if inline else 'attachment'}; filename=\"{ascii_name}\"; "
                   f"filename*=UTF-8''{quote(file_name, safe='')}")
    content_type = FILE_TYPES[ext] + ("; charset=utf-8" if ext == "txt" else "")
    url = s3().generate_presigned_url(
        "get_object", ExpiresIn=DOWNLOAD_TTL,
        Params={"Bucket": bucket(), "Key": doc["s3Key"], "VersionId": entry["versionId"],
                "ResponseContentDisposition": disposition, "ResponseContentType": content_type})
    return 200, {"url": url, "fileName": file_name, "previewable": ext in PREVIEWABLE,
                 "expiresIn": DOWNLOAD_TTL}, "Download link created"


def list_versions(req, doc_id):
    doc = get_entity(doc_id, "document")
    total = len(doc["versions"])
    data = [{**entry, "number": number, "isCurrent": entry["versionId"] == doc["currentVersionId"]}
            for number, entry in enumerate(doc["versions"], 1)]
    return 200, data[::-1], f"{total} version(s)"


def version_upload_url(req, doc_id):
    doc = get_entity(doc_id, "document")
    reject_unknown(req["body"], ("fileName", "fileSize"))
    _, ext, size = file_info(req["body"])
    if ext != doc["extension"]:
        raise ApiError(400, f"A new version must also be a .{doc['extension']} file")
    data = {"documentId": doc_id, "objectKey": doc["s3Key"], **presign_put(doc["s3Key"], ext, size)}
    return 200, data, "Upload URL created"


def confirm_version(req, doc_id):
    doc = get_entity(doc_id, "document")
    reject_unknown(req["body"], ("fileName", "fileSize", "versionId", "note"))
    file_name, ext, declared = file_info(req["body"])
    if ext != doc["extension"]:
        raise ApiError(400, f"A new version must also be a .{doc['extension']} file")
    note = text(req["body"].get("note"), "note", 200)
    size, version_id = verify_object(doc["s3Key"], ext, req["body"].get("versionId"))
    if any(v["versionId"] == version_id for v in doc["versions"]):
        raise ApiError(409, "No new upload was found for this document")
    if size != declared:
        s3().delete_object(Bucket=bucket(), Key=doc["s3Key"], VersionId=version_id)
        raise ApiError(400, "Uploaded size does not match the selected file")
    doc["versions"].append(version_entry(version_id, size, file_name, note or "New version"))
    doc.update(currentVersionId=version_id, size=size, fileName=file_name, updatedAt=now())
    save(doc)
    log_activity("new version", "document", doc["name"], doc_id)
    return 201, doc_view(doc), "New version saved"


def restore_version(req, doc_id):
    doc = get_entity(doc_id, "document")
    reject_unknown(req["body"], ("versionId",))
    entry = find_version(doc, req["body"].get("versionId"))
    if entry["versionId"] == doc["currentVersionId"]:
        raise ApiError(409, "That version is already current")
    number = doc["versions"].index(entry) + 1
    version_id = copy_version(doc["s3Key"], entry["versionId"], doc["s3Key"])
    doc["versions"].append(version_entry(version_id, entry["size"], entry["fileName"],
                                         f"Restored from version {number}"))
    doc.update(currentVersionId=version_id, size=entry["size"], fileName=entry["fileName"], updatedAt=now())
    save(doc)
    log_activity("restored version", "document", doc["name"], doc_id)
    return 200, doc_view(doc), f"Version {number} restored as the current version"


# ---------------------------------------------------------------- trash
def list_trash(req):
    items = scan_all()
    return 200, {"documents": [doc_view(d) for d in newest(of_type(items, "document", True), "deletedAt")],
                 "folders": [entity_view(f) for f in newest(of_type(items, "folder", True), "deletedAt")]
                 }, "Trash loaded"


def permanent_delete(req, entity_id):
    valid_id(entity_id)
    item = table().get_item(Key={"id": entity_id}, ConsistentRead=True).get("Item")
    if not item or item.get("type") not in ("document", "folder") or not item.get("deletedAt"):
        raise ApiError(404, "Item not found in Trash")
    if item["type"] == "document":
        purge_object(item["s3Key"])  # storage first: metadata stays if this fails, so it can be retried
    table().delete_item(Key={"id": entity_id})
    log_activity("permanently deleted", item["type"], item["name"], entity_id)
    return 200, {"id": entity_id}, "Permanently deleted"


# ---------------------------------------------------------------- links and credential references
RECORDS = {
    "link": {"label": "Link", "title": "name",
             "fields": ("name", "url", "category", "description", "tags", "notes", "relatedDocumentId")},
    "credential_reference": {"label": "Credential reference", "title": "serviceName",
                             "fields": ("serviceName", "url", "username", "category", "notes")},
}


def record_values(kind, record):
    spec = RECORDS[kind]
    out = {"category": category_value(record.get("category")),
           "notes": text(record.get("notes"), "notes", 2000),
           "url": url_value(record.get("url"), required=kind == "link"),
           spec["title"]: name_value(record.get(spec["title"]), spec["title"])
           if kind == "link" else text(record.get("serviceName"), "serviceName", 150, required=True)}
    if kind == "link":
        out["description"] = text(record.get("description"), "description", 1000)
        out["tags"] = tags_value(record.get("tags"))
        related = record.get("relatedDocumentId") or None
        if related:
            valid_id(related)
        out["relatedDocumentId"] = related
    else:
        out["username"] = text(record.get("username"), "username", 150)
    return out


def list_records(kind):
    def handler(req):
        records = newest(of_type(scan_all(), kind))
        return 200, [entity_view(r) for r in records], "Loaded"
    return handler


def create_record(kind):
    def handler(req):
        reject_unknown(req["body"], RECORDS[kind]["fields"])
        values = record_values(kind, req["body"])
        if values.get("relatedDocumentId"):
            get_entity(values["relatedDocumentId"], "document")
        stamp = now()
        record = save({"id": str(uuid.uuid4()), "type": kind, **values, "createdAt": stamp, "updatedAt": stamp})
        log_activity("created", kind, values[RECORDS[kind]["title"]], record["id"])
        return 201, entity_view(record), f"{RECORDS[kind]['label']} saved"
    return handler


def update_record(kind):
    def handler(req, record_id):
        record = get_entity(record_id, kind)
        reject_unknown(req["body"], RECORDS[kind]["fields"])
        values = record_values(kind, {**record, **req["body"]})
        related = values.get("relatedDocumentId")
        if related and related != record.get("relatedDocumentId"):
            get_entity(related, "document")
        record.update(values, updatedAt=now())
        save(record)
        log_activity("updated", kind, record[RECORDS[kind]["title"]], record_id)
        return 200, entity_view(record), f"{RECORDS[kind]['label']} updated"
    return handler


def delete_record(kind):
    def handler(req, record_id):
        record = get_entity(record_id, kind)
        table().delete_item(Key={"id": record_id})
        log_activity("deleted", kind, record[RECORDS[kind]["title"]], record_id)
        return 200, {"id": record_id}, f"{RECORDS[kind]['label']} deleted"
    return handler


# ---------------------------------------------------------------- dashboard
def alerts(docs):
    views = [doc_view(d) for d in docs]
    return sorted((v for v in views if v["expiryStatus"] in ("expired", "expiring")),
                  key=lambda v: v["expiryDate"])


def dashboard(req):
    items = scan_all()
    if not any(i.get("isDefault") for i in items):
        ensure_default_folders()
        items = scan_all()
    docs = of_type(items, "document")
    due = alerts(docs)
    stored = sum(v["size"] for i in items if i.get("type") == "document" for v in i.get("versions", []))
    return 200, {
        "totalDocuments": len(docs),
        "totalFolders": len(of_type(items, "folder")),
        "expiringSoon": sum(d["expiryStatus"] == "expiring" for d in due),
        "expired": sum(d["expiryStatus"] == "expired" for d in due),
        "storageUsed": stored,
        "recentDocuments": [doc_view(d) for d in newest(docs)[:6]],
        "expiringDocuments": due[:6],
        "recentActivity": [entity_view(a) for a in newest(of_type(items, "activity"), "createdAt")[:8]],
    }, "Dashboard loaded"


def activity(req):
    records = newest(of_type(scan_all(), "activity"), "createdAt")[:50]
    return 200, [entity_view(a) for a in records], "Activity loaded"


def notifications(req):
    return 200, alerts(of_type(scan_all(), "document")), "Notifications loaded"


def health(req):
    ready = all(os.environ.get(k) for k in ("TABLE_NAME", "DOCUMENT_BUCKET"))
    return 200, {"status": "ok" if ready else "misconfigured", "time": now()}, "DocVault API"


# ---------------------------------------------------------------- routing
ID = r"/([^/]+)"
ROUTES = [(method, re.compile(f"^{pattern}$"), handler) for method, pattern, handler in [
    ("GET", "/health", health),
    ("GET", "/dashboard", dashboard),
    ("GET", "/folders", list_folders),
    ("POST", "/folders", create_folder),
    ("PATCH", f"/folders{ID}", update_folder),
    ("DELETE", f"/folders{ID}", delete_folder),
    ("POST", f"/folders{ID}/restore", restore_folder),
    ("GET", "/documents", list_documents),
    ("POST", "/documents/upload-url", upload_url),
    ("POST", "/documents/confirm-upload", confirm_upload),
    ("GET", f"/documents{ID}", get_document),
    ("PATCH", f"/documents{ID}", update_document),
    ("DELETE", f"/documents{ID}", delete_document),
    ("POST", f"/documents{ID}/restore", restore_document),
    ("POST", f"/documents{ID}/copy", copy_document),
    ("GET", f"/documents{ID}/download", download_document),
    ("GET", f"/documents{ID}/versions", list_versions),
    ("POST", f"/documents{ID}/versions/upload-url", version_upload_url),
    ("POST", f"/documents{ID}/versions/confirm", confirm_version),
    ("POST", f"/documents{ID}/versions/restore", restore_version),
    ("GET", "/trash", list_trash),
    ("DELETE", f"/trash{ID}", permanent_delete),
    ("GET", "/links", list_records("link")),
    ("POST", "/links", create_record("link")),
    ("PATCH", f"/links{ID}", update_record("link")),
    ("DELETE", f"/links{ID}", delete_record("link")),
    ("GET", "/credential-references", list_records("credential_reference")),
    ("POST", "/credential-references", create_record("credential_reference")),
    ("PATCH", f"/credential-references{ID}", update_record("credential_reference")),
    ("DELETE", f"/credential-references{ID}", delete_record("credential_reference")),
    ("GET", "/activity", activity),
    ("GET", "/notifications", notifications),
]]


def response(status, data=None, message=""):
    headers = {"Content-Type": "application/json", "Cache-Control": "no-store"}
    origin = os.environ.get("ALLOWED_ORIGIN")
    if origin:
        headers.update({"Access-Control-Allow-Origin": origin,
                        "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
                        "Access-Control-Allow-Headers": "Content-Type"})
    body = "" if status == 204 else json.dumps({"success": status < 400, "data": data, "message": message})
    return {"statusCode": status, "headers": headers, "body": body}


def parse_body(event):
    raw = event.get("body")
    if not raw:
        return {}
    try:
        if event.get("isBase64Encoded"):
            raw = base64.b64decode(raw).decode("utf-8")
        if len(raw) > 65536:
            raise ApiError(413, "Request body is too large")
        body = json.loads(raw)
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise ApiError(400, "Request body must be valid JSON")
    if not isinstance(body, dict):
        raise ApiError(400, "Request body must be a JSON object")
    return body


def lambda_handler(event, context):
    http = event.get("requestContext", {}).get("http", {})
    method = http.get("method", "GET")
    path = event.get("rawPath") or "/"
    stage = event.get("requestContext", {}).get("stage", "$default")
    if stage != "$default" and path.startswith(f"/{stage}/"):
        path = path[len(stage) + 1:]
    path = path.rstrip("/") or "/"
    if method == "OPTIONS":
        return response(204)
    try:
        path_exists = False
        for route_method, pattern, handler in ROUTES:
            match = pattern.match(path)
            if not match:
                continue
            path_exists = True
            if route_method == method:
                req = {"body": parse_body(event) if method in ("POST", "PATCH") else {},
                       "query": event.get("queryStringParameters") or {}}
                status, data, message = handler(req, *match.groups())
                return response(status, data, message)
        # literal routes such as /documents/upload-url also match /documents/{id}
        raise ApiError(405 if path_exists else 404, "Method not allowed" if path_exists else "Route not found")
    except ApiError as err:
        return response(err.status, None, err.message)
    except Exception as err:  # never log request bodies: they may hold personal data
        logger.exception("Unhandled %s on %s %s", type(err).__name__, method, path)
        return response(500, None, "Something went wrong on the server. Check CloudWatch logs.")

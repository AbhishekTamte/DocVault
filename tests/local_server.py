"""Run the LIVE code path locally, with moto standing in for AWS (development only).

    pip install -r tests/requirements.txt
    python tests/local_server.py
Then set DEMO_MODE=false and API_BASE_URL="http://localhost:3001" in frontend/js/config.js,
and serve the frontend on http://localhost:5500. Data is lost when you stop the server.
"""
import importlib.util
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

os.environ.update(TABLE_NAME="DocVaultData", DOCUMENT_BUCKET="docvault-local",
                  AWS_ACCESS_KEY_ID="testing", AWS_SECRET_ACCESS_KEY="testing",
                  AWS_DEFAULT_REGION="us-east-1", AWS_REGION="us-east-1")
os.environ.setdefault("ALLOWED_ORIGIN", "http://localhost:5500")

import boto3  # noqa: E402
from botocore.config import Config  # noqa: E402
from moto.server import ThreadedMotoServer  # noqa: E402

AWS = "http://127.0.0.1:5001"


def main():
    ThreadedMotoServer(port=5001, verbose=False).start()
    spec = importlib.util.spec_from_file_location(
        "api", Path(__file__).resolve().parents[1] / "backend/api/lambda_function.py")
    api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)

    dynamodb = boto3.resource("dynamodb", endpoint_url=AWS)
    dynamodb.create_table(TableName="DocVaultData", BillingMode="PAY_PER_REQUEST",
                          KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}],
                          AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}])
    client = boto3.client("s3", endpoint_url=AWS, config=Config(
        signature_version="s3v4", s3={"addressing_style": "path"},
        request_checksum_calculation="when_required"))
    client.create_bucket(Bucket="docvault-local")
    client.put_bucket_versioning(Bucket="docvault-local", VersioningConfiguration={"Status": "Enabled"})
    cors = json.loads((Path(__file__).resolve().parents[1] / "aws/s3-cors.json").read_text())
    cors["CORSRules"][0]["AllowedOrigins"] = [os.environ["ALLOWED_ORIGIN"]]
    client.put_bucket_cors(Bucket="docvault-local", CORSConfiguration=cors)
    api._table, api._s3 = dynamodb.Table("DocVaultData"), client

    class Handler(BaseHTTPRequestHandler):
        def handle_any(self):
            url = urlsplit(self.path)
            length = int(self.headers.get("Content-Length") or 0)
            result = api.lambda_handler({
                "rawPath": url.path, "queryStringParameters": dict(parse_qsl(url.query)),
                "requestContext": {"http": {"method": self.command}},
                "body": self.rfile.read(length).decode() if length else None}, None)
            body = result["body"].encode()
            self.send_response(result["statusCode"])
            for key, value in result["headers"].items():
                self.send_header(key, value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        do_GET = do_POST = do_PATCH = do_DELETE = do_OPTIONS = handle_any

    print("DocVault local API on http://localhost:3001 (mock AWS, not real AWS)")
    ThreadingHTTPServer(("127.0.0.1", 3001), Handler).serve_forever()


if __name__ == "__main__":
    main()

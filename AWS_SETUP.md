# AWS setup (manual)

Pick **one region** and create everything there. Replace `<REGION>`, `<ACCOUNT_ID>` and
`<DOCUMENT_BUCKET>` wherever they appear. Services may incur charges; set a budget alert first.

## Quick start: about one hour
| Step | Task | Minutes |
|---|---|---|
| 1 | S3 bucket | 8 |
| 2 | DynamoDB table and SNS topic | 7 |
| 3 | API Lambda and IAM policy | 12 |
| 4 | HTTP API | 10 |
| 5 | Frontend configuration | 5 |
| 6 | Reminder Lambda and schedule | 10 |
| 7 | Test | 8 |

## 1. Document bucket
1. S3 → Create bucket (general purpose), a unique name such as `docvault-documents-yourname`.
2. Keep **Block all public access ON** and default encryption (SSE-S3).
3. Enable **Bucket Versioning**. Uploads fail with a clear error if it is off.
4. Permissions → CORS → paste the array inside `CORSRules` from `aws/s3-cors.json`
   (the S3 console expects just the `[ ... ]` array). Set `AllowedOrigins` to your frontend origin.

## 2. Table and topic
1. DynamoDB → Create table: name `DocVaultData`, partition key `id` (String), on-demand capacity.
2. SNS → Topics → Create **Standard** topic `DocVaultReminders`. Copy its ARN.
3. Create an **Email** subscription and click the confirmation link in your inbox.

## 3. API Lambda
1. Lambda → Create function `DocVault-API`, runtime **Python 3.12**, "create a new role with basic permissions".
2. Code → Upload from → .zip file → `DocVault-API-Lambda.zip`. Handler stays `lambda_function.lambda_handler`.
3. Configuration → General: memory 256 MB, timeout 29 seconds.
4. Environment variables: `TABLE_NAME=DocVaultData`, `DOCUMENT_BUCKET=<DOCUMENT_BUCKET>`,
   `ALLOWED_ORIGIN=http://localhost:5500`. (`AWS_REGION` is set by Lambda.)
5. Configuration → Permissions → open the role → Add permissions → Create inline policy → JSON →
   paste `aws/iam-api-policy.json` with placeholders replaced.

## 4. API Gateway
1. API Gateway → Create API → **HTTP API** → add a Lambda integration to `DocVault-API`
   (payload format **2.0**).
2. Routes: create the single route `$default` attached to that integration.
3. Stage: `$default` with auto-deploy.
4. CORS: origin `http://localhost:5500`; methods GET, POST, PATCH, DELETE, OPTIONS;
   header `content-type` (see `aws/api-cors.json`).
5. Recommended: stage throttling, rate 10 and burst 20, to limit abuse of the open API.
6. Copy the **Invoke URL** and open `<Invoke URL>/health`. Expect `"status": "ok"`.

## 5. Frontend
Edit `frontend/js/config.js`:

    API_BASE_URL: "https://xxxxxxxxxx.execute-api.<REGION>.amazonaws.com",
    DEMO_MODE: false,

**Recommended (private to you):**

    python -m http.server 5500 -d frontend

**Optional S3 static website:** create a *second* bucket for the frontend only, enable static website
hosting with `index.html`, upload the contents of `frontend/`, disable Block Public Access **on that
bucket only**, and add this bucket policy:

    {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":"*",
     "Action":"s3:GetObject","Resource":"arn:aws:s3:::<FRONTEND_BUCKET>/*"}]}

Then use the website endpoint origin shown in the console (no trailing slash) in **all three** places:
`ALLOWED_ORIGIN`, API Gateway CORS and the document bucket CORS.

> Publishing the site publishes your API address. CORS only restricts browsers; it is not access
> control. Use dummy data and delete the resources after assessment.

## 6. Reminder Lambda
1. Create `DocVault-Reminder` (Python 3.12), upload `DocVault-Reminder-Lambda.zip`, timeout 60 seconds.
2. Environment: `TABLE_NAME=DocVaultData`, `SNS_TOPIC_ARN=<topic ARN>`.
3. Attach `aws/iam-reminder-policy.json` as an inline policy.
4. EventBridge → Scheduler → Create schedule: recurring, cron `0 9 * * ? *`, your time zone
   (for India, `Asia/Kolkata`), flexible window off, target **AWS Lambda Invoke** → `DocVault-Reminder`,
   and let the console create the execution role.
5. Test: upload a document expiring in 5 days with a 7-day reminder, then run the function with the
   event `{}`. Expect `"sent": 1` and an email. A second run returns `"sent": 0`.

## 7. Smoke test
- [ ] `/health` returns ok and the dashboard shows 9 default folders
- [ ] Upload, preview and download a dummy PDF
- [ ] Upload a new version, then restore version 1
- [ ] Move to Trash, restore, then delete forever (check the object versions are gone in S3)
- [ ] Reminder email received

## Troubleshooting
| Symptom | Check |
|---|---|
| "Cannot reach the API" | `API_BASE_URL`; API CORS origin exactly matches the browser address |
| "Upload failed ... CORS" | Document bucket CORS; new buckets can need a few minutes |
| "versioning is not enabled" | Step 1.3 |
| HTTP 500 | CloudWatch → `/aws/lambda/DocVault-API` (usually IAM placeholders or environment variables) |
| Page opened as `127.0.0.1` | Use `http://localhost:5500`, which is the allowed origin |

## Cleanup
1. Delete the EventBridge schedule and its role.
2. Delete the HTTP API.
3. Delete both Lambda functions, their IAM roles and CloudWatch log groups.
4. S3: **Empty** then delete the document bucket (Empty removes all versions), and the frontend bucket if used.
5. Delete the DynamoDB table.
6. Delete the SNS subscription and topic.

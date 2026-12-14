# Project overview

## Aim
To build a serverless personal document vault on AWS using Python.

## Objectives
- Store documents privately in Amazon S3 with direct, short-lived presigned transfers
- Organise them with metadata, nested folders, search and filters
- Preserve history with S3 versioning
- Track expiry dates and send scheduled reminders
- Apply least-privilege IAM and input validation

## Problem statement
Certificates, bills, warranties and identity documents are scattered across devices and email.
People lose track of them and miss renewal dates. DocVault keeps them in one organised place and
warns before they expire.

## AWS services
| Service | Role |
|---|---|
| S3 | Private, versioned file storage (optionally hosts the frontend in a separate bucket) |
| Lambda | `DocVault-API` handles all requests; `DocVault-Reminder` checks expiry daily |
| API Gateway (HTTP API) | Public HTTPS endpoint and CORS |
| DynamoDB | One table, `DocVaultData`, keyed by `id`, holding all entity types |
| SNS | Email reminders |
| EventBridge | Daily schedule |
| IAM | Separate least-privilege role per function |
| CloudWatch | Logs and error metrics |

## Architecture
    Browser ──HTTPS──> API Gateway ──> Lambda (API) ──> DynamoDB
       │                                    └─────────> S3 (presign, verify, copy, delete)
       └──────── presigned PUT / GET ──────────────────> S3 (private, versioned)

    EventBridge (daily) ──> Lambda (Reminder) ──> DynamoDB ──> SNS ──> email

## Design decisions
- Folders are `parentId` links in DynamoDB, so moving and renaming never touch S3.
- Object keys are `documents/<uuid>.<ext>`; new versions reuse the key.
- Restoring a version copies it into a new current version, so nothing is lost.
- A reminder marker (`expiryDate|reminderDays`) prevents repeat emails and is cleared when either changes.
- Only empty folders can be deleted; default folders cannot.

## Testing checklist
- [x] Automated: routing, validation, CORS, uploads, downloads, versions, trash, folders, expiry, reminders
- [x] Browser: demo mode and live code path against a mock AWS; overflow checks at 820 px and 390 px
- [ ] Real AWS deployment (use the smoke test in AWS_SETUP.md)

## Known limitations
- No authentication or per-user separation. **Do not store real or sensitive data.**
- File contents are not inspected: type is checked by extension and content type, with no malware scan.
- An upload that reaches S3 but is never confirmed stays there unlisted; remove it manually.
- DynamoDB scans read the whole table; suitable for small data sets only.
- No multi-item transactions; simultaneous edits are last-write-wins.
- No recursive folder delete; one file per upload; DOCX and XLSX cannot be previewed.
- Reminders run once a day, use UTC dates and are not sent after expiry.
- Secrets typed into free-text fields cannot be detected.
- Demo mode is an approximation: looser validation, and browser storage of a few MB. Larger changes
  last only until the page is reloaded.

## Future improvements
Amazon Cognito sign-in with a JWT authorizer and per-user data, CloudFront with HTTPS for the
frontend, DynamoDB indexes, malware scanning, and cleanup of unconfirmed uploads.

# API documentation

Base URL: your HTTP API invoke URL. JSON in and out. **No authentication.**

Every response: `{"success": bool, "data": any, "message": string}` (preflight returns 204, no body).

Status codes: 200, 201, 400 invalid input, 404 not found, 405 wrong method, 409 rule conflict,
413 too large, 500 server error, 502 storage deletion incomplete. Unknown body fields are rejected.

## Endpoints
| Method and path | Body / query | Returns in `data` |
|---|---|---|
| GET /health | | status, time |
| GET /dashboard | | totalDocuments, totalFolders, expiringSoon, expired, storageUsed, recentDocuments, expiringDocuments, recentActivity |
| GET /folders | | folder[] (creates the default folders on first use) |
| POST /folders | name, parentId?, color? | folder (201) |
| PATCH /folders/{id} | name?, parentId?, color? | folder |
| DELETE /folders/{id} | | folder; 409 if not empty or default |
| POST /folders/{id}/restore | | folder |
| GET /documents | | document[] (not trashed) |
| GET /documents/{id} | | document |
| POST /documents/upload-url | fileName, fileSize | documentId, objectKey, uploadUrl, headers, expiresIn |
| POST /documents/confirm-upload | documentId, objectKey, fileName, fileSize, versionId?, metadata | document (201) |
| PATCH /documents/{id} | metadata | document |
| DELETE /documents/{id} | | document (moved to Trash) |
| POST /documents/{id}/restore | | document |
| POST /documents/{id}/copy | | document (201) |
| GET /documents/{id}/download | ?versionId=&disposition=inline | url, fileName, previewable, expiresIn |
| GET /documents/{id}/versions | | {versionId, number, isCurrent, size, fileName, note, createdAt}[] newest first |
| POST /documents/{id}/versions/upload-url | fileName, fileSize | same as upload-url |
| POST /documents/{id}/versions/confirm | fileName, fileSize, versionId?, note? | document (201) |
| POST /documents/{id}/versions/restore | versionId | document |
| GET /trash | | {documents, folders} |
| DELETE /trash/{id} | | {id}; permanent |
| GET /links | | link[] |
| POST /links | name, url, category?, description?, tags?, notes?, relatedDocumentId? | link (201) |
| PATCH /links/{id} | any link field | link |
| DELETE /links/{id} | | {id} |
| GET /credential-references | | reference[] |
| POST /credential-references | serviceName, url?, username?, category?, notes? | reference (201) |
| PATCH /credential-references/{id} | any reference field | reference |
| DELETE /credential-references/{id} | | {id} |
| GET /activity | | activity[] (latest 50) |
| GET /notifications | | expired and expiring documents |

## Document metadata
`name`, `description`, `category` (Education, Identity, Finance, Medical, Warranty, Insurance,
Employment, Personal, Other), `folderId` (null = root), `documentNumber`, `issuer`, `validFrom` and
`expiryDate` (`YYYY-MM-DD` or ""), `noExpiry`, `websiteUrl` (http/https), `tags` (max 20), `notes`,
`reminderDays` (1, 7, 15, 30 or null), `starred`.

Returned documents add: `id`, `fileName`, `extension`, `mimeType`, `size`, `currentVersionId`,
`versionCount`, `createdAt`, `updatedAt`, `deletedAt` (Trash only), `expiryStatus`
(`valid`, `expiring` within 30 days, `expired`, `none`) and `daysToExpiry`. Dates are compared in UTC.

## Upload flow
1. `POST /documents/upload-url` (URL valid 5 minutes; signs the content type and exact length).
2. `PUT` the file to `uploadUrl` with the returned headers.
3. `POST /documents/confirm-upload`. The backend checks existence, size, type and versioning, then
   saves the metadata.

## Example
    curl -X POST "$API/folders" -H "Content-Type: application/json" -d '{"name":"Projects"}'

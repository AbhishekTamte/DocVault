# DocVault — Smart Personal Document Vault

A lightweight personal document manager built with vanilla HTML/CSS/JavaScript and Python AWS Lambda.

> **Academic prototype. There is no authentication.** Anyone who knows the API address can read,
> change and delete everything. Use dummy, non-sensitive documents only. It is not a password manager.

## Features
- Dashboard with live totals, quick upload, folders, recent and expiring documents, activity
- Direct-to-S3 uploads with presigned URLs, progress bar and server-side verification (10 MB limit)
- Nested folders, breadcrumbs, cycle prevention, list and grid views
- Preview, download, rename, edit, move, copy, star, bulk move/trash, properties panel
- S3 version history, version download and non-destructive restore
- Trash, restore, permanent delete of every S3 version
- Search, filters, sorting, expiry status and notifications, daily SNS reminders
- Useful links and password-free credential references
- Demo mode that needs no AWS account

## Run the demo (2 minutes)
    python -m http.server 5500 -d frontend
Open http://localhost:5500. `DEMO_MODE` is `true` in `frontend/js/config.js`.
Opening `index.html` directly from disk will not work, because the app uses JavaScript modules.

## Tests
    pip install -r tests/requirements.txt
    python -m unittest discover -s tests
The tests use moto, an in-memory imitation of AWS. No AWS account or charges are involved.
`python tests/local_server.py` runs the live-mode code path locally (see the file header).

## Layout
    frontend/   static web app (configure js/config.js; js/demo.js is demo mode only)
    backend/    api/ and reminders/ Lambdas, each a single deployable file
    aws/        IAM, CORS, table and environment templates
    tests/      unit tests and local development server

See [AWS_SETUP.md](AWS_SETUP.md), [API_DOCUMENTATION.md](API_DOCUMENTATION.md) and
[PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md).

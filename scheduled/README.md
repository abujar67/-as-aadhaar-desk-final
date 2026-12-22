# Cloudflare Scheduled Jobs — deployment checklist

This is a **separate Cloudflare Worker**, not a Pages Function. Committing this directory does not enable its schedules.

## Required bindings and secrets

- D1 database binding: `DB` — bind the **same existing D1** used by the Pages app.
- Secrets: `DATA_ENCRYPTION_KEY` (must match the Pages app), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_GROUP_CHAT_ID`, and `TELEGRAM_PERSONAL_CHAT_ID` (for the 2:30 AM backup-completion alert).
- Google Drive OAuth variables/secrets: `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`; the existing D1 Drive OAuth refresh-token row must remain connected. These are used for BGL slip retrieval and D1 backup uploads. D1 backup JSON files are saved in the Google Drive folder `A.S. Aadhaar Desk D1 Backups` (folder ID is configured in the Worker source).
- `TELEGRAM_PERSONAL_CHAT_ID` is required by this Worker only for the backup-completion alert. Normal personal activity alerts continue to be sent by the Pages app.

## Cron schedules (UTC)

- `30 15 * * *` = 9:00 PM India time: daily report to **A.S. Aadhaar Desk Telegram group**, with available BGL slip photos.
- `0 21 * * *` = 2:30 AM India time: daily D1 backup. Backup completion alert goes to the personal Telegram chat.

Deploy the complete, self-contained `scheduled/worker.js` file as the Worker entry point (it has no relative module imports) with both schedules above. The backup includes `app_records`, the Sheets outbox, audit/session data, authentication credentials and login-attempt tables, Drive OAuth token metadata, BGL upload metadata, migration state, and scheduled-job deduplication state when those tables exist. Configure secrets in Cloudflare; never commit them. Do not disable old Apps Script triggers until the new Worker has passed tests.

## Acceptance checks

1. Run the Pages Telegram test and confirm separate test messages arrive in the personal chat and the group.
2. Trigger a safe daily-report test and confirm the group receives the report text and BGL slip photos.
3. Run a backup and verify the Google Drive folder contains the dated JSON file and its JSON contains `app_records`.
4. Verify a restore only against an **isolated test D1 database**.
5. Confirm scheduled executions and no duplicate reports before disabling old triggers.

## Important limits

- This is a D1 database backup stored as a JSON file in Google Drive. BGL slip files remain in Google Drive as separate files; they are not embedded in the D1 backup JSON.
- If Google Drive retrieval or an individual photo send fails, the daily text report still goes to the group and a warning is sent where possible.
- Telegram delivery is best-effort and must not block app operations.
- Inspect Cloudflare Worker logs if a cron invocation fails.

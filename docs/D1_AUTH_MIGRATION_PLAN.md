# D1 Primary Migration — Approved Target Architecture

## Decision
The user has approved moving A.S Aadhaar Desk to a fully D1-based runtime because the Apps Script quota is exhausted. This supersedes earlier instructions to keep Sheets as the live source of truth.

- Cloudflare Pages Functions + D1 will be the only operational API and database.
- Apps Script and Google Sheets are legacy recovery/backup references only; no new runtime dependency or feature work may be added there.
- Production remains unchanged until the complete D1 API, authentication, data compatibility, and regression checks pass.
- No business records may be deleted or rewritten as part of this migration without a separate explicit approval.

## Existing verified groundwork
- `migrations/0002_d1_primary_store.sql` creates `app_records`, `app_sessions`, `app_login_attempts`, `app_audit_log`, and migration state.
- `migrations/0003_d1_auth_credentials.sql` adds server-only PIN credential verifiers and PIN lookup digests.
- `functions/api/app-api.js` currently forwards requests to Apps Script. It is not D1-native and must be replaced before cutover.
- `functions/api/d1-write.js` and `migration-read.js` are migration/bridge utilities, not the final application API.
- Existing D1 data has previously passed decryption and role-scope checks. Historical BGL `slipData` is not currently stored in D1.
- Existing app frontend expects a legacy action/data contract; porting must preserve its business behavior rather than replacing it with a generic CRUD interface.

## Authentication requirements
1. Admin and every Staff member use exactly four numeric PIN digits (`0000`–`9999`); leading zeroes are significant.
2. Login screen contains one masked PIN field and one Login button only. No role selector, Staff ID, or mobile number.
3. Server resolves the unique active account and role from the PIN. The browser cannot submit role, identity, or branch scope.
4. Every active Admin/Staff PIN is unique. Duplicate, missing, inactive, or ambiguous credentials fail closed.
5. Store only a server-keyed lookup digest and salted PBKDF2-SHA-256 verifier. Never store/log plaintext PINs or expose credentials to browser code.
6. Enforce strict server-side throttling and generic login failures. Store only hashes of opaque session tokens in D1; validate and revoke sessions server-side.
7. Admin can assign/reset Staff PINs inside the Admin Panel. Never request PINs in chat.

## D1-native runtime scope
- Replace the Apps Script proxy in `/api/app-api` with Cloudflare Functions that validate D1 sessions and implement the existing actions.
- Port reads, writes, reports, attendance, staff/agent management, payments, salary, investments, weekly fund/closing, and audit/login activity behavior to D1.
- Preserve Admin/Staff authorization, branch-level data isolation, existing approved directory visibility, and Admin-only financial collection restrictions.
- Preserve the existing successful Agent payment → Payment history behavior without duplicate records or manual refresh.
- Preserve Associate rates: Pranab ₹230, Munna ₹200, all others ₹250.
- Preserve the existing A4 portrait Work Ledger output and its approved columns/branding.
- Record successful and failed login activity (staff identity, registered mobile, timestamp, available device/browser details), never PINs.

## BGL slipData and legacy records
- Do not blindly place base64 slip images into D1.
- Inspect the actual BGL `slipData` shape and existing links before choosing storage. Prefer Cloudflare R2 only if the bucket is configured and tested; otherwise retain a safe migration/legacy retrieval plan that does not require Apps Script at runtime.
- Preserve all existing BGL records and attachments during transition.
- Preserve the verified original 1,293 entries and separately identify the additional 29 test records. Do not delete any records without exact ID comparison and separate user approval.

## Implementation sequence
1. Confirm all current D1 schemas, bindings, secrets, collection formats, and frontend action contracts.
2. Implement server-side PIN enrollment, PIN-only login, rate limiting, D1 sessions, logout, and Admin PIN reset.
3. Replace the Apps Script proxy with authenticated D1-native action handlers; port actions in compatible modules.
4. Move frontend API/session/data loading to the D1 contract; remove Apps Script sync timers and runtime references. Do not store PINs or session tokens in localStorage.
5. Resolve BGL slip storage and verify all old attachments remain accessible.
6. Add automated tests for authentication, session expiry/revocation, malformed requests, duplicate PINs, role permissions, branch scope, and each action's data contract.
7. Run read-only record-count and record-ID comparisons, verify backups, and test on a preview deployment.
8. Only after all gates pass, ask the user to approve production cutover. Never silently deploy or delete legacy data.

## Explicit non-goals
- No Apps Script runtime, Apps Script sessions, Apps Script quota dependency, or new Sheets write-through.
- No browser-side direct D1 access or exposure of Cloudflare secrets.
- No destructive data cleanup or automatic replacement of production data.
- No production deployment before successful preview validation and explicit cutover approval.

## Current status (feature branch only)
- D1 schema groundwork exists for encrypted records, sessions, audit logs, credentials, and login throttling.
- Added `functions/api/auth.js` with D1 PIN login, hashed D1 sessions, session introspection/logout, one-time Admin bootstrap, Admin-only Staff PIN reset, PBKDF2-SHA-256 PIN verification, HMAC PIN lookup, and IP-based attempt throttling.
- Updated `functions/api/db-status.js` to report the authentication tables.
- Authentication endpoint is not yet wired into the frontend or the legacy application API. It has not been deployed or runtime-tested against the production D1 binding.
- The live `functions/api/app-api.js` still forwards to Apps Script. The app is not yet D1-only and must not be considered restored.
- Before preview testing, configure and verify `AUTH_LOOKUP_SECRET`, `ADMIN_BOOTSTRAP_SECRET` (one-time), `ADMIN_MOBILE_NUMBER`, `DATA_ENCRYPTION_KEY`, and the D1 binding. Remove the bootstrap secret immediately after the first Admin PIN is configured.
- Next implementation step: shared D1 session/authorization module and D1-native collection API; then migrate the frontend away from Apps Script. A D1 Primary flag alone is not a valid cutover.
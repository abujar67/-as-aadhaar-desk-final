# D1 Authentication Migration — Staged Implementation Plan

## Status
Implementation in progress on the feature branch only. Production behavior, Apps Script authentication, existing D1 records, and Cloudflare deployment remain unchanged.

## Existing behavior confirmed from main
- `/api/app-api` forwards every allowed action to Apps Script.
- Admin login currently validates mobile number + PIN against Apps Script Script Properties; the target design replaces this with server-resolved PIN-only login for every role.
- Staff records already carry a PIN field in the Sheets-backed dataset, but the current server login ignores it and validates Staff ID + mobile number instead. The public staff data response strips the PIN.
- Apps Script creates sessions in ScriptCache and subsequent Apps Script actions validate those sessions.
- D1 already has `app_records`, `app_sessions`, `app_login_attempts`, and `app_audit_log`.
- Staff credentials are intentionally stripped from D1 records.
- BGL `slipData` remains in Google Sheets and must not be moved into D1.

## Required architecture before enabling D1 login
A D1-issued session cannot simply replace the Apps Script ScriptCache session: current application actions still execute in Apps Script and would reject a D1-only token. Therefore the migration must move session validation and protected API routing together, or provide a short-lived, authenticated server-to-server session bridge. Do not issue D1-only sessions while leaving protected actions routed to Apps Script.

## Implementation stages
1. **Authentication primitives (Cloudflare Worker/Pages Functions)**
   - Verify D1 binding and required secrets exist.
   - Use Web Crypto PBKDF2-SHA-256 with a unique random salt and a suitably high iteration count for Admin and Staff PIN verifiers.
   - Never store or log the plaintext PIN.
   - Use constant-time verifier comparison.
   - Hash opaque session tokens before storing them in `app_sessions`; return the raw token only once.
   - Enforce expiry, revoke expired sessions, and rate-limit by a keyed hash of the normalized mobile number.
   - Record success/failure audit events without PINs, passwords, raw session tokens, or customer payloads.

2. **One-time Admin enrollment**
   - Require the existing Admin mobile + PIN to be validated by the current trusted Apps Script login service before enrollment.
   - Enrollment endpoint must be server-to-server authenticated and idempotent; never expose `MIGRATION_SECRET` or `DATA_ENCRYPTION_KEY` to the browser.
   - Derive and store only a salted PIN verifier in a dedicated D1 auth table.
   - Do not ask the user to send the PIN in chat.
   - Keep the existing Apps Script verifier as rollback until cutover is explicitly approved.

3. **Staff authentication**
   - **Staff login is PIN-only:** the staff member enters one PIN; no Staff ID, mobile number, or other identifier is requested.
   - Each active staff member must have a unique PIN. If a PIN matches zero or multiple active staff accounts, reject login and ask Admin to resolve the PIN assignment; never choose an arbitrary account.
   - Validate the PIN against a dedicated D1 authentication table, then load the linked active staff profile from D1 to derive role and bank/branch scope. Never accept role, staff ID, or scope from the browser.
   - Store only a salted PIN verifier plus a server-keyed lookup digest needed to locate the account; never store plaintext PINs in D1, browser storage, logs, or audit events.
   - Apply rate limiting by client/network and keyed PIN digest; avoid revealing whether a PIN belongs to an account.
   - Staff PIN enrollment/reset is Admin-only. Existing Sheets PINs may be used only during a controlled one-time enrollment; they must not be copied into public staff records or returned to the browser.
   - Fail closed if a PIN is missing, duplicated, stale, or linked to an inactive staff account.
   - Staff and Agent directory visibility must remain as currently approved; do not narrow it as part of this change.

4. **Session and API compatibility**
   - Update the API gateway and all protected actions as one coordinated change.
   - Validate D1 sessions server-side on every protected request.
   - Preserve Admin/Staff role checks and branch filtering.
   - Do not let the browser choose its role or scope.
   - Ensure logout revokes the D1 session.
   - Ensure session refresh/expiry behavior is consistent across the app.

5. **Data response compatibility**
   - Return the same safe data shape expected by the current frontend.
   - Keep Admin-only financial collections hidden from Staff.
   - Preserve Staff branch-wide historical data visibility.
   - Keep BGL `slipData` on the existing Sheets-backed path; do not include it in D1 responses.
   - Avoid merging stale local records over authoritative server data during login.

6. **Tests and cutover gates**
   - Unit tests: valid/invalid Admin PIN, enrollment replay, throttling, expired/revoked session, malformed input.
   - Role tests: Staff cannot read Admin-only collections; Staff cannot cross branch scope; Admin can read authorized records.
   - Compatibility tests: all app actions, logout, reload, and multi-device sessions.
   - Data checks: compare collection counts and record IDs; preserve the verified original 1,293 entries and identify the extra 29 entries before any cleanup.
   - Verify BGL slips still load from Sheets.
   - Production cutover is prohibited until all tests pass and the user explicitly approves it.

## Non-goals / safety constraints
- Do not switch D1 Primary as part of this planning commit.
- Do not delete, rewrite, or import any business records.
- Do not modify the live Apps Script deployment.
- Do not change staff directory visibility.
- Do not store PINs/passwords in `app_records` or browser storage.
- Do not remove Google Sheets rollback until the user explicitly approves a later cutover.


## User-approved login behavior update
- Staff authentication must become PIN-only: entering the unique Staff PIN is the only staff login input.
- Admin authentication also becomes PIN-only; Admin and Staff both use exactly four numeric digits.
- The login screen has one masked PIN field only. It accepts digits only and stops at four digits; there is no role selector, Staff ID, or mobile field. The server resolves the matching account and opens the correct role-specific page.
- This is an authentication change, not merely a visual form change. The API must identify the staff account server-side from the PIN and create the normal role-scoped session.
- Do not deploy the PIN-only UI before server-side PIN validation, uniqueness checks, rate limiting, and session compatibility are complete.


## Staff PIN format
- Staff PINs are exactly 4 numeric digits (`0000`–`9999`); leading zeroes are significant and must be preserved as strings.
- Each active staff member must have a different 4-digit PIN. Enforce uniqueness server-side during Admin assignment/reset and reject duplicate PINs.
- Because 4-digit PINs have limited entropy and are the only login factor, enforce strict server-side throttling/temporary lockout and generic failure messages. Never store or log plaintext PINs.


## Implementation progress
- Added `migrations/0003_d1_auth_credentials.sql` as an additive schema migration for server-only Admin/Staff credentials and login throttling.
- The schema stores a server-keyed PIN lookup digest plus a salted PBKDF2 verifier; it does not store plaintext PINs.
- Required format: Admin and Staff PINs are exactly 4 numeric digits (`0000`–`9999`), unique across all active accounts. Leading zeroes are preserved as strings.
- This is schema groundwork only. No login route, frontend login form, Apps Script behavior, existing D1 records, or production deployment has been changed yet.
- Do not apply this migration to production until the remaining D1 authentication/session/API work and tests are complete.


## Login screen design requirements
- Redesign the login screen in a premium navy-blue and white banking style, retaining the A.S Aadhaar Desk brand mark.
- Show one centered PIN entry area with four masked positions, clear focus/filled states, and a prominent Login button.
- Keep support/help details visually secondary; remove the role picker and identity/mobile inputs from the login form.
- The frontend must submit only the four-digit PIN. It must not infer or send the role/account identity.
- Do not expose this screen until the PIN-only backend, account uniqueness, throttling, session validation, and Admin PIN assignment/reset flow are complete.

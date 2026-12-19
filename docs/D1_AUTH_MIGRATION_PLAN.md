# D1 Authentication Migration — Staged Implementation Plan

## Status
Planning branch only. This document does not change production behavior, Apps Script authentication, D1 records, or Cloudflare deployment.

## Existing behavior confirmed from main
- `/api/app-api` forwards every allowed action to Apps Script.
- Admin login validates the mobile number and PIN against Apps Script Script Properties.
- Staff login validates Staff ID + mobile number against the staff list loaded from Google Sheets; Staff does not use a PIN.
- Apps Script creates sessions in ScriptCache and subsequent Apps Script actions validate those sessions.
- D1 already has `app_records`, `app_sessions`, `app_login_attempts`, and `app_audit_log`.
- Staff credentials are intentionally stripped from D1 records.
- BGL `slipData` remains in Google Sheets and must not be moved into D1.

## Required architecture before enabling D1 login
A D1-issued session cannot simply replace the Apps Script ScriptCache session: current application actions still execute in Apps Script and would reject a D1-only token. Therefore the migration must move session validation and protected API routing together, or provide a short-lived, authenticated server-to-server session bridge. Do not issue D1-only sessions while leaving protected actions routed to Apps Script.

## Implementation stages
1. **Authentication primitives (Cloudflare Worker/Pages Functions)**
   - Verify D1 binding and required secrets exist.
   - Use Web Crypto PBKDF2-SHA-256 with a unique random salt and a suitably high iteration count for the Admin PIN verifier.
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
   - Keep Staff ID + mobile number; no PIN reset or PIN storage.
   - Validate against the current active staff record in D1, including normalized Staff ID, normalized mobile, active status, role, and bank/branch scope.
   - Fail closed if staff data is missing, stale, ambiguous, or duplicated.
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

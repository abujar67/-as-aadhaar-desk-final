# Google Apps Script shared-data setup

1. Replace the current Apps Script `Code.gs` with this directory's `Code.gs` and save.
2. Run `initializeStorage` once in the Apps Script editor and approve the spreadsheet permissions.
3. Deploy as a Web app, executing as **Me**, with access set to **Anyone**. The app checks each staff mobile number and PIN in `doPost`; direct `doGet` requests do not return data.
4. Update the existing Web app deployment to a **New version**. Keep the same `/exec` URL used in `www/script.js`.
5. Publish the website changes. Staff can then open the app on their phones and sign in with their existing mobile number and PIN.

No Google OAuth client ID, email allowlist, or external-request permission is required for this version. Existing `AS_AADHAAR_DESK_DATA` Script Property data is migrated to a private spreadsheet on first access. Keep that spreadsheet private.

The app's data model is shared: an active staff login receives the shared desk records. Staff PINs are not returned to the browser. The existing admin panel still uses the app's client-side Admin PIN, so it is not a server-enforced admin permission boundary.

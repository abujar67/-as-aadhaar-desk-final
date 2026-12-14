# Google Apps Script shared-data setup

1. Replace the current Apps Script `Code.gs` with this directory's `Code.gs` and save.
2. In **Project Settings → Script properties**, add `AS_AADHAAR_DESK_ADMIN_PIN` with the exact Admin PIN used to open this app's Admin panel.
3. Run `initializeStorage` once in the Apps Script editor and approve the spreadsheet permissions.
4. Deploy as a Web app, executing as **Me**, with access set to **Anyone**. The app checks staff mobile/PIN on login and checks the Admin PIN before allowing Admin Sync; direct `doGet` requests do not return data.
5. Update the existing Web app deployment to a **New version**. Keep the same `/exec` URL used in `www/script.js`.
6. Publish the website changes. Open Admin on the PC, choose **Sync Staff & Desk Data**, then staff can log in on their phones with their mobile numbers and PINs.

No Google OAuth client ID, email allowlist, or external-request permission is required for this version. Existing `AS_AADHAAR_DESK_DATA` Script Property data is migrated to a private spreadsheet on first access. Keep that spreadsheet private.

The app's data model is shared: an active staff login receives the shared desk records. Staff PINs are not returned to the browser. The Admin PIN is checked server-side for the Admin Sync action. Other existing admin-panel actions remain client-side and are not independently authorized by the server.

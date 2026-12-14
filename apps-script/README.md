# Google Apps Script shared-data setup

1. Replace the current Apps Script `Code.gs` with `apps-script/Code.gs` and save.
2. In **Project Settings → Script properties**, add:
   - `AS_AADHAAR_DESK_GOOGLE_CLIENT_ID`: the OAuth 2.0 Web client ID.
   - `AS_AADHAAR_DESK_ALLOWED_EMAILS`: comma-separated Google account emails allowed to access the data.
3. In Google Cloud Console, create an OAuth **Web application** client and add this authorized JavaScript origin:
   `https://abujar67.github.io`
4. The provided client ID is already set in `www/script.js`; confirm it matches the value in Script Properties.
5. Run `initializeStorage` once from the Apps Script editor and approve the requested permissions.
6. Deploy as a Web app, executing as **Me**, with access set to **Anyone**. Requests are authenticated and restricted to the allowlisted Google accounts in `doPost`; `doGet` does not return data.
7. Update the existing Web app deployment (or copy its new `/exec` URL into `APPS_SCRIPT_URL` in `www/script.js`), then publish the updated website.

On the first authorized load, existing `AS_AADHAAR_DESK_DATA` Script Property data is migrated into a private spreadsheet owned by the Apps Script account. Do not share that spreadsheet with the public. The existing app data is merged with the cloud copy by record ID when a device connects.

# AS Aadhaar Desk — Crystal UI test
This branch is intentionally **not a production candidate**. It is an isolated front-end review with a simulated local backend. Use fictional data only. Demo PINs: Staff 1001, same-branch colleague 1002, other branch 1003, Admin 9000. Browser-local state, not a real multi-device database; no real authentication security is claimed.
- Production Pages deployment workflow replaced with branch-only CI (no Pages deployment permission). Test files must never be merged to main as-is.
- All Pages Functions removed from this branch; Cloudflare preview therefore cannot use the original D1 binding. CSP denies network API requests; browser storage keys are prefixed; no service worker registered.
- Backup and sync are local simulations; original Google Sheets, D1, Apps Script, Telegram, WhatsApp delivery and migration are not connected or tested.
- Run `node tests/backend.cjs` for isolated API checks. Run `python3 -m http.server 8765 -d www` and `node tests/smoke.cjs` with Playwright Chromium for UI smoke checks.
- Desktop/browser local storage limits may prevent very large slips; don't put real personal data in test storage.

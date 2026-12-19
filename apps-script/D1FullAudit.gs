/**
 * AS AADHAAR DESK — Full D1 encrypted-data audit.
 * Read-only. Logs aggregate counts and safety flags only; never logs record payloads.
 * Run after the Cloudflare Pages deployment for migration-read.js is successful.
 */
function verifyD1FullMigrationReadOnly() {
  const secret = PropertiesService.getScriptProperties().getProperty("MIGRATION_SECRET");
  if (!secret || String(secret).length < 32) {
    throw new Error("Migration secret is missing or too short in Script Properties.");
  }
  const response = UrlFetchApp.fetch("https://as-aadhaar-desk.pages.dev/api/migration-read", {
    method: "post",
    contentType: "application/json",
    headers: { "X-Migration-Secret": String(secret) },
    payload: JSON.stringify({ action: "verifyAll" }),
    muteHttpExceptions: true,
    followRedirects: false
  });
  const status = response.getResponseCode();
  let result = {};
  try { result = JSON.parse(response.getContentText() || "{}"); } catch (_) {}
  if (status !== 200 || result.success !== true) {
    throw new Error("Full D1 audit failed (HTTP " + status + "). " +
      String(result.message || "Check Cloudflare deployment and encryption settings."));
  }
  const summary = {
    success: true,
    totalFound: Number(result.totalFound || 0),
    totalDecrypted: Number(result.totalDecrypted || 0),
    counts: result.counts || {},
    safetyChecks: result.safetyChecks || {},
    payloadReturned: false,
    sourceSheetChanged: false,
    note: "Read-only full D1 decryption audit completed."
  };
  console.log(JSON.stringify(summary));
  return summary;
}

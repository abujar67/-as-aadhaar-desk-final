/**
 * AS AADHAAR DESK — D1 staff verification helpers
 * Copy this file's contents into a new Apps Script .gs file named D1MirrorChecks.
 * Requires existing project helpers: loadData_(), normalizeData_().
 * Read-only: does not modify Google Sheets or D1.
 */
function verifyD1StaffDecryption() {
  const secret = PropertiesService.getScriptProperties().getProperty("MIGRATION_SECRET");
  if (!secret || String(secret).length < 32) {
    throw new Error("Migration secret is missing or too short in Script Properties.");
  }
  const response = UrlFetchApp.fetch("https://as-aadhaar-desk.pages.dev/api/migration-read", {
    method: "post",
    contentType: "application/json",
    headers: { "X-Migration-Secret": String(secret) },
    payload: JSON.stringify({ action: "verify" }),
    muteHttpExceptions: true,
    followRedirects: false
  });
  const status = response.getResponseCode();
  let result = {};
  try { result = JSON.parse(response.getContentText() || "{}"); } catch (_) {}
  if (status !== 200 || result.success !== true) {
    throw new Error("D1 staff decryption verification failed (HTTP " + status + "). " +
      String(result.message || "Check Cloudflare deployment and encryption settings."));
  }
  const summary = {
    success: true,
    collection: result.collection,
    encryptedRecordsFound: Number(result.encryptedRecordsFound || 0),
    successfullyDecrypted: Number(result.successfullyDecrypted || 0),
    payloadReturned: false,
    sourceSheetChanged: false,
    note: "Read-only decryption verification completed."
  };
  console.log(JSON.stringify(summary));
  return summary;
}

function checkD1StaffMirror() {
  const sourceData = normalizeData_(loadData_());
  const sourceCount = Array.isArray(sourceData.staff) ? sourceData.staff.length : 0;
  const d1 = verifyD1StaffDecryption();
  const d1Count = Number(d1.successfullyDecrypted || 0);
  const result = {
    success: d1.success === true && sourceCount === d1Count,
    sourceStaffCount: sourceCount,
    d1DecryptedStaffCount: d1Count,
    countsMatch: sourceCount === d1Count,
    readOnly: true,
    payloadReturned: false,
    note: sourceCount === d1Count
      ? "Staff counts match; source Sheet and D1 were not changed."
      : "Staff counts differ; do not switch the app to D1."
  };
  console.log(JSON.stringify(result));
  if (!result.success) {
    throw new Error("D1 Staff mirror count check failed. Keep the app on the existing Google Sheets backend.");
  }
  return result;
}

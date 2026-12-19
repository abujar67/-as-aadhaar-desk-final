/**
 * AS AADHAAR DESK — server-side D1 read bridge.
 *
 * IMPORTANT:
 * - Call only from Apps Script, never from browser/client JavaScript.
 * - MIGRATION_SECRET remains in Apps Script Script Properties and Cloudflare.
 * - The public test logs counts only; it never logs decrypted customer records.
 */

/**
 * Internal helper for future Apps Script read-through integration.
 * Returns at most 20 decrypted records for the requested collection/page.
 * Do not expose this function directly to browser requests.
 */
function readD1CollectionPage_(collection, limit, offset) {
  const secret = PropertiesService.getScriptProperties().getProperty("MIGRATION_SECRET");
  if (!secret || String(secret).length < 32) {
    throw new Error("Migration secret is missing or too short in Script Properties.");
  }
  const allowed = ["staff", "entries", "agents", "payments", "salaryPayments", "attendance", "investments", "weeklyFundEvents", "weeklyClosings"];
  if (allowed.indexOf(String(collection)) === -1) throw new Error("Unsupported D1 collection.");
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 10));
  const safeOffset = Math.max(0, Math.min(100000, Number(offset) || 0));

  const response = UrlFetchApp.fetch("https://as-aadhaar-desk.pages.dev/api/migration-read", {
    method: "post",
    contentType: "application/json",
    headers: { "X-Migration-Secret": String(secret) },
    payload: JSON.stringify({
      action: "readBatch",
      collection: String(collection),
      limit: safeLimit,
      offset: safeOffset
    }),
    muteHttpExceptions: true,
    followRedirects: false
  });
  const status = response.getResponseCode();
  let result = {};
  try { result = JSON.parse(response.getContentText() || "{}"); } catch (_) {}
  if (status !== 200 || result.success !== true || !Array.isArray(result.records)) {
    throw new Error("D1 read failed for " + collection + " (HTTP " + status + "). " +
      String(result.message || "Check Cloudflare deployment and encryption settings."));
  }
  return result;
}

/**
 * Safe smoke test: reads one encrypted/decrypted row per populated collection.
 * Only collection names and counts are written to the execution log.
 */
function testD1ReadBridgeReadOnly() {
  const collections = ["staff", "entries", "agents", "payments"];
  const summary = { success: true, readChecks: {}, totalRecordsRead: 0, payloadReturnedToLog: false };
  collections.forEach(function (collection) {
    const page = readD1CollectionPage_(collection, 1, 0);
    summary.readChecks[collection] = page.returned;
    summary.totalRecordsRead += page.returned;
    // Deliberately discard page.records; never log customer/staff payloads.
  });
  summary.note = "Read-only server-side D1 read test. No Google Sheet or D1 data was changed.";
  console.log(JSON.stringify(summary));
  return summary;
}

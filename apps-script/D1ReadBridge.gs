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


/**
 * Read every D1 collection into the app's normalized data shape.
 * This is groundwork for a controlled primary-store cutover; it is NOT wired
 * into loadData_ or saveData_ until the separate dual-store safety checks pass.
 * Logs/returns counts only in the public test helper.
 */
function readD1AllData_() {
  const collections = ["staff","entries","agents","payments","salaryPayments","attendance","investments","weeklyFundEvents","weeklyClosings"];
  const data = {
    version: 3,
    syncedAt: new Date().toISOString(),
    staff: [],
    entries: [],
    agents: {},
    payments: [],
    salaryPayments: [],
    attendance: [],
    investments: [],
    weeklyFundEvents: [],
    weeklyClosings: []
  };
  const counts = {};
  collections.forEach(function (collection) {
    const all = [];
    let offset = 0;
    while (true) {
      const page = readD1CollectionPage_(collection, 200, offset);
      if (!page || page.success !== true || !Array.isArray(page.records)) {
        throw new Error("D1 returned an invalid page for " + collection + ".");
      }
      page.records.forEach(function (record) {
        if (!record || !record.payload || typeof record.payload !== "object") {
          throw new Error("D1 returned an invalid record in " + collection + ".");
        }
        all.push(record.payload);
      });
      if (page.returned < 200) break;
      offset += page.returned;
      if (offset > 100000) throw new Error("D1 pagination safety limit reached.");
    }
    counts[collection] = all.length;
    if (collection === "agents") {
      all.forEach(function (agent) {
        const key = String(agent.id || "").trim().toLowerCase();
        if (!key) throw new Error("D1 contains an Associate without an ID.");
        data.agents[key] = agent;
      });
    } else {
      data[collection] = all;
    }
  });
  return { data: data, counts: counts };
}

/** Count-only full read smoke test. Does not log or return customer payloads. */
function testD1ReadAllCollectionsReadOnly() {
  const result = readD1AllData_();
  const summary = {
    success: true,
    counts: result.counts,
    totalRecords: Object.keys(result.counts).reduce(function (sum, key) {
      return sum + result.counts[key];
    }, 0),
    payloadReturnedToLog: false,
    sourceSheetChanged: false,
    d1Changed: false,
    note: "Read-only complete D1 collection read; not yet connected to live app reads/writes."
  };
  console.log(JSON.stringify(summary));
  return summary;
}

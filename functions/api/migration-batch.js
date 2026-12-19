/**
 * A.S Aadhaar Desk — authenticated, idempotent D1 migration batch receiver.
 *
 * This endpoint is dormant until MIGRATION_SECRET is configured in the
 * Cloudflare Pages Production environment. Never expose that secret to the
 * browser. The Apps Script server will call this endpoint after Admin
 * session validation.
 */
const ALLOWED_COLLECTIONS = new Set([
  "staff", "entries", "agents", "payments", "salaryPayments",
  "attendance", "investments", "weeklyFundEvents", "weeklyClosings"
]);
const MAX_RECORDS_PER_BATCH = 40;
const MAX_RECORD_BYTES = 180000;
const MAX_BATCH_BYTES = 900000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function safeString(value, max = 200) {
  return String(value == null ? "" : value).trim().slice(0, max);
}

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB || !env.MIGRATION_SECRET || !env.DATA_ENCRYPTION_KEY) {
    return json({ success: false, message: "Migration receiver or data encryption is not configured." }, 503);
  }

  const supplied = request.headers.get("X-Migration-Secret") || "";
  if (supplied.length !== env.MIGRATION_SECRET.length) {
    return json({ success: false, message: "Unauthorized." }, 401);
  }
  let authorized = false;
  try {
    const a = new TextEncoder().encode(supplied);
    const b = new TextEncoder().encode(env.MIGRATION_SECRET);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    authorized = diff === 0;
  } catch (_) {}
  if (!authorized) return json({ success: false, message: "Unauthorized." }, 401);

  let body;
  try { body = await request.json(); }
  catch (_) { return json({ success: false, message: "Invalid JSON." }, 400); }

  const migrationName = safeString(body && body.migrationName, 100);
  const collection = safeString(body && body.collection, 50);
  const records = body && body.records;
  const batchIndex = Number(body && body.batchIndex);
  const batchCount = Number(body && body.batchCount);

  if (!/^as-aadhaar-desk-[0-9]{8}$/.test(migrationName) ||
      !ALLOWED_COLLECTIONS.has(collection) ||
      !Array.isArray(records) || records.length > MAX_RECORDS_PER_BATCH ||
      !Number.isInteger(batchIndex) || batchIndex < 0 ||
      !Number.isInteger(batchCount) || batchCount < 1 || batchIndex >= batchCount) {
    return json({ success: false, message: "Invalid migration batch metadata." }, 400);
  }

  // Derive a 256-bit AES-GCM key from the server-only Cloudflare secret.
  // This key is separate from MIGRATION_SECRET and is never returned.
  let encryptionKey;
  try {
    const keyDigest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(String(env.DATA_ENCRYPTION_KEY))
    );
    encryptionKey = await crypto.subtle.importKey(
      "raw", keyDigest, { name: "AES-GCM" }, false, ["encrypt"]
    );
  } catch (_) {
    return json({ success: false, message: "D1 data encryption could not be initialized." }, 503);
  }

  const statements = [];
  let totalBytes = 0;
  for (const item of records) {
    if (!item || typeof item !== "object" || !item.payload || typeof item.payload !== "object" || Array.isArray(item.payload)) {
      return json({ success: false, message: "Invalid record in batch." }, 400);
    }
    const recordId = safeString(item.id, 200);
    if (!recordId) return json({ success: false, message: "A record is missing its ID." }, 400);

    const payloadJson = JSON.stringify(item.payload);
    const bytes = new TextEncoder().encode(payloadJson).length;
    totalBytes += bytes;
    if (bytes > MAX_RECORD_BYTES || totalBytes > MAX_BATCH_BYTES) {
      return json({ success: false, message: "Batch exceeds the permitted size." }, 413);
    }

    let encryptedPayload;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: iv },
        encryptionKey,
        new TextEncoder().encode(payloadJson)
      );
      const toBase64 = (bytes) => {
        let binary = "";
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        return btoa(binary);
      };
      encryptedPayload = JSON.stringify({
        _encryption: "A256GCM",
        iv: toBase64(iv),
        ciphertext: toBase64(new Uint8Array(cipher))
      });
    } catch (_) {
      return json({ success: false, message: "A record could not be encrypted; batch was not saved." }, 503);
    }

    statements.push(env.DB.prepare(
      `INSERT INTO app_records
       (collection, record_id, staff_id, bank_name, branch_name, record_type, created_at, updated_at, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
       ON CONFLICT(collection, record_id) DO UPDATE SET
         staff_id=excluded.staff_id,
         bank_name=excluded.bank_name,
         branch_name=excluded.branch_name,
         record_type=excluded.record_type,
         created_at=excluded.created_at,
         updated_at=datetime('now'),
         payload_json=excluded.payload_json`
    ).bind(
      collection,
      recordId,
      safeString(item.staffId, 200) || null,
      safeString(item.bankName, 200) || null,
      safeString(item.branchName, 200) || null,
      safeString(item.recordType, 100) || null,
      safeString(item.createdAt, 50) || null,
      encryptedPayload
    ));
  }

  try {
    if (statements.length) await env.DB.batch(statements);
    return json({
      success: true,
      migrationName,
      collection,
      batchIndex,
      batchCount,
      acceptedRecords: records.length
    });
  } catch (_error) {
    return json({ success: false, message: "D1 could not save this migration batch. No success was reported." }, 503);
  }
}

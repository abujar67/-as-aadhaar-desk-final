/**
 * A.S Aadhaar Desk — server-to-server encrypted D1 staff reader.
 *
 * This endpoint is for trusted server callers only (for example Apps Script).
 * Never call it directly from browser/client code or expose MIGRATION_SECRET.
 * Read actions are restricted to authenticated server callers; never expose the secret to clients.
 */
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Pragma": "no-cache"
    }
  });
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB || !env.MIGRATION_SECRET || !env.DATA_ENCRYPTION_KEY) {
    return json({ success: false, message: "Secure D1 reader is not configured." }, 503);
  }

  const supplied = request.headers.get("X-Migration-Secret") || "";
  if (!constantTimeEqual(supplied, String(env.MIGRATION_SECRET))) {
    return json({ success: false, message: "Unauthorized." }, 401);
  }

  let body;
  try { body = await request.json(); }
  catch (_) { return json({ success: false, message: "Invalid JSON." }, 400); }

  const action = String(body && body.action || "");
  if (action !== "verify" && action !== "verifyAll" && action !== "readBatch") {
    return json({ success: false, message: "Unsupported action." }, 400);
  }

  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(String(env.DATA_ENCRYPTION_KEY))
    );
    const key = await crypto.subtle.importKey(
      "raw", digest, { name: "AES-GCM" }, false, ["decrypt"]
    );

    if (action === "readBatch") {
      const allowed = ["staff", "entries", "agents", "payments", "salaryPayments", "attendance", "investments", "weeklyFundEvents", "weeklyClosings"];
      const collection = String(body.collection || "");
      const limit = Number(body.limit);
      const offset = Number(body.offset || 0);
      if (!allowed.includes(collection) || !Number.isInteger(limit) || limit < 1 || limit > 200 ||
          !Number.isInteger(offset) || offset < 0 || offset > 100000) {
        return json({ success: false, message: "Invalid D1 read request." }, 400);
      }
      const rows = await env.DB.prepare(
        "SELECT record_id, staff_id, bank_name, branch_name, record_type, created_at, payload_json FROM app_records WHERE collection = ? ORDER BY record_id LIMIT ? OFFSET ?"
      ).bind(collection, limit, offset).all();
      const records = [];
      for (const row of (rows.results || [])) {
        const envelope = JSON.parse(row.payload_json);
        if (!envelope || envelope._encryption !== "A256GCM" || !envelope.iv || !envelope.ciphertext) {
          return json({ success: false, message: "An invalid encrypted record was found." }, 422);
        }
        const plaintext = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: fromBase64(envelope.iv) },
          key,
          fromBase64(envelope.ciphertext)
        );
        const payload = JSON.parse(new TextDecoder().decode(plaintext));
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          return json({ success: false, message: "A decrypted record is invalid." }, 422);
        }
        records.push({
          id: row.record_id,
          staffId: row.staff_id || "",
          bankName: row.bank_name || "",
          branchName: row.branch_name || "",
          recordType: row.record_type || "",
          createdAt: row.created_at || "",
          payload
        });
      }
      return json({
        success: true,
        collection,
        offset,
        limit,
        returned: records.length,
        records,
        note: "Server-to-server D1 read. Keep MIGRATION_SECRET on the server; never call from browser code."
      });
    }

    if (action === "verify") {
      const rows = await env.DB.prepare(
        "SELECT record_id, payload_json FROM app_records WHERE collection = ? ORDER BY record_id LIMIT 500"
      ).bind("staff").all();

      let verified = 0;
      for (const row of (rows.results || [])) {
        const envelope = JSON.parse(row.payload_json);
        if (!envelope || envelope._encryption !== "A256GCM" || !envelope.iv || !envelope.ciphertext) {
          return json({ success: false, message: "At least one staff record has an invalid encryption envelope." }, 422);
        }
        const plaintext = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: fromBase64(envelope.iv) },
          key,
          fromBase64(envelope.ciphertext)
        );
        const payload = JSON.parse(new TextDecoder().decode(plaintext));
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          return json({ success: false, message: "At least one decrypted staff payload is invalid." }, 422);
        }
        verified++;
      }

      return json({
        success: true,
        collection: "staff",
        encryptedRecordsFound: (rows.results || []).length,
        successfullyDecrypted: verified,
        payloadReturned: false,
        note: "Read-only decryption verification; no D1 or source data was changed."
      });
    }

    const allowed = ["staff", "entries", "agents", "payments", "salaryPayments", "attendance", "investments", "weeklyFundEvents", "weeklyClosings"];
    const rows = await env.DB.prepare(
      "SELECT collection, record_id, payload_json FROM app_records ORDER BY collection, record_id"
    ).all();
    const counts = {};
    allowed.forEach(name => { counts[name] = { found: 0, decrypted: 0 }; });
    const checks = { entriesWithoutSlipData: true, staffWithoutCredentialFields: true, agentsWithoutAgentKey: true };
    const credentialKeys = ["pin", "password", "passcode", "passwordHash", "pinHash"];

    for (const row of (rows.results || [])) {
      const collection = String(row.collection || "");
      if (!Object.prototype.hasOwnProperty.call(counts, collection)) {
        return json({ success: false, message: "Unexpected collection found in D1; verification stopped." }, 422);
      }
      counts[collection].found++;
      const envelope = JSON.parse(row.payload_json);
      if (!envelope || envelope._encryption !== "A256GCM" || !envelope.iv || !envelope.ciphertext) {
        return json({ success: false, message: "An invalid encryption envelope was found; verification stopped." }, 422);
      }
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(envelope.iv) },
        key,
        fromBase64(envelope.ciphertext)
      );
      const payload = JSON.parse(new TextDecoder().decode(plaintext));
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return json({ success: false, message: "A decrypted record is invalid; verification stopped." }, 422);
      }
      counts[collection].decrypted++;
      if (collection === "entries" && Object.prototype.hasOwnProperty.call(payload, "slipData")) checks.entriesWithoutSlipData = false;
      if (collection === "staff" && credentialKeys.some(k => Object.prototype.hasOwnProperty.call(payload, k))) checks.staffWithoutCredentialFields = false;
      if (collection === "agents" && Object.prototype.hasOwnProperty.call(payload, "agentKey")) checks.agentsWithoutAgentKey = false;
    }

    const totalFound = Object.values(counts).reduce((n, item) => n + item.found, 0);
    const totalDecrypted = Object.values(counts).reduce((n, item) => n + item.decrypted, 0);
    const success = totalFound === totalDecrypted &&
      checks.entriesWithoutSlipData && checks.staffWithoutCredentialFields && checks.agentsWithoutAgentKey;
    return json({
      success,
      totalFound,
      totalDecrypted,
      counts,
      safetyChecks: checks,
      payloadReturned: false,
      sourceSheetChanged: false,
      note: "Read-only full D1 decryption audit. No record payloads returned and no data changed."
    }, success ? 200 : 422);

  } catch (_error) {
    return json({ success: false, message: "D1 staff decryption failed. Check the encryption key and stored envelope." }, 503);
  }
}

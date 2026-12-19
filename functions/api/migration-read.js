/**
 * A.S Aadhaar Desk — server-to-server encrypted D1 staff reader.
 *
 * This endpoint is for trusted server callers only (for example Apps Script).
 * Never call it directly from browser/client code or expose MIGRATION_SECRET.
 * It intentionally supports only the staff collection.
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
  if (action !== "verify" && action !== "get") {
    return json({ success: false, message: "Unsupported action." }, 400);
  }

  const recordId = String(body && body.id || "").trim();
  if (action === "get" && (!recordId || recordId.length > 200)) {
    return json({ success: false, message: "A valid staff record ID is required." }, 400);
  }

  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(String(env.DATA_ENCRYPTION_KEY))
    );
    const key = await crypto.subtle.importKey(
      "raw", digest, { name: "AES-GCM" }, false, ["decrypt"]
    );

    const result = action === "get"
      ? await env.DB.prepare(
          "SELECT record_id, payload_json FROM app_records WHERE collection = ? AND record_id = ? LIMIT 1"
        ).bind("staff", recordId).first()
      : null;

    if (action === "get" && !result) {
      return json({ success: false, message: "Staff record not found." }, 404);
    }

    if (action === "get") {
      const envelope = JSON.parse(result.payload_json);
      if (!envelope || envelope._encryption !== "A256GCM" || !envelope.iv || !envelope.ciphertext) {
        return json({ success: false, message: "Stored staff record is not in the expected encrypted format." }, 422);
      }
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(envelope.iv) },
        key,
        fromBase64(envelope.ciphertext)
      );
      const payload = JSON.parse(new TextDecoder().decode(plaintext));
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return json({ success: false, message: "Decrypted staff payload is invalid." }, 422);
      }
      return json({ success: true, collection: "staff", id: result.record_id, payload });
    }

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
  } catch (_error) {
    return json({ success: false, message: "D1 staff decryption failed. Check the encryption key and stored envelope." }, 503);
  }
}

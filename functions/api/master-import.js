import { sessionFor } from "./auth.js";
import { googleToken } from "./sheets-check.js";
// functions/api/master-import.js
// Actions: "preflight" | "preview" | "import" | "verify"

function toBase64(bytes) {
  let binary = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary);
}

async function getAesKey(secret) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt"]);
}

async function encryptPayload(dataObj, secret) {
  const key = await getAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(dataObj));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  return JSON.stringify({
    _encryption: "A256GCM",
    iv: toBase64(iv),
    ciphertext: toBase64(cipher),
  });
}

async function fetchSheetValues(env) {
  const sheetId = env.GOOGLE_SPREADSHEET_ID;
  const token = await googleToken(env);
  const range = encodeURIComponent("Sheet1!A:AC");
  const url = "https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(sheetId)+"/values/"+range+"?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER";
  const res = await fetch(url,{headers:{Authorization:"Bearer "+token}});
  if (!res.ok) {
    throw new Error(`Google Sheets API error (${res.status}): ${await res.text()}`);
  }
  const json = await res.json();
  return json.values || [];
}

function rowToRecord(headers, row, rowIndex) {
  const obj = {};
  headers.forEach((h, i) => {
    const key = String(h || "").trim();
    if (key) obj[key] = row[i] !== undefined ? String(row[i]).trim() : "";
  });

  const rawType = (obj.type || obj.entry_type || obj.entryType || obj.category || "bank").toLowerCase();
  let recordType = "bank";
  if (rawType.includes("agent") || rawType.includes("associate")) recordType = "agent";
  else if (rawType.includes("bgl")) recordType = "bgl";

  const recordId =
    obj.submission_id ||
    obj.submissionId ||
    obj.record_id ||
    obj.id ||
    `LEGACY-R${rowIndex}`;

  const nowIso = new Date().toISOString();
  const createdAt = obj.date || obj.created_at || obj.timestamp || nowIso;
  const isLegacy = true;

  const payload = {
    ...obj,
    id: recordId,
    type: recordType,
    isLegacy,
    status: obj.status || (recordType === "agent" ? "PAID" : "IMPORTED"),
    sourceRow: rowIndex,
  };

  return {
    collection: obj.collection || "entries",
    record_id: recordId,
    staff_id: obj.staff_id || obj.staff || obj.operator || "LEGACY",
    bank_name: obj.bank_name || obj.bank || "",
    branch_name: obj.branch_name || obj.branch || "",
    record_type: recordType,
    created_at: createdAt,
    updated_at: nowIso,
    payload,
  };
}

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export async function onRequestPost({ request, env }) {
  try {
    const session = await sessionFor(request, env);
    if(session?.profile?.role !== "ADMIN") return jsonRes({ok:false,error:"Admin required"},403);
    const body = await request.json().catch(() => ({}));
    const action = (body.action || "preflight").toLowerCase();

    // Fixed typo: DATA_ENCRYPTION_KEY (capital N)
    const encKey = env.DATA_ENCRYPTION_KEY;
    if (!encKey) {
      return jsonRes({ ok: false, error: "Missing env.DATA_ENCRYPTION_KEY" }, 500);
    }
    if (!env.DB) {
      return jsonRes({ ok: false, error: "Missing D1 binding env.DB" }, 500);
    }

    // 1. PREFLIGHT
    if (action === "preflight") {
      const tableCheck = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM app_records"
      ).first();
      return jsonRes({
        ok: true,
        action: "preflight",
        hasEncryptionKey: true,
        hasSheetId: Boolean(env.GOOGLE_SPREADSHEET_ID),
        hasServiceAccount: Boolean(env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_PRIVATE_KEY),
        d1ExistingRecords: tableCheck?.count ?? 0,
      });
    }

    // 2. VERIFY (D1 Count Summary)
    if (action === "verify") {
      const total = await env.DB.prepare("SELECT COUNT(*) AS count FROM app_records").first();
      const byType = await env.DB.prepare(
        "SELECT record_type, COUNT(*) AS count FROM app_records GROUP BY record_type"
      ).all();
      return jsonRes({
        ok: true,
        action: "verify",
        totalInD1: total?.count ?? 0,
        breakdown: byType?.results || [],
      });
    }

    // Fetch Google Sheet rows for preview / import
    const values = await fetchSheetValues(env);
    if (values.length < 2) {
      return jsonRes({ ok: false, error: "No data rows found in Google Sheet." }, 400);
    }
    const headers = values[0];
    const dataRows = values.slice(1).filter((r) => r && r.some((cell) => String(cell || "").trim() !== ""));

    // 3. PREVIEW (read-only)
    if (action === "preview") {
      const sample = dataRows.slice(0, 5).map((r, idx) => rowToRecord(headers, r, idx + 2));
      return jsonRes({
        ok: true,
        action: "preview",
        totalSheetRows: dataRows.length,
        headers,
        sample: sample.map((s) => ({
          record_id: s.record_id,
          record_type: s.record_type,
          staff_id: s.staff_id,
          bank_name: s.bank_name,
          created_at: s.created_at,
        })),
      });
    }

    // 4. IMPORT (Actual write to D1 app_records with A256GCM encryption)
    if (action === "import") {
      return jsonRes({ok:false,error:"Import temporarily locked pending validated field mapping and accounting checks"},409);
      /*
      const stmt = env.DB.prepare(`
        INSERT INTO app_records (
          collection, record_id, staff_id, bank_name, branch_name,
          record_type, created_at, updated_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(collection, record_id) DO UPDATE SET
          staff_id = excluded.staff_id,
          bank_name = excluded.bank_name,
          branch_name = excluded.branch_name,
          record_type = excluded.record_type,
          updated_at = excluded.updated_at,
          payload_json = excluded.payload_json
      `);

      const BATCH_SIZE = 50;
      let imported = 0;

      for (let i = 0; i < dataRows.length; i += BATCH_SIZE) {
        const chunk = dataRows.slice(i, i + BATCH_SIZE);
        const batchStmts = [];
        for (let j = 0; j < chunk.length; j++) {
          const rec = rowToRecord(headers, chunk[j], i + j + 2);
          const encryptedJson = await encryptPayload(rec.payload, encKey);
          batchStmts.push(
            stmt.bind(
              rec.collection,
              rec.record_id,
              rec.staff_id,
              rec.bank_name,
              rec.branch_name,
              rec.record_type,
              rec.created_at,
              rec.updated_at,
              encryptedJson
            )
          );
        }
        if (batchStmts.length) {
          await env.DB.batch(batchStmts);
          imported += batchStmts.length;
        }
      }

      return jsonRes({
        ok: true,
        action: "import",
        totalSheetRows: dataRows.length,
        importedCount: imported,
      }); */
    }

    return jsonRes({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return jsonRes({ ok: false, error: err.message || String(err) }, 500);
  }
}

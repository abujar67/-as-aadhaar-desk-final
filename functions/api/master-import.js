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

function dateKey(v) {
  if(typeof v==="number" && v>=1 && v<100000) return new Date(Date.UTC(1899,11,30)+Math.floor(v)*86400000).toISOString().slice(0,10);
  const s=String(v??"").trim();
  let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[ T])/), y,a,b;
  if(m){[,y,a,b]=m;}else{m=s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:$|\s)/);if(!m)return null;[,b,a,y]=m;}
  const d=new Date(Date.UTC(+y,+a-1,+b));
  return d.getUTCFullYear()===+y&&d.getUTCMonth()===+a-1&&d.getUTCDate()===+b?d.toISOString().slice(0,10):null;
}
function rowToRecord(headers,row,rowIndex){
  const norm=v=>String(v??"").trim().toLowerCase().replace(/\s+/g," ");
  const obj=Object.fromEntries(headers.map((h,i)=>[norm(h),row[i]??""]));
  const s=k=>String(obj[k]??"").trim();
  const n=k=>s(k)===""?0:Number(obj[k]);
  const type=({agent:"agent",associate:"agent",bank:"bank",bgl:"bgl"})[norm(obj["entry type"])]||"unknown";
  const fallback=["","today"].includes(norm(obj.date));
  const d=dateKey(fallback?obj["submission date"]:obj.date);
  const identity=s("submission id")?JSON.stringify([s("form id"),s("submission id")]):s("source sheet")&&s("source row")?JSON.stringify([s("source sheet"),s("source row")]):null;
  const id=identity?"master:"+identity:null;
  const mode=norm(obj["bank record mode"]);
  const status=({executed:"Executed",rejected:"Rejected"})[norm(obj.status)]||s("status");
  const bankName=s("bank name"),branchName=s("branch name");
  const payload={id,type,staffId:"LEGACY",bankName,branchName,dateKey:d,timestamp:d?d+"T00:00:00+05:30":null,customerName:s("customer name"),customerMobile:s("customer mobile"),workDetails:s("work / task")?[s("work / task")]:[],agentName:s("agent name")||s("agent list"),status,remarks:s("remarks"),isLegacy:true,legacySettled:type==="agent",bankRecordMode:mode,legacyBankEntryCount:n("legacy bank entry count"),amount:type==="bank"&&mode==="aggregate"?n("legacy bank amount"):n("amount"),bglAmount:n("bgl amount"),bglDeposit:n("bgl deposit"),bglSlipUrl:s("bgl slip"),sourceRow:rowIndex,sourceDate:obj.date,dateSource:fallback?"submission date":"date",source:obj};
  return {collection:"entries",record_id:id,staff_id:"LEGACY",bank_name:bankName,branch_name:branchName,record_type:type,created_at:payload.timestamp,payload};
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
      const mapped=values.slice(1).map((r,i)=>({r,i})).filter(({r})=>r.some(v=>String(v??"").trim())).map(({r,i})=>rowToRecord(headers,r,i+2));
      const counts={}, issues={unknownType:0,missingBranch:0,invalidDate:0,missingIdentity:0,duplicate:0}, seen=new Set();
      for(const r of mapped){counts[r.record_type]=(counts[r.record_type]||0)+1;if(r.record_type==="unknown")issues.unknownType++;if(!r.bank_name||!r.branch_name)issues.missingBranch++;if(!r.created_at)issues.invalidDate++;if(!r.record_id)issues.missingIdentity++;else if(seen.has(r.record_id))issues.duplicate++;else seen.add(r.record_id);}
      const sample=mapped.slice(0,5);
      return jsonRes({
        ok: true,
        action: "preview",
        totalSheetRows: dataRows.length,
        counts, issues,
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
        ON CONFLICT(collection, record_id) DO NOTHING
      `);

      const BATCH_SIZE = 50;
      let imported = 0;
      let skippedInvalid = 0;
      let skippedDuplicates = 0;
      const nowIso = new Date().toISOString();

      for (let i = 0; i < dataRows.length; i += BATCH_SIZE) {
        const chunk = dataRows.slice(i, i + BATCH_SIZE);
        const batchStmts = [];
        for (let j = 0; j < chunk.length; j++) {
          const rec = rowToRecord(headers, chunk[j], i + j + 2);
          if (!rec.record_id) { skippedInvalid++; continue; }
          if (rec.record_type === "agent") { rec.payload.legacySettled = true; rec.payload.due = 0; }
          const encryptedJson = await encryptPayload(rec.payload, encKey);
          batchStmts.push(
            stmt.bind(
              rec.collection,
              rec.record_id,
              rec.staff_id,
              rec.bank_name,
              rec.branch_name,
              rec.record_type,
              rec.created_at || nowIso,
              rec.updated_at || rec.created_at || nowIso,
              encryptedJson
            )
          );
        }
        if (batchStmts.length) {
          const results = await env.DB.batch(batchStmts);
          for (const r of results) {
            if (r?.meta?.changes > 0) imported++;
            else skippedDuplicates++;
          }
        }
      }

      return jsonRes({
        ok: true,
        action: "import",
        totalSheetRows: dataRows.length,
        importedCount: imported,
        skippedDuplicates,
        skippedInvalid,
      }); */
    }

    return jsonRes({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return jsonRes({ ok: false, error: err.message || String(err) }, 500);
  }
}

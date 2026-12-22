import { sessionFor } from "./auth.js";
import { driveAccessToken } from "../../lib/google-drive-auth.js";
// functions/api/master-import.js
// Actions: "preflight" | "preview" | "import" | "verify"

// These six rows were created only for app/sync/Drive testing. Keep them in the
// source Sheet for auditability, but never migrate them into production D1.
const EXCLUDED_TEST_IDS = new Set([
  "id_1797854303485_wga25",
  "id_1797855027850_b5zbx",
  "id_1797855150362_mx7s8",
  "id_1797855209047_kjo2y",
  "id_1797874054338_4smnm",
  "id_1797923290919_nm9k2"
]);
const IMPORT_BATCH_SIZE = 1;

function stripBinaryFields(value) {
  if (Array.isArray(value)) return value.map(stripBinaryFields);
  if (!value || typeof value !== "object") return value;
  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    if (/(base64|slipdata|photodata|imagedata|binarydata|blobdata|filedata)/i.test(key)) continue;
    clean[key] = stripBinaryFields(item);
  }
  return clean;
}

const LEGACY_PAYLOAD_KEYS = [
  "id", "type", "customerName", "customerMobile", "workDetails", "agentName",
  "status", "amount", "remarks", "bglAmount", "bglDeposit", "slipName",
  "timestamp", "dateKey", "staffId", "staffName", "bankName", "branchName",
  "staffMobileNumber", "bank", "branch", "bglPhotoFileId", "bglPhotoLink",
  "bglSlipUrl", "legacySettled", "bankRecordMode", "legacyBankEntryCount"
];

function compactLegacyPayload(parsed) {
  const clean = {};
  for (const key of LEGACY_PAYLOAD_KEYS) {
    if (Object.prototype.hasOwnProperty.call(parsed, key)) clean[key] = stripBinaryFields(parsed[key]);
  }
  return clean;
}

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
  const token = await driveAccessToken(env);
  const range = encodeURIComponent("Sheet1!A:BG");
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
  const serial=Number(s);
  if(/^\d+(?:\.\d+)?$/.test(s)&&serial>=1&&serial<100000)return new Date(Date.UTC(1899,11,30)+Math.floor(serial)*86400000).toISOString().slice(0,10);
  let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[ T])/), y,a,b;
  if(m){[,y,a,b]=m;}else{m=s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:$|\s)/);if(!m)return null;[,b,a,y]=m;}
  const d=new Date(Date.UTC(+y,+a-1,+b));
  if(d.getUTCFullYear()===+y&&d.getUTCMonth()===+a-1&&d.getUTCDate()===+b)return d.toISOString().slice(0,10);
  const parsed=new Date(s.replace(/\./g,"/"));
  return Number.isNaN(parsed.getTime())?null:parsed.toISOString().slice(0,10);
}
function rowToRecord(headers,row,rowIndex){
  const norm=v=>String(v??"").trim().toLowerCase().replace(/\s+/g," ");
  const obj=Object.fromEntries(headers.map((h,i)=>[norm(h),row[i]??""]));
  const s=k=>String(obj[k]??"").trim();
  const any=(...keys)=>{for(const key of keys){const direct=s(key);if(direct)return direct;const suffix=": "+norm(key);for(const [header,value] of Object.entries(obj)){if(header.endsWith(suffix)&&String(value??"").trim())return String(value).trim();}}return "";};
  const n=k=>{const value=Number(any(k));return Number.isFinite(value)?value:0;};
  const jsonCell=String(row[58]??"").trim();
  if(jsonCell.startsWith("{")){
    try{
      const parsed=JSON.parse(jsonCell);
      if(parsed&&typeof parsed==="object"&&!Array.isArray(parsed)){
        const payload=compactLegacyPayload(parsed);
        const id=String(payload.id||s("submission id")||("master:sheet1:"+rowIndex));
        payload.id=id; payload.isLegacy=true;
        return {collection:"entries",record_id:id,staff_id:String(payload.staffId||"LEGACY"),bank_name:String(payload.bankName||payload.bank||""),branch_name:String(payload.branchName||payload.branch||""),record_type:String(payload.type||"unknown"),created_at:String(payload.timestamp||payload.dateKey||""),payload};
      }
    }catch(_){ /* Use columns below when JSON is malformed. */ }
  }
  const get=(...keys)=>any(...keys);
  const rawType=norm(get("entry type","entry type original","original entry type","status / category","type"));
  let type=rawType.includes("associate")||rawType.includes("agent")||rawType.includes("other")||rawType.includes("reject")?"agent":rawType.includes("bank")?"bank":rawType.includes("bgl")?"bgl":rawType.includes("expense")?"expense":"unknown";
  if(type==="unknown"){
    if(get("bgl amount","bgl deposit","upload slip"))type="bgl";
    else if(get("associate name clean","associate name original","a-name","agent name","agent list"))type="agent";
    else if(get("amount","bank amount"))type="bank";
    else if(get("customer name","customer")&&(get("work / task","work","work detail")||get("reject category")))type="agent";
  }
  const rawDate=get("date","submission date","submitted at");
  const d=dateKey(rawDate)||(/^(today|yesterday)$/i.test(rawDate)?dateKey(get("submission date","submitted at")):null);
  const id=get("submission id")||("master:sheet1:"+rowIndex);
  const rawMode=norm(get("bank record mode"));
  const mode=rawMode==="aggregate"?"aggregate":"customer";
  const rawStatus=norm(get("status","status / category","customer information"));
  const status=rawType.includes("reject")||rawStatus.includes("reject")?"Rejected":({executed:"Executed",rejected:"Rejected"})[rawStatus]||((type==="agent")?"Executed":get("status","status / category"));
  const bankName=get("bank name","bank"),branchName=get("branch name","branch");
  const associate=get("associate name clean","associate name original","associate name","agent name","agent list")||"OTHER";
  const legacyCount=Math.max(1,Math.trunc(n("legacy bank entry count")||1));
  const payload={id,type,staffId:"LEGACY",bankName,branchName,dateKey:d,timestamp:d?d+"T00:00:00+05:30":null,customerName:get("customer name","customer"),customerMobile:get("customer mobile","mobile"),workDetails:get("work / task","work","work detail")?[get("work / task","work","work detail")]:[],agentName:associate,status,remarks:get("remarks"),isLegacy:true,legacySettled:type==="agent",bankRecordMode:mode,legacyBankEntryCount:legacyCount,amount:n("amount","bank amount"),bglAmount:n("bgl amount"),bglDeposit:n("bgl deposit"),bglSlipUrl:get("bgl slip","bgl slip url"),sourceRow:rowIndex,sourceDate:rawDate,source:Object.fromEntries(Object.entries(obj).filter(([k])=>!/(json|base64|photo|slipdata)/i.test(k)))};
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
    const statusIndex=headers.findIndex(h=>String(h||"").trim().toLowerCase()==="row status");
    const submissionIndex=headers.findIndex(h=>String(h||"").trim().toLowerCase()==="submission id");
    const excludedTestRows=values.slice(1).filter(r=>EXCLUDED_TEST_IDS.has(String(r?.[submissionIndex]??"").trim())).length;
    const dataRows = values.slice(1).filter((r) => r && r.some((cell) => String(cell || "").trim() !== "") && String(r[statusIndex]||"").trim().toLowerCase()!=="metadata - do not import" && !EXCLUDED_TEST_IDS.has(String(r[submissionIndex]??"").trim()));

    // 3. PREVIEW (read-only)
    if (action === "preview") {
      const mapped=dataRows.map((r,i)=>({r,i})).map(({r,i})=>rowToRecord(headers,r,i+2));
      const counts={}, issues={unknownType:0,missingBranch:0,invalidDate:0,missingIdentity:0,duplicate:0}, seen=new Set();
      for(const r of mapped){counts[r.record_type]=(counts[r.record_type]||0)+1;if(r.record_type==="unknown")issues.unknownType++;if(!r.bank_name||!r.branch_name)issues.missingBranch++;if(!r.created_at)issues.invalidDate++;if(!r.record_id)issues.missingIdentity++;else if(seen.has(r.record_id))issues.duplicate++;else seen.add(r.record_id);}
      const sample=mapped.slice(0,5);
      return jsonRes({
        ok: true,
        action: "preview",
        totalSheetRows: dataRows.length,
        excludedTestRows,
        counts, issues,
        unknownExamples: mapped.filter(r=>r.record_type==="unknown").slice(0,10).map(r=>({row:r.payload?.sourceRow,type:r.payload?.type,date:r.payload?.sourceDate,source:r.payload?.source})),
        invalidDateExamples: mapped.filter(r=>!r.created_at).slice(0,10).map(r=>({row:r.payload?.sourceRow,type:r.payload?.type,date:r.payload?.sourceDate,source:r.payload?.source})),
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
      const offset=Number(body.offset??0);
      if(!Number.isSafeInteger(offset)||offset<0||offset>=dataRows.length||offset%IMPORT_BATCH_SIZE!==0)return jsonRes({ok:false,error:"Invalid batch offset",totalSheetRows:dataRows.length,offset},400);
      // Import only the requested chunk. Preview already validates the full
      // Sheet; remapping all 2,593 rows on every batch can exceed the Pages
      // Function execution window and return an HTML 503 response.
      const chunk=dataRows.slice(offset,offset+IMPORT_BATCH_SIZE).map((r,i)=>rowToRecord(headers,r,offset+i+2));
      const counts={}, seen=new Set(), invalid=[], invalidExamples=[];
      for(const r of chunk){
        const p=r.payload;
        counts[r.record_type]=(counts[r.record_type]||0)+1;
        const bad=!r.record_id||seen.has(r.record_id)||!r.created_at||!r.bank_name||!r.branch_name||!["agent","bank","bgl","expense"].includes(r.record_type)||![p.amount,p.bglAmount,p.bglDeposit].every(Number.isFinite)||(p.type==="agent"&&(!p.agentName||!["Executed","Rejected"].includes(p.status)))||(p.type==="bank"&&(!["aggregate","customer"].includes(p.bankRecordMode)||(p.bankRecordMode==="aggregate"&&(!Number.isSafeInteger(p.legacyBankEntryCount)||p.legacyBankEntryCount<1))));
        if(bad){
          invalid.push(p.sourceRow);
          if(invalidExamples.length<20)invalidExamples.push({row:p.sourceRow,id:p.id,type:p.type,sourceFile:p.source?.["source file"]||"",sourceRow:p.source?.["source row"]||"",rowStatus:p.source?.["row status"]||"",bankMode:p.bankRecordMode,agent:p.agentName,status:p.status,amount:p.amount,bglAmount:p.bglAmount,bglDeposit:p.bglDeposit});
        }
        seen.add(r.record_id);
      }
      if(invalid.length)return jsonRes({ok:false,error:"Master validation failed",totalSheetRows:dataRows.length,counts,invalidRows:invalid.slice(0,100),invalidExamples},409);
      const statements=[];
      for(const r of chunk){
        const encrypted=await encryptPayload(r.payload,encKey);
        statements.push(env.DB.prepare("INSERT INTO app_records(collection,record_id,staff_id,bank_name,branch_name,record_type,created_at,updated_at,payload_json) VALUES(?,?,?,?,?,?,?,datetime('now'),?) ON CONFLICT(collection,record_id) DO NOTHING").bind(r.collection,r.record_id,r.staff_id,r.bank_name,r.branch_name,r.record_type,r.created_at,encrypted));
      }
      let importedCount=0;
      for (let index=0; index<statements.length; index++) {
        try {
          const result=await statements[index].run();
          importedCount+=Number(result.meta?.changes||0);
        } catch (error) {
          return jsonRes({
            ok:false,
            action:"import",
            error:"D1 row write failed",
            offset,
            row:offset+2,
            recordId:chunk[index]?.record_id||null,
            recordType:chunk[index]?.record_type||null,
            details:String(error?.message||error)
          },503);
        }
      }
      const nextOffset=offset+chunk.length;
      return jsonRes({ok:true,action:"import",totalSheetRows:dataRows.length,importedCount,skippedDuplicates:chunk.length-importedCount,offset,nextOffset,done:nextOffset===dataRows.length});
    }

    return jsonRes({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return jsonRes({ ok: false, error: err.message || String(err) }, 500);
  }
}

/**
 * A.S Aadhaar Desk — encrypted D1 write-through receiver.
 * Called only by the trusted Apps Script server; never expose MIGRATION_SECRET.
 */
const COLLECTIONS = new Set(["staff","entries","agents","payments","salaryPayments","attendance","investments","weeklyFundEvents","weeklyClosings"]);
const MAX_RECORDS = 40, MAX_BYTES = 900000, MAX_RECORD_BYTES = 180000;
function out(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
function eqSecret(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b);let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;}
function b64(a){let s="";for(let i=0;i<a.length;i++)s+=String.fromCharCode(a[i]);return btoa(s);}
export async function onRequestPost({request,env}){
 if(!env?.DB||!env.MIGRATION_SECRET||!env.DATA_ENCRYPTION_KEY)return out({success:false,message:"D1 writer is not configured."},503);
 if(!eqSecret(request.headers.get("X-Migration-Secret")||"",String(env.MIGRATION_SECRET)))return out({success:false,message:"Unauthorized."},401);
 let body;try{body=await request.json();}catch(_){return out({success:false,message:"Invalid JSON."},400);}
 const c=String(body?.collection||""), records=body?.records, deletes=body?.deleteIds;
 if(!COLLECTIONS.has(c)||!Array.isArray(records)||records.length>MAX_RECORDS||!Array.isArray(deletes)||deletes.length>MAX_RECORDS)return out({success:false,message:"Invalid write batch."},400);
 let key;try{const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(String(env.DATA_ENCRYPTION_KEY)));key=await crypto.subtle.importKey("raw",digest,{name:"AES-GCM"},false,["encrypt"]);}catch(_){return out({success:false,message:"Encryption unavailable."},503);}
 const stmts=[];let bytes=0;
 for(const item of records){
  if(!item||typeof item!=="object"||!item.payload||typeof item.payload!=="object"||Array.isArray(item.payload))return out({success:false,message:"Invalid record."},400);
  const id=String(item.id||"").trim();if(!id||id.length>200)return out({success:false,message:"Invalid record ID."},400);
  const raw=JSON.stringify(item.payload), n=new TextEncoder().encode(raw).length;bytes+=n;if(n>MAX_RECORD_BYTES||bytes>MAX_BYTES)return out({success:false,message:"Write batch too large."},413);
  try{const iv=crypto.getRandomValues(new Uint8Array(12));const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(raw));const envelope=JSON.stringify({_encryption:"A256GCM",iv:b64(iv),ciphertext:b64(new Uint8Array(cipher))});
   stmts.push(env.DB.prepare(`INSERT INTO app_records(collection,record_id,staff_id,bank_name,branch_name,record_type,created_at,updated_at,payload_json) VALUES(?,?,?,?,?,?,?,datetime('now'),?) ON CONFLICT(collection,record_id) DO UPDATE SET staff_id=excluded.staff_id,bank_name=excluded.bank_name,branch_name=excluded.branch_name,record_type=excluded.record_type,created_at=excluded.created_at,updated_at=datetime('now'),payload_json=excluded.payload_json`).bind(c,id,String(item.staffId||"").slice(0,200)||null,String(item.bankName||"").slice(0,200)||null,String(item.branchName||"").slice(0,200)||null,String(item.recordType||c).slice(0,100),String(item.createdAt||"").slice(0,50)||null,envelope));
  }catch(_){return out({success:false,message:"Encryption failed; batch not saved."},503);}
 }
 for(const id0 of deletes){const id=String(id0||"").trim();if(!id||id.length>200)return out({success:false,message:"Invalid delete ID."},400);stmts.push(env.DB.prepare("DELETE FROM app_records WHERE collection=? AND record_id=?").bind(c,id));}
 try{if(stmts.length)await env.DB.batch(stmts);return out({success:true,collection:c,upserted:records.length,deleted:deletes.length});}catch(_){return out({success:false,message:"D1 write failed; no success reported."},503);}
}

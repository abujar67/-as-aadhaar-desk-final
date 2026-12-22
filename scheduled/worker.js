// Standalone Worker helpers: intentionally self-contained for Cloudflare Dashboard deployment.
function bytesToB64(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}
function bytesFromB64(value) {
  const raw = atob(value);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
async function decryptPayload(env, payloadJson) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(env.DATA_ENCRYPTION_KEY)));
  const key = await crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["decrypt"]);
  const envelope = JSON.parse(payloadJson);
  if (!envelope || envelope._encryption !== "A256GCM") throw new Error("Invalid encrypted record.");
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytesFromB64(envelope.iv) }, key, bytesFromB64(envelope.ciphertext));
  return JSON.parse(new TextDecoder().decode(clear));
}
async function encryptPayload(env, object) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(env.DATA_ENCRYPTION_KEY)));
  const key = await crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(object)));
  return JSON.stringify({ _encryption: "A256GCM", iv: bytesToB64(iv), ciphertext: bytesToB64(new Uint8Array(cipher)) });
}
function telegramText(event, lines = []) {
  const clean = value => String(value == null ? "" : value).replace(/[<>]/g, "").slice(0, 250);
  return ["AS AADHAAR DESK", clean(event), ...lines.map(clean)].filter(Boolean).join("\n").slice(0, 3500);
}
async function sendTelegramMessage(env, chatVariable, event, lines = []) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(env?.[chatVariable] || "").trim();
  if (!token || !chatId) return { configured: false, sent: false };
  try {
    const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: telegramText(event, lines), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000)
    });
    let data = {};
    try { data = await response.json(); } catch (_) {}
    return { configured: true, sent: response.ok && data.ok === true, error: data.ok === true ? "" : String(data.description || ("HTTP " + response.status)).slice(0, 220) };
  } catch (error) {
    return { configured: true, sent: false, error: String(error?.message || "Network error").slice(0, 220) };
  }
}
async function notifyTelegram(env, event, lines = []) {
  return sendTelegramMessage(env, "TELEGRAM_PERSONAL_CHAT_ID", event, lines);
}
async function notifyGroupTelegram(env, event, lines = []) {
  return sendTelegramMessage(env, "TELEGRAM_GROUP_CHAT_ID", event, lines);
}
async function sendTelegramFile(env, chatVariable, file, caption = "", fileName = "bgl-slip") {
  const token = String(env?.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(env?.[chatVariable] || "").trim();
  if (!token || !chatId) return { configured: false, sent: false };
  try {
    const form = new FormData();
    form.append("chat_id", chatId);
    if (caption) form.append("caption", String(caption).slice(0, 900));
    const mime = String(file?.mimeType || "application/octet-stream");
    const isPhoto = mime.startsWith("image/");
    form.append(isPhoto ? "photo" : "document", new Blob([file.bytes], { type: mime }), String(fileName || "bgl-slip").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100));
    const response = await fetch("https://api.telegram.org/bot" + token + "/" + (isPhoto ? "sendPhoto" : "sendDocument"), {
      method: "POST", body: form, signal: AbortSignal.timeout(20000)
    });
    let data = {};
    try { data = await response.json(); } catch (_) {}
    return { configured: true, sent: response.ok && data.ok === true };
  } catch (_) {
    return { configured: true, sent: false };
  }
}
async function driveAccessToken(env) {
  const row = await env.DB.prepare("SELECT payload_json FROM app_drive_oauth_tokens WHERE id=1").first();
  if (!row) throw new Error("Google Drive is not connected. Admin must connect Drive first.");
  const credentials = await decryptPayload(env, row.payload_json);
  if (!credentials.refreshToken) throw new Error("Google Drive authorization must be renewed by Admin.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: String(env.GOOGLE_DRIVE_CLIENT_ID),
      client_secret: String(env.GOOGLE_DRIVE_CLIENT_SECRET),
      refresh_token: credentials.refreshToken,
      grant_type: "refresh_token"
    }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("Google Drive token refresh failed. Admin must reconnect Drive.");
  const token = await response.json();
  if (!token.access_token) throw new Error("Google Drive returned no access token.");
  if (token.refresh_token) {
    const payload = await encryptPayload(env, { ...credentials, refreshToken: token.refresh_token });
    await env.DB.prepare("UPDATE app_drive_oauth_tokens SET payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=1").bind(payload).run();
  }
  return token.access_token;
}

const tz="Asia/Kolkata";
const parts=d=>Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit",weekday:"short"}).formatToParts(d).map(p=>[p.type,p.value]));
const date=p=>p.year+"-"+p.month+"-"+p.day;
async function entries(env){
 const result=[];let last="";
 while(true){const q=await env.DB.prepare("SELECT record_id,payload_json FROM app_records WHERE collection='entries' AND record_id>? ORDER BY record_id LIMIT 100").bind(last).all();if(!q.results?.length)break;
 for(const r of q.results){result.push(await decryptPayload(env,r.payload_json));last=r.record_id;}if(q.results.length<100)break;}
 return result;
}
function money(value){
 return "₹"+(Number(value)||0).toLocaleString("en-IN",{maximumFractionDigits:2});
}
function countBankEntries(records){
 return records.reduce((sum,e)=>sum+(e.bankRecordMode==="aggregate"&&Number.isSafeInteger(Number(e.legacyBankEntryCount))&&Number(e.legacyBankEntryCount)>0?Number(e.legacyBankEntryCount):1),0);
}
function bglBalanceLabel(balance){
 if(balance>0)return "DUE "+money(balance);
 if(balance<0)return "EXTRA "+money(Math.abs(balance));
 return "CLEAR";
}
function summary(rows,day){
 const agentRows=rows.filter(e=>e.type==="agent");
 const bankRows=rows.filter(e=>e.type==="bank");
 const bglRows=rows.filter(e=>e.type==="bgl");
 const validAssociates=agentRows.filter(e=>String(e.status||"").toLowerCase()!=="rejected");
 const rejected=agentRows.filter(e=>String(e.status||"").toLowerCase()==="rejected");
 const bankCount=countBankEntries(bankRows);
 const associateCount=validAssociates.length;
 const rejectCount=rejected.length;
 const totalCount=bankCount+associateCount+rejectCount;
 const byAssociate=new Map();
 for(const e of agentRows){
   const name=String(e.agentName||e.associateName||"Unknown Associate").trim()||"Unknown Associate";
   const key=name.toLocaleLowerCase();
   const item=byAssociate.get(key)||{name,entry:0,reject:0};
   if(String(e.status||"").toLowerCase()==="rejected")item.reject++;
   else item.entry++;
   byAssociate.set(key,item);
 }
 const bglAmount=bglRows.reduce((sum,e)=>sum+(Number(e.bglAmount)||0),0);
 const deposit=bglRows.reduce((sum,e)=>sum+(Number(e.bglDeposit)||0),0);
 const balance=bglAmount-deposit;
 const lines=[
   "A.S. AADHAAR DESK",
   "DAILY ENTRY REPORT",
   "Date: "+day,
   "",
   "1. ENTRY SUMMARY",
   "Bank Entry: "+bankCount,
   "Associate Entry: "+associateCount,
   "Reject Entry: "+rejectCount,
   "Total Entry: "+totalCount,
   "",
   "2. ASSOCIATE WISE ENTRY / REJECT"
 ];
 const associates=Array.from(byAssociate.values()).sort((a,b)=>a.name.localeCompare(b.name));
 if(associates.length){
   for(const a of associates)lines.push(a.name+" — Entry: "+a.entry+" | Reject: "+a.reject);
 }else lines.push("No Associate Entry");
 lines.push("","3. BGL ACCOUNT","BGL Amount: "+money(bglAmount),"Deposit: "+money(deposit),bglBalanceLabel(balance));
 return lines;
}
async function once(env,key,run){
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS app_scheduled_jobs (job_key TEXT PRIMARY KEY, completed_at TEXT)").run();
 if(await env.DB.prepare("SELECT 1 FROM app_scheduled_jobs WHERE job_key=?").bind(key).first())return;
 await run();
 await env.DB.prepare("INSERT OR IGNORE INTO app_scheduled_jobs VALUES(?,datetime('now'))").bind(key).run();
}
async function sendDailyReport(env,day,rows){
 await once(env,"daily:"+day,async()=>{
   const result=await notifyGroupTelegram(env,"DAILY REPORT "+day,summary(rows,day));
   if(!result.sent)throw Error("Group Telegram daily report delivery failed or group chat is not configured.");
   const bgl=rows.filter(e=>String(e.type||"").toLowerCase()==="bgl"&&e.bglPhotoFileId);
   if(!bgl.length){
     await notifyGroupTelegram(env,"BGL SLIP UPDATE",["No BGL slip photo was uploaded for "+day+"."]);
     return;
   }
   let accessToken="";
   try { accessToken=await driveAccessToken(env); } catch (_) {
     await notifyGroupTelegram(env,"BGL SLIP PHOTO WARNING",["Daily report was sent, but Google Drive access failed. BGL slip photos could not be attached."]);
     return;
   }
   let failed=0,sent=0;
   for(const entry of bgl){
     try{
       const meta=await env.DB.prepare("SELECT mime_type,file_name FROM app_bgl_drive_uploads WHERE entry_id=? AND status='DONE'").bind(String(entry.id||"")).first();
       const response=await fetch("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(String(entry.bglPhotoFileId))+"?alt=media",{headers:{Authorization:"Bearer "+accessToken},signal:AbortSignal.timeout(20000)});
       if(!response.ok)throw Error("Drive file fetch failed");
       const bytes=new Uint8Array(await response.arrayBuffer());
       if(!bytes.length||bytes.length>5*1024*1024)throw Error("BGL slip size is invalid");
       const caption=["BGL SLIP — "+day,"Bank: "+String(entry.bankName||entry.bank||"").slice(0,100),"Branch: "+String(entry.branchName||entry.branch||"").slice(0,100),"Amount: ₹"+Number(entry.bglAmount||0),"Deposit: ₹"+Number(entry.bglDeposit||0),bglBalanceLabel(Number(entry.bglAmount||0)-Number(entry.bglDeposit||0))].join("\n");
       const delivered=await sendTelegramFile(env,"TELEGRAM_GROUP_CHAT_ID",{bytes,mimeType:meta?.mime_type||"application/pdf"},caption,meta?.file_name||entry.slipName||"bgl-slip");
       if(delivered.sent)sent++;else failed++;
     }catch(_){failed++;}
   }
   if(failed)await notifyGroupTelegram(env,"BGL SLIP DELIVERY WARNING",["Slip photos sent: "+sent,"Slip photos failed: "+failed,"Please check Drive and Telegram group permissions."]);
 });
}
async function uploadDriveBackup(env,day,backupJson){
 const accessToken=await driveAccessToken(env);
 const folderId="1Xe3Po7mD8Tj_M8Df2nz_m0KSSRsd5I-x";
 const fileName="A-S-Aadhaar-Desk-D1-Backup-"+day+".json";
 const boundary="as_aadhaar_backup_"+crypto.randomUUID().replace(/-/g,"");
 const metadata=JSON.stringify({name:fileName,mimeType:"application/json",parents:[folderId]});
 const body=new Blob([
   "--"+boundary+"\\r\\nContent-Type: application/json; charset=UTF-8\\r\\n\\r\\n",
   metadata,
   "\\r\\n--"+boundary+"\\r\\nContent-Type: application/json; charset=UTF-8\\r\\n\\r\\n",
   backupJson,
   "\\r\\n--"+boundary+"--"
 ]);
 const response=await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,parents",{
   method:"POST",
   headers:{Authorization:"Bearer "+accessToken,"Content-Type":"multipart/related; boundary="+boundary},
   body,
   signal:AbortSignal.timeout(60000)
 });
 const result=await response.json().catch(()=>({}));
 if(!response.ok||!result.id)throw Error("Google Drive backup upload failed: "+String(result.error?.message||response.status).slice(0,180));
 const verify=await fetch("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(result.id)+"?fields=id,name,parents,mimeType",{
   headers:{Authorization:"Bearer "+accessToken},signal:AbortSignal.timeout(20000)
 });
 const checked=await verify.json().catch(()=>({}));
 if(!verify.ok||checked.id!==result.id||!Array.isArray(checked.parents)||!checked.parents.includes(folderId))throw Error("Google Drive backup verification failed.");
 return {id:result.id,name:result.name};
}
async function backup(env,day){
 const tables={};for(const name of ["app_records","app_sheet_sync_outbox","app_audit_log","app_sessions","app_login_attempts","app_auth_credentials","app_auth_login_attempts","app_drive_oauth_tokens","app_bgl_drive_uploads","app_migration_state","app_scheduled_jobs"]){try{tables[name]=(await env.DB.prepare("SELECT * FROM "+name).all()).results||[];}catch(e){if(!String(e).includes("no such table"))throw e;}}
 const backupJson=JSON.stringify({createdAt:new Date().toISOString(),date:day,format:"as-aadhaar-desk-d1-backup-v1",tables});
 const saved=await uploadDriveBackup(env,day,backupJson);
 const alert=await notifyTelegram(env,"Daily D1 backup",["Status: SUCCESS","Date: "+day,"Google Drive file: "+saved.name,"File ID: "+saved.id]);
 if(!alert.sent)throw Error("Backup saved and verified, but Personal Telegram alert failed.");
}
export default {async scheduled(event,env){
 const now=new Date(event.scheduledTime||Date.now()),p=parts(now),day=date(p);
 if(now.getUTCHours()===21&&now.getUTCMinutes()===0){await once(env,"backup:"+day,()=>backup(env,day));return;}
 if(now.getUTCHours()!==15||now.getUTCMinutes()!==30)return;
 const all=await entries(env),key=e=>String(e.dateKey||"").slice(0,10);
 await sendDailyReport(env,day,all.filter(e=>key(e)===day));
}};

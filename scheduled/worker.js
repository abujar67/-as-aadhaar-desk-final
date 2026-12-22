import {decryptPayload} from "../functions/api/auth.js";
import {notifyTelegram,notifyGroupTelegram,sendTelegramFile} from "../functions/api/telegram-notify.js";
import {driveAccessToken} from "../lib/google-drive-auth.js";
const tz="Asia/Kolkata";
const parts=d=>Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit",weekday:"short"}).formatToParts(d).map(p=>[p.type,p.value]));
const date=p=>p.year+"-"+p.month+"-"+p.day;
async function entries(env){
 const result=[];let last="";
 while(true){const q=await env.DB.prepare("SELECT record_id,payload_json FROM app_records WHERE collection='entries' AND record_id>? ORDER BY record_id LIMIT 100").bind(last).all();if(!q.results?.length)break;
 for(const r of q.results){result.push(await decryptPayload(env,r.payload_json));last=r.record_id;}if(q.results.length<100)break;}
 return result;
}
function summary(rows){
 const s={associate:0,executed:0,rejected:0,bank:0,bankAmount:0,bgl:0,bglAmount:0,deposit:0,expenses:0};
 for(const e of rows){if(e.type==="agent"){s.associate++;if(e.status==="Executed")s.executed++;if(e.status==="Rejected")s.rejected++;}
 else if(e.type==="bank"){s.bank++;s.bankAmount+=Number(e.amount)||0;}
 else if(e.type==="bgl"){s.bgl++;s.bglAmount+=Number(e.bglAmount)||0;s.deposit+=Number(e.bglDeposit)||0;}
 else if(e.type==="expense")s.expenses+=Number(e.total)||0;}
 return ["Total entries: "+rows.length,"Associate: "+s.associate+" / Executed: "+s.executed+" / Rejected: "+s.rejected,"Bank: "+s.bank+" / ₹"+s.bankAmount,"BGL: "+s.bgl+" / ₹"+s.bglAmount,"Deposit: ₹"+s.deposit,"BGL Due: ₹"+(s.bglAmount-s.deposit),"Expenses: ₹"+s.expenses];
}
async function once(env,key,run){
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS app_scheduled_jobs (job_key TEXT PRIMARY KEY, completed_at TEXT)").run();
 if(await env.DB.prepare("SELECT 1 FROM app_scheduled_jobs WHERE job_key=?").bind(key).first())return;
 await run();
 await env.DB.prepare("INSERT OR IGNORE INTO app_scheduled_jobs VALUES(?,datetime('now'))").bind(key).run();
}
async function sendDailyReport(env,day,rows){
 await once(env,"daily:"+day,async()=>{
   const result=await notifyGroupTelegram(env,"DAILY REPORT "+day,summary(rows));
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
       const caption=["BGL SLIP — "+day,"Bank: "+String(entry.bankName||entry.bank||"").slice(0,100),"Branch: "+String(entry.branchName||entry.branch||"").slice(0,100),"Amount: ₹"+Number(entry.bglAmount||0),"Deposit: ₹"+Number(entry.bglDeposit||0),"Due: ₹"+(Number(entry.bglAmount||0)-Number(entry.bglDeposit||0))].join("\n");
       const delivered=await sendTelegramFile(env,"TELEGRAM_GROUP_CHAT_ID",{bytes,mimeType:meta?.mime_type||"application/pdf"},caption,meta?.file_name||entry.slipName||"bgl-slip");
       if(delivered.sent)sent++;else failed++;
     }catch(_){failed++;}
   }
   if(failed)await notifyGroupTelegram(env,"BGL SLIP DELIVERY WARNING",["Slip photos sent: "+sent,"Slip photos failed: "+failed,"Please check Drive and Telegram group permissions."]);
 });
}
async function backup(env,day){
 if(!env.BACKUP_BUCKET)throw Error("Private R2 bucket binding missing");
 const tables={};for(const name of ["app_records","app_sheet_sync_outbox","app_audit_log","app_sessions","app_login_attempts"]){try{tables[name]=(await env.DB.prepare("SELECT * FROM "+name).all()).results||[];}catch(e){if(!String(e).includes("no such table"))throw e;}}
 const key="daily/"+day+"/d1-backup.json";
 await env.BACKUP_BUCKET.put(key,JSON.stringify({createdAt:new Date().toISOString(),tables}),{httpMetadata:{contentType:"application/json"}});
 if(!await env.BACKUP_BUCKET.head(key))throw Error("Backup verification failed");
 await notifyTelegram(env,"Daily D1 backup",["Saved to private R2: "+day]);
}
export default {async scheduled(event,env){
 const now=new Date(event.scheduledTime||Date.now()),p=parts(now),day=date(p);
 if(now.getUTCHours()===21&&now.getUTCMinutes()===0){await once(env,"backup:"+day,()=>backup(env,day));return;}
 if(now.getUTCHours()!==15||now.getUTCMinutes()!==30)return;
 const all=await entries(env),key=e=>String(e.dateKey||"").slice(0,10);
 await sendDailyReport(env,day,all.filter(e=>key(e)===day));
}};

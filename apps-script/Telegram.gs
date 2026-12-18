// AS Aadhaar Desk — fresh standalone Telegram notification module.
// Script Properties required: TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID.

const TELEGRAM_BOT_TOKEN_PROPERTY = "TELEGRAM_BOT_TOKEN";
const TELEGRAM_ADMIN_CHAT_ID_PROPERTY = "TELEGRAM_ADMIN_CHAT_ID";
const TELEGRAM_LOG_SHEET = "TelegramNotificationLog";

function telegramNow_() {
  return Utilities.formatDate(new Date(), "Asia/Kolkata", "dd MMM yyyy, hh:mm:ss a");
}
function telegramText_(value, limit) {
  return String(value == null ? "" : value).replace(/[<>]/g, "").replace(/[\r\n]+/g, " ").slice(0, limit || 200);
}
function telegramLog_(status, event, messageId, errorText) {
  try {
    const sheet = getOrCreateLogSheet_(TELEGRAM_LOG_SHEET, ["Timestamp", "Status", "Event", "Telegram Message ID", "Error"]);
    sheet.appendRow([new Date(), status, telegramText_(event, 100), String(messageId || ""), telegramText_(errorText, 500)]);
  } catch (error) { console.error("Telegram log write failed: " + error); }
}
function telegramSendMessage_(message) {
  const text = String(message == null ? "" : message).trim();
  if (!text) { telegramLog_("SKIPPED", "Empty message", "", "Message body was empty."); return false; }
  const props = PropertiesService.getScriptProperties();
  const token = String(props.getProperty(TELEGRAM_BOT_TOKEN_PROPERTY) || "").trim();
  const chatId = String(props.getProperty(TELEGRAM_ADMIN_CHAT_ID_PROPERTY) || "").trim();
  if (!token || !chatId) {
    telegramLog_("FAILED", "Configuration", "", "Missing Telegram bot token or admin chat ID.");
    console.error("Telegram configuration missing."); return false;
  }
  let lastError = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
        method: "post", contentType: "application/json",
        payload: JSON.stringify({chat_id:chatId, text:text, disable_web_page_preview:true}),
        muteHttpExceptions: true
      });
      const result = JSON.parse(response.getContentText() || "{}");
      if (response.getResponseCode() >= 200 && response.getResponseCode() < 300 && result.ok) {
        const id = result.result && result.result.message_id || "";
        telegramLog_("SENT", text.split(/\r?\n/)[0], id, "");
        console.log("Telegram sent; attempt=" + attempt + "; message_id=" + id); return true;
      }
      lastError = result.description || ("HTTP " + response.getResponseCode());
    } catch (error) { lastError = error && error.message ? error.message : String(error); }
    console.error("Telegram attempt " + attempt + " failed: " + lastError);
    if (attempt === 1) Utilities.sleep(1000);
  }
  telegramLog_("FAILED", text.split(/\r?\n/)[0], "", lastError);
  return false;
}
function telegramSendSlip_(dataUrl, fileName, caption) {
  const props = PropertiesService.getScriptProperties();
  const token = String(props.getProperty(TELEGRAM_BOT_TOKEN_PROPERTY) || "").trim();
  const chatId = String(props.getProperty(TELEGRAM_ADMIN_CHAT_ID_PROPERTY) || "").trim();
  if (!token || !chatId) { telegramLog_("FAILED", "BGL slip", "", "Missing Telegram configuration."); return false; }
  try {
    const raw = String(dataUrl || "").trim().replace(/^["']|["']$/g, "");
    const comma = raw.indexOf(",");
    if (comma < 0 || raw.slice(0,5).toLowerCase() !== "data:" || !/;base64$/i.test(raw.slice(0,comma))) throw new Error("Invalid BGL slip data URL.");
    const mime = raw.slice(5,comma).split(";")[0].trim().toLowerCase();
    const base64 = raw.slice(comma+1).replace(/\s/g,"");
    if (!mime || !base64) throw new Error("BGL slip is empty.");
    const blob = Utilities.newBlob(Utilities.base64Decode(base64), mime, fileName || "BGL-Slip");
    const photo = mime.indexOf("image/") === 0;
    const response = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/" + (photo ? "sendPhoto" : "sendDocument"), {
      method:"post", payload:{chat_id:chatId, [photo ? "photo" : "document"]:blob, caption:String(caption || "").slice(0,1000)}, muteHttpExceptions:true
    });
    const result = JSON.parse(response.getContentText() || "{}");
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300 || !result.ok) throw new Error(result.description || "Telegram file upload failed.");
    telegramLog_("SENT", "BGL slip", result.result && result.result.message_id || "", ""); return true;
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    telegramLog_("FAILED", "BGL slip", "", message);
    telegramSendMessage_("⚠️ BGL slip attachment failed. " + telegramText_(message,180) + "\n" + telegramText_(caption,700));
    return false;
  }
}
function telegramEntryMessage_(item, user, isNew) {
  const lines = [(isNew ? "🆕 NEW " : "✏️ UPDATED ") + (item.type === "agent" ? "ASSOCIATE ENTRY" : item.type === "bank" ? "BANK ENTRY" : String(item.type || "ENTRY").toUpperCase())];
  if (item.customerName) lines.push("Customer: " + telegramText_(item.customerName,100));
  if (item.agentName || item.associateName) lines.push("Associate: " + telegramText_(item.agentName || item.associateName,100));
  if (item.status) lines.push("Status: " + telegramText_(item.status,40));
  if (item.type === "bgl") {
    lines.push("BGL Amount: ₹" + (Number(item.bglAmount)||0).toFixed(2), "BGL Deposit: ₹" + (Number(item.bglDeposit)||0).toFixed(2), "Slip: " + telegramText_(item.slipName || (item.slipData ? "Attached" : "Not attached"),100));
  } else if (item.type === "expense") {
    lines.push("Welfare: ₹" + (Number(item.welfare)||0).toFixed(2), "Fuel: ₹" + (Number(item.fuel)||0).toFixed(2), "Stationery: ₹" + (Number(item.stationery)||0).toFixed(2), "Total: ₹" + (Number(item.total)||0).toFixed(2));
  } else if (Array.isArray(item.workDetails)) {
    lines.push("Work: " + telegramText_(item.workDetails.map(function(x){return typeof x==="string"?x:x&&(x.label||x.name||x.value)||"";}).filter(Boolean).join(", "),220));
  } else if (item.workDetails) lines.push("Work: " + telegramText_(item.workDetails,220));
  lines.push("Staff: " + telegramText_(item.staffName || user.name || "Unknown",80));
  lines.push("Bank: " + telegramText_(item.bankName || user.bankName || "—",80));
  lines.push("Branch: " + telegramText_(item.branchName || user.branchName || "—",80));
  lines.push("Entry ID: " + telegramText_(item.id,100), "Time: " + telegramNow_());
  return lines.join("\n");
}
function telegramNotifyEntries_(before, after, user, includeDeletes) {
  const oldMap = new Map((before||[]).map(function(x){return [String(x.id||""),x];}));
  const newMap = new Map((after||[]).map(function(x){return [String(x.id||""),x];}));
  newMap.forEach(function(item,id){
    if (!id) return;
    const prior = oldMap.get(id);
    if (!prior || JSON.stringify(prior)!==JSON.stringify(item)) {
      const message = telegramEntryMessage_(item,user,!prior);
      if (item.type==="bgl" && item.slipData && !prior) telegramSendSlip_(item.slipData,item.slipName||"BGL-Slip",message);
      else telegramSendMessage_(message);
    }
  });
  if (includeDeletes) oldMap.forEach(function(item,id){if(id&&!newMap.has(id))telegramSendMessage_("🗑 ENTRY DELETED\nType: "+telegramText_(item.type||"Entry",40)+"\nEntry ID: "+id+"\nTime: "+telegramNow_());});
}
function telegramNotifyPayments_(before, after, user, includeDeletes) {
  const oldMap=new Map((before||[]).map(function(x){return [String(x.id||""),x];}));
  const newMap=new Map((after||[]).map(function(x){return [String(x.id||""),x];}));
  newMap.forEach(function(item,id){
    if(!id)return; const prior=oldMap.get(id);
    if(!prior||JSON.stringify(prior)!==JSON.stringify(item)) telegramSendMessage_((prior?"✏️ ASSOCIATE PAYMENT UPDATED":"💳 NEW ASSOCIATE PAYMENT")+"\nAssociate: "+telegramText_(item.agentName||item.associateName||"Not specified",100)+"\nAmount: ₹"+Number(item.amount||item.paymentAmount||0).toFixed(2)+"\nPayment ID: "+id+"\nRecorded by: "+telegramText_(user.name||"Unknown",80)+"\nTime: "+telegramNow_());
  });
  if(includeDeletes)oldMap.forEach(function(item,id){if(id&&!newMap.has(id))telegramSendMessage_("🗑 ASSOCIATE PAYMENT REMOVED\nPayment ID: "+id+"\nTime: "+telegramNow_());});
}
function telegramNotifyStaffChanges_(before,after,includeDeletes) {
  const oldMap=new Map((before||[]).map(function(x){return [String(x.id||x.mobileNumber||""),x];}));
  const newMap=new Map((after||[]).map(function(x){return [String(x.id||x.mobileNumber||""),x];}));
  newMap.forEach(function(member,id){
    const prior=oldMap.get(id);
    if(!prior)telegramSendMessage_("👤 STAFF ADDED\nName: "+telegramText_(member.name,100)+"\nStaff ID: "+telegramText_(member.customId||member.id,60)+"\nMobile: "+telegramText_(member.mobileNumber||member.id,30)+"\nTime: "+telegramNow_());
    else if(prior.status!=="Deleted"&&member.status==="Deleted")telegramSendMessage_("🗑 STAFF ARCHIVED\nName: "+telegramText_(member.name,100)+"\nStaff ID: "+telegramText_(member.customId||member.id,60)+"\nTime: "+telegramNow_());
  });
  if(includeDeletes)oldMap.forEach(function(member,id){if(!newMap.has(id))telegramSendMessage_("🗑 STAFF REMOVED\nName: "+telegramText_(member.name,100)+"\nStaff ID: "+telegramText_(member.customId||member.id,60)+"\nTime: "+telegramNow_());});
}
function telegramNotifyDataChanges_(before,after,user,includeDeletes) {
  telegramNotifyEntries_(before.entries||[],after.entries||[],user,includeDeletes);
  telegramNotifyPayments_(before.payments||[],after.payments||[],user,includeDeletes);
  telegramNotifyStaffChanges_(before.staff||[],after.staff||[],includeDeletes);
}
function telegramNotifySyncChanges_(beforeEntries,afterEntries,beforePayments,afterPayments,user,includeDeletes) {
  telegramNotifyEntries_(beforeEntries,afterEntries,user,includeDeletes);
  telegramNotifyPayments_(beforePayments,afterPayments,user,includeDeletes);
}
function telegramNotifyLogin_(user,request,status,reason) {
  const role=String(user.role||request.role||"STAFF").toUpperCase();
  return telegramSendMessage_((status==="SUCCESS"?"✅ LOGIN SUCCESS":"🚫 LOGIN FAILED")+"\nName: "+telegramText_(user.name||"Unknown",80)+"\nRole: "+role+"\nStaff ID: "+telegramText_(user.customId||user.id||request.staffId||"—",60)+"\nMobile: "+telegramText_(user.mobileNumber||request.mobileNumber||"—",30)+(reason?"\nReason: "+telegramText_(reason,160):"")+"\nDevice: "+telegramText_(request.userAgent||"Not available",180)+"\nTime: "+telegramNow_());
}
function telegramReport_(from,to,title) {
  const data=loadData_();
  const entries=(data.entries||[]).filter(function(x){const d=String(x.dateKey||"").slice(0,10);return d>=from&&d<=to;});
  const payments=(data.payments||[]).filter(function(x){const d=String(x.dateKey||x.date||"").slice(0,10);return d>=from&&d<=to;});
  const total=payments.reduce(function(sum,x){return sum+Number(x.amount||x.paymentAmount||0);},0);
  telegramSendMessage_(title+"\nPeriod: "+from+(from===to?"":" to "+to)+"\nTotal Entries: "+entries.length+"\nAssociate Entries: "+entries.filter(function(x){return x.type==="agent";}).length+"\nBank Entries: "+entries.filter(function(x){return x.type==="bank";}).length+"\nBGL Entries: "+entries.filter(function(x){return x.type==="bgl";}).length+"\nAssociate Payments: "+payments.length+"\nPayment Total: ₹"+total.toFixed(2));
}
function telegramDailyReport_(){const d=Utilities.formatDate(new Date(),"Asia/Kolkata","yyyy-MM-dd");telegramReport_(d,d,"📊 AS AADHAAR DESK DAILY REPORT");}
function telegramWeeklyReport_(){const end=new Date(),start=new Date(end);start.setDate(start.getDate()-6);telegramReport_(Utilities.formatDate(start,"Asia/Kolkata","yyyy-MM-dd"),Utilities.formatDate(end,"Asia/Kolkata","yyyy-MM-dd"),"📈 AS AADHAAR DESK WEEKLY REPORT");}
function telegramMonthlyReport_(){
  const today=new Date();if(Number(Utilities.formatDate(today,"Asia/Kolkata","d"))!==1)return;
  const previous=new Date(today.getFullYear(),today.getMonth()-1,1),month=Utilities.formatDate(previous,"Asia/Kolkata","yyyy-MM");
  const data=loadData_(),entries=(data.entries||[]).filter(function(x){return String(x.dateKey||"").slice(0,7)===month;}),payments=(data.payments||[]).filter(function(x){return String(x.dateKey||x.date||"").slice(0,7)===month;});
  const total=payments.reduce(function(sum,x){return sum+Number(x.amount||x.paymentAmount||0);},0);
  telegramSendMessage_("🗓 AS AADHAAR DESK MONTHLY REPORT\nMonth: "+month+"\nTotal Entries: "+entries.length+"\nAssociate Entries: "+entries.filter(function(x){return x.type==="agent";}).length+"\nBank Entries: "+entries.filter(function(x){return x.type==="bank";}).length+"\nBGL Entries: "+entries.filter(function(x){return x.type==="bgl";}).length+"\nAssociate Payments: "+payments.length+"\nPayment Total: ₹"+total.toFixed(2));
}
function setupTelegramNotifications(){
  const old=["sendDailyTelegramReport","sendWeeklyTelegramReport","sendMonthlyTelegramReport","telegramDailyReport_","telegramWeeklyReport_","telegramMonthlyReport_"];
  ScriptApp.getProjectTriggers().forEach(function(t){if(old.indexOf(t.getHandlerFunction())!==-1)ScriptApp.deleteTrigger(t);});
  ScriptApp.newTrigger("telegramDailyReport_").timeBased().everyDays(1).atHour(20).create();
  ScriptApp.newTrigger("telegramWeeklyReport_").timeBased().onWeekDay(ScriptApp.WeekDay.SATURDAY).atHour(20).create();
  ScriptApp.newTrigger("telegramMonthlyReport_").timeBased().everyDays(1).atHour(20).create();
  telegramSendMessage_("✅ AS Aadhaar Desk Telegram notifications are connected. Daily/weekly/monthly reports scheduled.");
}
function testTelegramNotification(){return telegramSendMessage_("✅ AS Aadhaar Desk Telegram test successful.\nTime: "+telegramNow_());}

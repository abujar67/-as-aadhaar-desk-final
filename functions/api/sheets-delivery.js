import { googleToken } from "./sheets-check.js";
import { decryptPayload } from "./auth.js";

const TAB="App Entries";
const HEAD=["Record ID","Date","Entry Type","Bank Name","Branch Name","Customer Name","Work","Customer Mobile","Associate Name","Status","Amount","BGL Amount","BGL Deposit","BGL Due","Staff ID","Remarks"];
export async function deliverEntries(env){
  const q=await env.DB.prepare("SELECT rowid AS slot,record_id,payload_json FROM app_sheet_sync_outbox WHERE collection='entries' AND status IN ('PENDING','RETRY') AND next_attempt_at<=datetime('now') ORDER BY rowid LIMIT 20").all();
  const rows=q.results||[];
  if(!rows.length)return {sent:0,pending:0};
  let sent=0;
  try{
    const token=await googleToken(env);
    const base="https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(env.GOOGLE_SPREADSHEET_ID);
    async function api(path,method="GET",body){
      const res=await fetch(base+path,{method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
      if(!res.ok)throw new Error("Sheets HTTP "+res.status);
      return res.json();
    }
    const meta=await api("?fields=sheets(properties(sheetId,title,gridProperties))");
    if(!(meta.sheets||[]).some(s=>s.properties.title===TAB)){
      try{await api(":batchUpdate","POST",{requests:[{addSheet:{properties:{title:TAB,gridProperties:{rowCount:100000,columnCount:16}}}}]});}
      catch(e){const again=await api("?fields=sheets(properties(title))");if(!(again.sheets||[]).some(s=>s.properties.title===TAB))throw e;}
    }
    const data=[{range:"'"+TAB+"'!A1:P1",values:[HEAD]}];
    for(const row of rows){
      const e=await decryptPayload(env,row.payload_json);
      const n=Number(row.slot)+1;
      if(!Number.isSafeInteger(n)||n>100000)throw new Error("App Entries capacity reached");
      const amount=Number(e.bglAmount)||0,deposit=Number(e.bglDeposit)||0;
      data.push({range:"'"+TAB+"'!A"+n+":P"+n,values:[[row.record_id,e.dateKey||"",e.type==="agent"?"Associate":e.type||"",e.bankName||"",e.branchName||"",e.customerName||"",Array.isArray(e.workDetails)?e.workDetails.join(", "):"",e.customerMobile||"",e.agentName||"",e.status||"",Number(e.amount)||0,amount,deposit,e.type==="bgl"?amount-deposit:0,e.staffId||"",e.remarks||""]]});
    }
    await api("/values:batchUpdate","POST",{valueInputOption:"RAW",data});
    for(const row of rows){
      const result=await env.DB.prepare("UPDATE app_sheet_sync_outbox SET status='SENT',sent_at=datetime('now'),updated_at=datetime('now'),last_error=NULL WHERE collection='entries' AND record_id=? AND payload_json=?").bind(row.record_id,row.payload_json).run();
      sent+=Number(result.meta?.changes||0);
    }
  }catch(e){
    for(const row of rows)await env.DB.prepare("UPDATE app_sheet_sync_outbox SET status='RETRY',attempts=attempts+1,next_attempt_at=datetime('now','+1 minute'),last_error=?,updated_at=datetime('now') WHERE collection='entries' AND record_id=? AND payload_json=? AND status!='SENT'").bind(String(e.message||"Delivery failed").slice(0,120),row.record_id,row.payload_json).run();
  }
  const pending=await env.DB.prepare("SELECT COUNT(*) AS n FROM app_sheet_sync_outbox WHERE collection='entries' AND status!='SENT'").first();
  return {sent,pending:Number(pending?.n||0)};
}

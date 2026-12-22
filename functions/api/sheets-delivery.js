import { googleToken } from "./sheets-check.js";
import { decryptPayload } from "./auth.js";

const TAB="Sheet1";
const HEAD="Submission ID|Respondent ID|Form ID|Submission Date|Entry Type|Customer Name|Work / Task|Customer Mobile|Amount|Remarks|Agent Name|Status|Legacy Bank Entry Count|Legacy Bank Amount|BGL Deposit|BGL Slip|Other Amount|BGL Amount|Date|Agent List|Payment Status|Paid Amount|Due Amount|Source Sheet|Source Row|Original Entry Type|Bank Record Mode|Bank Name|Branch Name".split("|");
const NEW_HEAD = ["Submission ID","Date","Customer name","Associate name clean","Branch","Bank","Source file","Source row","Row status","Entry type original","Associate name original","Name review","Status / category","Work / task"];
function isNewMaster(header) {
  return NEW_HEAD.every((h,i)=>String(header?.[i]||"").trim().toLowerCase()===h.toLowerCase());
}
function buildNewMasterRow(header, id, e) {
  const branch=String(e.branchName||e.branch||"").trim();
  const bank=String(e.bankName||e.bank||"").trim();
  if(!branch||!bank) throw new Error("Missing entry bank or branch");
  const type=e.type==="agent"?"Agent":e.type==="bank"?"Bank":e.type==="bgl"?"BGL":e.type==="expense"?"Expenses":"";
  if(!type) throw new Error("Unsupported entry type");
  const work=Array.isArray(e.workDetails)?e.workDetails.join(", "):String(e.workDetails||"");
  const customer=e.customerName||"", associate=e.agentName||e.associateName||"";
  const day=e.dateKey||e.timestamp||"", status=e.status||"";
  const payload=JSON.stringify(e);
  if(payload.length>45000)throw new Error("Entry too large for Sheets; original remains in D1");
  const values=Array(59).fill("");
  values[58]=payload;
  const first=[id,day,customer,associate,branch,bank,"AS Aadhaar Desk","","ENTRY",type,associate,"",status,work];
  first.forEach((v,i)=>values[i]=v);
  const fields={
    "SURI: Submission ID":id,"SURI: Submission Date":e.timestamp||day,"SURI: Entry Type":type,
    "SURI: Customer Name":customer,"SURI: Work / Task":work,"SURI: Customer Mobile":e.customerMobile||"",
    "SURI: Amount":type==="Bank"?(e.amount??""):"","SURI: Remarks":e.remarks||"",
    "SURI: Agent Name":associate,"SURI: Status":status,"SURI: BGL Deposit":type==="BGL"?(e.bglDeposit??""):"",
    "SURI: BGL Slip":e.bglSlipUrl||"","SURI: Other Amount":type==="Expenses"?(e.total??""):"",
    "SURI: BGL Amount":type==="BGL"?(e.bglAmount??""):"","SURI: Date":day,
    "SURI: Source Sheet":"AS Aadhaar Desk","SURI: Original Entry Type":type,
    "SURI: Bank Record Mode":type==="Bank"?"customer":"","SURI: Bank Name":bank,"SURI: Branch Name":branch,
    "BAZAR: Submission ID":id,"BAZAR: Submitted at":e.timestamp||day,
    "BAZAR: WORK INFORMATION":work,"BAZAR: CUSTOMER INFORMATION":type,
    "BAZAR: CUSTOMER NAME":customer,"BAZAR: A-NAME":associate,"BAZAR: MOBILE NUMBER":e.customerMobile||"",
    "BAZAR: AMOUNT":type==="Bank"?(e.amount??""):"","BAZAR: REMARKS":e.remarks||"",
    "BAZAR: BGL AMOUNT":type==="BGL"?(e.bglAmount??""):"",
    "BAZAR: BGL DEPOSIT":type==="BGL"?(e.bglDeposit??""):"","BAZAR: UPLOAD SLIP":e.bglSlipUrl||""
  };
  const prefix=branch.toUpperCase().includes("BAZAR")?"BAZAR:":branch.toUpperCase().includes("SURI")?"SURI:":"";
  if(!prefix)throw new Error("Unrecognized branch for master layout");
  header.forEach((h,i)=>{if(String(h).startsWith(prefix)&&Object.prototype.hasOwnProperty.call(fields,h))values[i]=fields[h];});
  return values;
}
async function queueUntrackedEntries(env){
  // Recover non-legacy D1 entries that predate the durable Sheet outbox.
  // Legacy imports are parked for review: never append historical rows blindly.
  const q=await env.DB.prepare(`
    SELECT r.record_id,r.payload_json
    FROM app_records r
    LEFT JOIN app_sheet_sync_outbox o
      ON o.collection='entries' AND o.record_id=r.record_id
    WHERE r.collection='entries' AND o.record_id IS NULL
    ORDER BY r.record_id
    LIMIT 100
  `).all();
  let queued=0,review=0;
  for(const row of q.results||[]){
    let value;
    try{value=await decryptPayload(env,row.payload_json);}
    catch(_){continue;}
    const legacy=value?.isLegacy===true;
    await env.DB.prepare(`
      INSERT OR IGNORE INTO app_sheet_sync_outbox
        (outbox_id,collection,record_id,payload_json,status,next_attempt_at,last_error)
      VALUES(?, 'entries', ?, ?, ?, datetime('now'), ?)
    `).bind(
      crypto.randomUUID(),row.record_id,row.payload_json,
      legacy?'REVIEW':'PENDING',
      legacy?'Legacy row requires source-row verification; not auto-appended to avoid duplicates.':null
    ).run();
    if(legacy)review++;else queued++;
  }
  return {queued,review};
}

async function markRowsRetry(env,rows,error){
  const message=String(error?.message||error||"Sheet delivery failed").slice(0,180);
  for(const row of rows){
    await env.DB.prepare(`
      UPDATE app_sheet_sync_outbox
      SET status='RETRY',attempts=attempts+1,
          next_attempt_at=datetime('now','+1 minute'),
          last_error=?,updated_at=datetime('now')
      WHERE collection='entries' AND record_id=? AND payload_json=? AND status!='SENT'
    `).bind(message,row.record_id,row.payload_json).run();
  }
}

async function deliverUnlocked(env){
  const recovery=await queueUntrackedEntries(env);
  const q=await env.DB.prepare(`
    SELECT rowid AS slot,record_id,payload_json
    FROM app_sheet_sync_outbox
    WHERE collection='entries' AND status IN ('PENDING','RETRY')
      AND COALESCE(next_attempt_at,datetime('now'))<=datetime('now')
    ORDER BY attempts ASC,rowid
    LIMIT 20
  `).all();
  const rows=q.results||[];
  if(!rows.length){
    const pending=await env.DB.prepare("SELECT COUNT(*) AS n FROM app_sheet_sync_outbox WHERE collection='entries' AND status!='SENT'").first();
    return {sent:0,pending:Number(pending?.n||0),recovered:recovery.queued,review:recovery.review};
  }
  let sent=0;
  try{
    const token=await googleToken(env);
    const base="https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(env.GOOGLE_SPREADSHEET_ID);
    async function api(path,method="GET",body){
      const res=await fetch(base+path,{
        method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
        ...(body?{body:JSON.stringify(body)}:{}),
        signal:AbortSignal.timeout(12000)
      });
      if(!res.ok){
        let detail="";
        try{detail=(await res.text()).slice(0,180);}catch(_){}
        throw new Error("Sheets HTTP "+res.status+(detail?": "+detail:""));
      }
      if(res.status===204)return {};
      return res.json();
    }
    const metadata=await api("?fields=sheets(properties(sheetId,title,gridProperties(columnCount)))");
    const tabInfo=(metadata.sheets||[]).map(x=>x.properties).find(x=>x?.title===TAB);
    if(!tabInfo)throw new Error("Master sheet tab missing");
    const columns=Number(tabInfo.gridProperties?.columnCount||0);
    const sheet=await api("/values/"+encodeURIComponent(columns>=59?"Sheet1!A:BG":"Sheet1!A:BF"));
    const values=sheet.values||[];
    const modern=isNewMaster(values[0]);
    if(modern){
      const expected=["SURI: Submission ID","SURI: Submission Date","SURI: Entry Type","SURI: Customer Name","SURI: Work / Task","SURI: Amount","SURI: BGL Amount","BAZAR: Submission ID","BAZAR: CUSTOMER NAME","BAZAR: A-NAME","BAZAR: AMOUNT"];
      if(expected.some(h=>!(values[0]||[]).includes(h)))throw new Error("Master source columns mismatch");
      const payloadHeader=String(values[0]?.[58]||"").trim();
      if(payloadHeader!=="App data JSON"){
        if(payloadHeader||values.slice(1).some(v=>v[58]))throw new Error("Master payload column occupied");
        if(columns<58)throw new Error("Master sheet columns missing");
        if(columns===58)await api(":batchUpdate","POST",{requests:[{appendDimension:{sheetId:tabInfo.sheetId,dimension:"COLUMNS",length:1}}]});
        await api("/values/"+encodeURIComponent("Sheet1!BG1")+"?valueInputOption=RAW","PUT",{values:[["App data JSON"]]});
        values[0][58]="App data JSON";
      }
    }
    if(!modern&&HEAD.some((h,i)=>String(values[0]?.[i]||"").trim().toLowerCase()!==h.toLowerCase()))throw new Error("Master header mismatch");
    const updates=[],delivered=[];
    for(const row of rows){
      try{
        const e=await decryptPayload(env,row.payload_json);
        if(e.isLegacy===true){
          await env.DB.prepare(`
            UPDATE app_sheet_sync_outbox
            SET status='REVIEW',next_attempt_at=datetime('now'),
                last_error='Legacy row requires source-row verification; not auto-appended to avoid duplicates.',
                updated_at=datetime('now')
            WHERE collection='entries' AND record_id=? AND payload_json=? AND status!='SENT'
          `).bind(row.record_id,row.payload_json).run();
          continue;
        }
        const matches=values.map((v,i)=>String(v[0])===row.record_id&&(modern?v[6]==="AS Aadhaar Desk":v[2]==="AS_AADHAAR_DESK")?i+1:0).filter(Boolean);
        if(modern&&values.slice(1).some(v=>String(v[0])===row.record_id&&v[6]!=="AS Aadhaar Desk"))throw new Error("Historical ID collision; review required");
        if(matches.length>1)throw new Error("Duplicate master record identity");
        if(e.deleted===true){
          if(matches.length)await api("/values/"+encodeURIComponent("Sheet1!A"+matches[0]+":"+(modern?"BG":"AC")+matches[0])+":clear","POST",{});
          delivered.push(row);continue;
        }
        const type=e.type==="agent"?"Agent":e.type==="bank"?"Bank":e.type==="bgl"?"BGL":e.type==="expense"?"Expenses":"";
        if(!type)throw new Error("Unsupported entry type: "+String(e.type||"unknown"));
        const v=modern?buildNewMasterRow(values[0],row.record_id,e):[row.record_id,"","AS_AADHAAR_DESK",e.timestamp||"",type,e.customerName||"",Array.isArray(e.workDetails)?e.workDetails.join(", "):"",e.customerMobile||"",e.type==="bank"?Number(e.amount)||0:"",e.remarks||"",e.agentName||"",e.status||"","","",e.type==="bgl"?Number(e.bglDeposit)||0:"",e.bglSlipUrl||"",e.type==="expense"?Number(e.total)||0:"",e.type==="bgl"?Number(e.bglAmount)||0:"",e.dateKey||"","","","","","AS Aadhaar Desk","",type,e.type==="bank"?"customer":"",e.bankName||"",e.branchName||""];
        if(matches.length)updates.push({range:"Sheet1!A"+matches[0]+":"+(modern?"BG":"AC")+matches[0],values:[v]});
        else await api("/values/"+encodeURIComponent(modern?"Sheet1!A:BG":"Sheet1!A:AC")+":append?valueInputOption=RAW&insertDataOption=INSERT_ROWS","POST",{values:[v]});
        delivered.push(row);
      }catch(rowError){
        // A malformed row must not block the remaining entries in this batch.
        await markRowsRetry(env,[row],rowError);
      }
    }
    if(updates.length)await api("/values:batchUpdate","POST",{valueInputOption:"RAW",data:updates});
    for(const row of delivered){
      const result=await env.DB.prepare(`
        UPDATE app_sheet_sync_outbox
        SET status='SENT',sent_at=datetime('now'),updated_at=datetime('now'),last_error=NULL
        WHERE collection='entries' AND record_id=? AND payload_json=?
      `).bind(row.record_id,row.payload_json).run();
      sent+=Number(result.meta?.changes||0);
    }
  }catch(error){
    // Shared authentication/metadata failures retry the batch; row-level
    // failures above have already been isolated and recorded independently.
    await markRowsRetry(env,rows,error);
  }
  const pending=await env.DB.prepare("SELECT COUNT(*) AS n FROM app_sheet_sync_outbox WHERE collection='entries' AND status!='SENT'").first();
  const review=await env.DB.prepare("SELECT COUNT(*) AS n FROM app_sheet_sync_outbox WHERE collection='entries' AND status='REVIEW'").first();
  return {sent,pending:Number(pending?.n||0),review:Number(review?.n||0),recovered:recovery.queued};
}

export async function deliverEntries(env){
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS app_sheet_delivery_lock (id INTEGER PRIMARY KEY, token TEXT NOT NULL, expires INTEGER NOT NULL)").run();
  const token=crypto.randomUUID();
  const lock=await env.DB.prepare("INSERT INTO app_sheet_delivery_lock(id,token,expires) VALUES(1,?,unixepoch()+600) ON CONFLICT(id) DO UPDATE SET token=excluded.token,expires=excluded.expires WHERE app_sheet_delivery_lock.expires<unixepoch()").bind(token).run();
  if(!lock.meta?.changes)return {busy:true};
  try{return await deliverUnlocked(env);}finally{await env.DB.prepare("DELETE FROM app_sheet_delivery_lock WHERE id=1 AND token=?").bind(token).run();}
}


export async function auditSheetEntries(env,{requeue=false}={}){
  const token=await googleToken(env);
  const base="https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(env.GOOGLE_SPREADSHEET_ID);
  const response=await fetch(base+"?fields=sheets(properties(sheetId,title,gridProperties(columnCount)))",{
    headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(15000)
  });
  if(!response.ok)throw new Error("Sheets metadata HTTP "+response.status);
  const metadata=await response.json();
  const tab=(metadata.sheets||[]).map(x=>x.properties).find(x=>x?.title===TAB);
  if(!tab)throw new Error("Master sheet tab missing");
  const columns=Number(tab.gridProperties?.columnCount||0);
  const range=columns>=59?"Sheet1!A:BG":"Sheet1!A:BF";
  const valuesResponse=await fetch(base+"/values/"+encodeURIComponent(range),{
    headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(20000)
  });
  if(!valuesResponse.ok)throw new Error("Sheets values HTTP "+valuesResponse.status);
  const values=(await valuesResponse.json()).values||[];
  const modern=isNewMaster(values[0]);
  if(!modern&&HEAD.some((h,i)=>String(values[0]?.[i]||"").trim().toLowerCase()!==h.toLowerCase()))throw new Error("Master header mismatch");
  if(modern){
    const expected=["SURI: Submission ID","SURI: Submission Date","SURI: Entry Type","SURI: Customer Name","SURI: Work / Task","SURI: Amount","SURI: BGL Amount","BAZAR: Submission ID","BAZAR: CUSTOMER NAME","BAZAR: A-NAME","BAZAR: AMOUNT"];
    if(expected.some(h=>!(values[0]||[]).includes(h)))throw new Error("Master source columns mismatch");
  }
  const sheetIds=new Set(),duplicates=new Set();
  for(const row of values.slice(1)){
    const marker=modern?row[6]:row[2];
    const id=String(row[0]||"").trim();
    if(!id||marker!==(modern?"AS Aadhaar Desk":"AS_AADHAAR_DESK"))continue;
    if(sheetIds.has(id))duplicates.add(id);
    sheetIds.add(id);
  }
  const d1Rows=await env.DB.prepare("SELECT record_id FROM app_records WHERE collection='entries' ORDER BY record_id").all();
  const d1Ids=new Set((d1Rows.results||[]).map(row=>String(row.record_id)));
  const missing=[...d1Ids].filter(id=>!sheetIds.has(id));
  const extra=[...sheetIds].filter(id=>!d1Ids.has(id));
  let queued=0,review=0;
  if(requeue&&missing.length){
    for(let offset=0;offset<missing.length;offset+=50){
      const ids=missing.slice(offset,offset+50),marks=ids.map(()=>"?").join(",");
      const rows=await env.DB.prepare("SELECT record_id,payload_json FROM app_records WHERE collection='entries' AND record_id IN ("+marks+")").bind(...ids).all();
      for(const row of rows.results||[]){
        let entry;
        try{entry=await decryptPayload(env,row.payload_json);}catch(_){continue;}
        const legacy=entry?.isLegacy===true;
        await env.DB.prepare(`
          INSERT INTO app_sheet_sync_outbox
            (outbox_id,collection,record_id,payload_json,status,next_attempt_at,last_error)
          VALUES(?, 'entries', ?, ?, ?, datetime('now'), ?)
          ON CONFLICT(collection,record_id) DO UPDATE SET
            payload_json=excluded.payload_json,status=excluded.status,attempts=0,
            next_attempt_at=datetime('now'),last_error=excluded.last_error,
            updated_at=datetime('now'),sent_at=NULL
        `).bind(
          crypto.randomUUID(),row.record_id,row.payload_json,
          legacy?"REVIEW":"PENDING",
          legacy?"Legacy row missing from Sheet; source-row verification required before append.":null
        ).run();
        if(legacy)review++;else queued++;
      }
    }
  }
  const statusRows=await env.DB.prepare("SELECT status,COUNT(*) AS total FROM app_sheet_sync_outbox WHERE collection='entries' GROUP BY status").all();
  const outbox={};for(const row of statusRows.results||[])outbox[String(row.status||"UNKNOWN")]=Number(row.total)||0;
  return {
    d1Count:d1Ids.size,sheetCount:sheetIds.size,missingCount:missing.length,
    duplicateIds:duplicates.size,extraSheetIds:extra.length,
    queued,reviewsCreated:review,outbox,layout:modern?"modern":"legacy"
  };
}

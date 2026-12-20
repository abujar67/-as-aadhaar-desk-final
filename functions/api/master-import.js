import { sessionFor } from "./auth.js";
import { googleToken } from "./sheets-check.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const norm=v=>String(v??"").trim().toLowerCase().replace(/\s+/g," ");
function date(v){
 if(typeof v==="number"&&v>=1&&v<100000)return new Date(Date.UTC(1899,11,30)+Math.floor(v)*86400000).toISOString().slice(0,10);
 const s=String(v??"").trim();let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[ T])/),y,a,b;
 if(m){[,y,a,b]=m;}else{m=s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:$|\s)/);if(!m)return null;[,b,a,y]=m;}
 const d=new Date(Date.UTC(+y,+a-1,+b));return d.getUTCFullYear()===+y&&d.getUTCMonth()===+a-1&&d.getUTCDate()===+b?d.toISOString().slice(0,10):null;
}
export async function onRequestPost({request,env}){
 try{
 if(!env.DB||!env.DATA_ENCRYPTION_KEY)return reply({success:false,message:"Database not configured"},503);
 const session=await sessionFor(request,env);
 if(session?.profile?.role!=="ADMIN")return reply({success:false,message:"Admin required"},403);
 const body=await request.json();
 if(body.action==="preflight"){
 const rows=await env.DB.prepare("SELECT collection,COUNT(*) AS total FROM app_records GROUP BY collection").all();
 const admin=await env.DB.prepare("SELECT COUNT(*) AS total FROM app_auth_credentials WHERE role='ADMIN' AND is_active=1").first();
 return reply({success:true,mode:"preflight",collections:rows.results,activeAdmins:admin.total,recordsChanged:false});
 }
 if(body.action!=="preview")return reply({success:false,message:"Only read-only checks enabled"},400);
 const token=await googleToken(env);
 const url="https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(env.GOOGLE_SPREADSHEET_ID)+"/values/"+encodeURIComponent("Sheet1!A:AC")+"?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER";
 const res=await fetch(url,{headers:{Authorization:"Bearer "+token}});
 if(!res.ok)return reply({success:false,message:"Sheet read failed",googleStatus:res.status},502);
 const values=(await res.json()).values||[],headers=(values[0]||[]).map(norm);
 const required=["submission id","form id","submission date","entry type","date","bank name","branch name","source sheet","source row","status","bank record mode"];
 const missing=required.filter(x=>!headers.includes(x));
 if(missing.length)return reply({success:false,missingHeaders:missing,recordsChanged:false},400);
 const counts={Associate:0,Bank:0,BGL:0,Unknown:0},branches=new Map(),seen=new Set(),issues={unknownType:0,missingBranch:0,invalidDate:0,duplicateCandidate:0,missingIdentity:0},statuses=new Map(),bankModes=new Map();
 let total=0,earliest=null,latest=null;const invalidDateRows=[],dateFallbackRows=[];
 for(const [index,row] of values.slice(1).entries()){
 if(!row.some(v=>String(v??"").trim()))continue;total++;
 const get=k=>row[headers.indexOf(k)];
 const type=({agent:"Associate",bank:"Bank",bgl:"BGL"})[norm(get("entry type"))]||"Unknown";counts[type]++;
 if(type==="Unknown")issues.unknownType++;
 const bank=norm(get("bank name")),branch=norm(get("branch name"));
 if(!bank||!branch)issues.missingBranch++;
 else{const key=bank+" / "+branch;const c=branches.get(key)||{Associate:0,Bank:0,BGL:0,Unknown:0};c[type]++;branches.set(key,c);}
 const rawDate=get("date");const fallback=norm(rawDate)===""||norm(rawDate)==="today";const d=date(fallback?get("submission date"):rawDate);
 if(fallback&&d)dateFallbackRows.push({row:index+2,originalDate:rawDate??"",resolvedDate:d,dateSource:"submission date"});
 if(!d){issues.invalidDate++;if(invalidDateRows.length<100)invalidDateRows.push(index+2);}else{if(!earliest||d<earliest)earliest=d;if(!latest||d>latest)latest=d;}
 const id=String(get("submission id")??"").trim(),form=String(get("form id")??"").trim(),source=String(get("source sheet")??"").trim(),sr=String(get("source row")??"").trim();
 const key=id?JSON.stringify([form,id]):source&&sr?JSON.stringify([source,sr]):null;
 if(!key)issues.missingIdentity++;else if(seen.has(key))issues.duplicateCandidate++;else seen.add(key);
 if(type==="Associate"){const s=norm(get("status"))||"(blank)";statuses.set(s,(statuses.get(s)||0)+1);}
 if(type==="Bank"){const s=norm(get("bank record mode"))||"(blank)";bankModes.set(s,(bankModes.get(s)||0)+1);}
 }
 return reply({success:true,mode:"preview",totalRows:total,counts,branches:Object.fromEntries(branches),issues,associateStatuses:Object.fromEntries(statuses),bankRecordModes:Object.fromEntries(bankModes),earliest,latest,invalidDateRows,dateFallbackRows,recordsChanged:false,sheetChanged:false});
 }catch{return reply({success:false,message:"Read-only import check failed"},503);}
}

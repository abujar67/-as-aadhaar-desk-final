import {sessionFor} from "./auth.js";
export async function onRequestPost({request,env}){
 const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
 try{
 const session=await sessionFor(request,env);
 if(session?.profile?.role!=="ADMIN")return reply({success:false},403);
 if(!env.CF_ANALYTICS_TOKEN||!env.CF_ACCOUNT_ID)return reply({success:true,configured:false});
 const now=new Date(),from=new Date(now);from.setUTCHours(0,0,0,0);
 const query="query($account:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$account}){d1AnalyticsAdaptiveGroups(limit:1,filter:{datetime_geq:$from,datetime_leq:$to}){sum{rowsRead rowsWritten}}}}}";
 const res=await fetch("https://api.cloudflare.com/client/v4/graphql",{method:"POST",headers:{Authorization:"Bearer "+env.CF_ANALYTICS_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({query,variables:{account:env.CF_ACCOUNT_ID,from:from.toISOString(),to:now.toISOString()}})});
 const data=await res.json();
 const groups=data.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups;
 if(!res.ok||data.errors?.length||!Array.isArray(groups))return reply({success:false,configured:true,message:"Cloudflare analytics unavailable; check token permissions."},502);
 const sum=groups[0]?.sum;
 const metrics=[{name:"D1 rows read",used:sum?.rowsRead??0,limit:5000000},{name:"D1 rows written",used:sum?.rowsWritten??0,limit:100000}];
 const unavailable=[];
 try{
 const storage=await env.DB.prepare("PRAGMA page_count").first();
 const page=await env.DB.prepare("PRAGMA page_size").first();
 const bytes=Number(storage?.page_count)*Number(page?.page_size);
 if(!Number.isFinite(bytes)||bytes<=0)throw Error();
 metrics.push({name:"D1 database storage (allocated bytes)",used:bytes,limit:500000000});
 }catch{unavailable.push("D1 storage: database size unavailable");}
 try{
 const workerQuery="query($account:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$account}){workersInvocationsAdaptive(limit:1,filter:{datetime_geq:$from,datetime_leq:$to}){sum{requests}}}}}";
 const wr=await fetch("https://api.cloudflare.com/client/v4/graphql",{method:"POST",headers:{Authorization:"Bearer "+env.CF_ANALYTICS_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({query:workerQuery,variables:{account:env.CF_ACCOUNT_ID,from:from.toISOString(),to:now.toISOString()}})});
 const wd=await wr.json();const wg=wd.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
 if(!wr.ok||wd.errors?.length||!Array.isArray(wg))throw Error();
 metrics.push({name:"Workers requests (account analytics)",used:wg[0]?.sum?.requests??0,limit:100000});
 }catch{unavailable.push("Workers requests: provider analytics unavailable");}
 unavailable.push("Google Sheets API: project-wide quota telemetry requires Google Cloud Monitoring access.");
 return reply({success:true,configured:true,scope:"Account-wide, UTC day",asOf:now.toISOString(),metrics,unavailable});
 }catch{return reply({success:false,message:"Usage check unavailable"},503);}
}

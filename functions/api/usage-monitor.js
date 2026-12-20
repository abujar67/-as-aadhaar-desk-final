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
 return reply({success:true,configured:true,scope:"Account-wide, UTC day",asOf:now.toISOString(),metrics:[{name:"D1 rows read",used:sum?.rowsRead??0,limit:5000000},{name:"D1 rows written",used:sum?.rowsWritten??0,limit:100000}]});
 }catch{return reply({success:false,message:"Usage check unavailable"},503);}
}

import { sessionFor } from "./auth.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function onRequestPost({request,env}){
  try{
    if(!env.DB||!env.DATA_ENCRYPTION_KEY)return reply({success:false,message:"Database not configured"},503);
    const session=await sessionFor(request,env);
    if(session?.profile?.role!=="ADMIN")return reply({success:false,message:"Admin required"},403);
    const body=await request.json();
    if(body.action!=="preflight")return reply({success:false,message:"Only read-only preflight is enabled"},400);
    const rows=await env.DB.prepare("SELECT collection,COUNT(*) AS total FROM app_records GROUP BY collection").all();
    const admin=await env.DB.prepare("SELECT COUNT(*) AS total FROM app_auth_credentials WHERE role='ADMIN' AND is_active=1").first();
    return reply({success:true,mode:"preflight",collections:rows.results,activeAdmins:admin.total,recordsChanged:false});
  }catch{return reply({success:false,message:"Preflight failed"},503);}
}

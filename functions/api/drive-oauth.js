import { sessionFor } from './auth.js';

// This endpoint requires explicit administrator initiation. OAuth state is
// single-use and bound to the initiating, still-valid administrator session.
const ORIGIN='https://as-aadhaar-desk-final-pages.pages.dev';
const CALLBACK=ORIGIN+'/api/drive-oauth';
const SAFE_HEADERS={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const json=(body,status=200)=>Response.json(body,{status,headers:SAFE_HEADERS});
const bytesToBase64=bytes=>btoa(String.fromCharCode(...bytes));
const base64url=bytesToBase64Url;
function bytesToBase64Url(bytes){return bytesToBase64(bytes).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
async function hash(value){return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));}
async function encrypt(env,object){
  if(!env.DATA_ENCRYPTION_KEY)throw Error('Missing encryption configuration');
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(env.DATA_ENCRYPTION_KEY)));
  const key=await crypto.subtle.importKey('raw',digest,{name:'AES-GCM'},false,['encrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(object)));
  return JSON.stringify({_encryption:'A256GCM',iv:bytesToBase64(iv),ciphertext:bytesToBase64(new Uint8Array(cipher))});
}
async function init(db){
  await db.prepare('CREATE TABLE IF NOT EXISTS app_drive_oauth_state (state_hash TEXT PRIMARY KEY, session_hash TEXT NOT NULL, expires_at INTEGER NOT NULL)').run();
  await db.prepare('CREATE TABLE IF NOT EXISTS app_drive_oauth_tokens (id INTEGER PRIMARY KEY CHECK(id=1), payload_json TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)').run();
}
function configured(env){return Boolean(env.DB&&env.DATA_ENCRYPTION_KEY&&env.GOOGLE_DRIVE_CLIENT_ID&&env.GOOGLE_DRIVE_CLIENT_SECRET&&env.GOOGLE_DRIVE_ACCOUNT_EMAIL);}
export async function onRequestPost({request,env}){
  try{
    const session=await sessionFor(request,env);
    if(session?.profile?.role!=='ADMIN')return json({success:false,message:'Admin login required'},403);
    if(!configured(env))return json({success:false,message:'Drive authorization is not configured'},503);
    await init(env.DB);
    const state=base64url(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.prepare('DELETE FROM app_drive_oauth_state WHERE expires_at<unixepoch()').run();
    await env.DB.prepare('INSERT INTO app_drive_oauth_state(state_hash,session_hash,expires_at) VALUES(?,?,unixepoch()+600)').bind(await hash(state),session.tokenHash).run();
    const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search=new URLSearchParams({client_id:String(env.GOOGLE_DRIVE_CLIENT_ID),redirect_uri:CALLBACK,response_type:'code',scope:'openid email https://www.googleapis.com/auth/drive.file',access_type:'offline',prompt:'consent',state}).toString();
    return json({success:true,authorizationUrl:url.toString()});
  }catch(_){return json({success:false,message:'Unable to start Drive authorization'},500);}
}
export async function onRequestGet({request,env}){
  try{
    if(!configured(env))return new Response('Drive authorization is not configured.',{status:503,headers:SAFE_HEADERS});
    const query=new URL(request.url).searchParams;
    const state=query.get('state')||'',code=query.get('code')||'';
    if(!/^[A-Za-z0-9_-]{43}$/.test(state)||!code||code.length>2048)return new Response('Invalid or cancelled authorization.',{status:400,headers:SAFE_HEADERS});
    const row=await env.DB.prepare('DELETE FROM app_drive_oauth_state WHERE state_hash=? AND expires_at>=unixepoch() RETURNING session_hash').bind(await hash(state)).first();
    if(!row)return new Response('Authorization expired. Start again from the app.',{status:400,headers:SAFE_HEADERS});
    const session=await env.DB.prepare("SELECT role FROM app_sessions WHERE token_hash=? AND expires_at>datetime('now') AND role='ADMIN'").bind(row.session_hash).first();
    if(!session)return new Response('Admin session expired. Start again.',{status:403,headers:SAFE_HEADERS});
    const token=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,client_id:String(env.GOOGLE_DRIVE_CLIENT_ID),client_secret:String(env.GOOGLE_DRIVE_CLIENT_SECRET),redirect_uri:CALLBACK,grant_type:'authorization_code'}),signal:AbortSignal.timeout(15000)});
    if(!token.ok)throw Error('Token exchange failed');
    const credentials=await token.json();
    if(!credentials.access_token||!credentials.refresh_token)throw Error('Refresh token missing');
    const info=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+credentials.access_token},signal:AbortSignal.timeout(15000)});
    if(!info.ok)throw Error('Account lookup failed');
    const account=await info.json();
    if(account.email_verified!==true||String(account.email||'').toLowerCase()!==String(env.GOOGLE_DRIVE_ACCOUNT_EMAIL).trim().toLowerCase())throw Error('Unexpected account');
    const payload=await encrypt(env,{refreshToken:credentials.refresh_token,email:account.email,scope:credentials.scope||''});
    await env.DB.prepare('INSERT INTO app_drive_oauth_tokens(id,payload_json,updated_at) VALUES(1,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET payload_json=excluded.payload_json,updated_at=CURRENT_TIMESTAMP').bind(payload).run();
    return new Response('Google Drive connected. You may close this page.',{status:200,headers:{...SAFE_HEADERS,'Content-Type':'text/plain; charset=utf-8'}});
  }catch(_){return new Response('Could not connect Google Drive. Return to the app and try again.',{status:500,headers:SAFE_HEADERS});}
}

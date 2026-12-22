import { decryptPayload } from "../functions/api/auth.js";

function b64(bytes) { let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); }
async function encrypt(env, object) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(env.DATA_ENCRYPTION_KEY)));
  const key = await crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(object)));
  return JSON.stringify({ _encryption: "A256GCM", iv: b64(iv), ciphertext: b64(new Uint8Array(cipher)) });
}
export async function driveAccessToken(env) {
  const row = await env.DB.prepare("SELECT payload_json FROM app_drive_oauth_tokens WHERE id=1").first();
  if (!row) throw new Error("Google Drive is not connected. Admin must connect Drive first.");
  const credentials = await decryptPayload(env, row.payload_json);
  if (!credentials.refreshToken) throw new Error("Google Drive authorization must be renewed by Admin.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: String(env.GOOGLE_DRIVE_CLIENT_ID), client_secret: String(env.GOOGLE_DRIVE_CLIENT_SECRET), refresh_token: credentials.refreshToken, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("Google Drive token refresh failed. Admin must reconnect Drive.");
  const token = await response.json();
  if (!token.access_token) throw new Error("Google Drive returned no access token.");
  if (token.refresh_token) {
    const payload = await encrypt(env, { ...credentials, refreshToken: token.refresh_token });
    await env.DB.prepare("UPDATE app_drive_oauth_tokens SET payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=1").bind(payload).run();
  }
  return token.access_token;
}

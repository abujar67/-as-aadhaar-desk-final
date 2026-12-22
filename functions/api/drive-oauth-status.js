import { sessionFor } from "./auth.js";

const HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "Pragma": "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff"
};

export async function onRequestGet({ request, env }) {
  const session = await sessionFor(request, env);
  if (!session) return Response.json({ success: false, message: "Admin login required." }, { status: 401, headers: HEADERS });
  if (session.profile?.role !== "ADMIN") return Response.json({ success: false, message: "Admin access required." }, { status: 403, headers: HEADERS });
  if (!env.DB || !env.GOOGLE_DRIVE_ACCOUNT_EMAIL) {
    return Response.json({ success: false, message: "Google Drive is not configured." }, { status: 503, headers: HEADERS });
  }
  try {
    const row = await env.DB.prepare("SELECT updated_at FROM app_drive_oauth_tokens WHERE id=1").first();
    return Response.json({
      success: true,
      connected: Boolean(row),
      accountEmail: row ? String(env.GOOGLE_DRIVE_ACCOUNT_EMAIL) : null,
      connectedAt: row?.updated_at || null
    }, { headers: HEADERS });
  } catch (_) {
    return Response.json({ success: false, message: "Drive connection status is unavailable. Complete the database migration and retry." }, { status: 503, headers: HEADERS });
  }
}

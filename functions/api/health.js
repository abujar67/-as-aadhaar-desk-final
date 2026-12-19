/**
 * A.S Aadhaar Desk — Cloudflare Pages Functions
 * Safe first endpoint: confirms the Pages deployment can reach the D1 binding.
 *
 * Required Pages binding:
 *   DB -> as-aadhaar-db
 *
 * This endpoint deliberately returns no database records or secrets.
 */
export async function onRequestGet({ env }) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };

  if (!env || !env.DB) {
    return new Response(JSON.stringify({
      success: false,
      service: "as-aadhaar-desk-api",
      database: "not_configured",
      message: "D1 binding DB is not available. Check Pages > Settings > Bindings."
    }), { status: 503, headers });
  }

  try {
    // A harmless read-only query. It does not create, alter, or delete data.
    await env.DB.prepare("SELECT 1 AS ok").first();

    return new Response(JSON.stringify({
      success: true,
      service: "as-aadhaar-desk-api",
      database: "connected",
      message: "Cloudflare Pages Functions can reach the configured D1 database."
    }), { status: 200, headers });
  } catch (_error) {
    return new Response(JSON.stringify({
      success: false,
      service: "as-aadhaar-desk-api",
      database: "connection_error",
      message: "The D1 binding exists, but the read-only connection check failed."
    }), { status: 503, headers });
  }
}

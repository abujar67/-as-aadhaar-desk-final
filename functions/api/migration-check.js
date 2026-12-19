/**
 * Read-only server-to-server migration connectivity check.
 * Requires MIGRATION_SECRET; never returns application records.
 */
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export async function onRequestGet({ request, env }) {
  if (!env || !env.DB || !env.MIGRATION_SECRET) {
    return json({
      success: false,
      code: !env || !env.DB ? "missing_d1_binding" : "missing_migration_secret",
      message: "Migration check configuration is incomplete."
    }, 503);
  }

  const supplied = request.headers.get("X-Migration-Secret") || "";
  const expected = String(env.MIGRATION_SECRET);
  if (!supplied || supplied.length !== expected.length) {
    return json({ success: false, message: "Unauthorized." }, 401);
  }

  const a = new TextEncoder().encode(supplied);
  const b = new TextEncoder().encode(expected);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  if (diff !== 0) return json({ success: false, message: "Unauthorized." }, 401);

  try {
    const result = await env.DB.prepare(
      "SELECT (SELECT COUNT(*) FROM app_records) AS records, (SELECT COUNT(*) FROM app_migration_state) AS migrationStates"
    ).first();
    return json({
      success: true,
      database: "connected",
      records: Number(result.records) || 0,
      migrationStates: Number(result.migrationStates) || 0,
      readOnly: true
    });
  } catch (_) {
    return json({ success: false, code: "d1_query_failed", message: "D1 read-only query failed." }, 503);
  }
}

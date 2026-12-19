/**
 * A.S Aadhaar Desk — read-only migration status.
 * Shows only aggregate counts; never returns customer or staff records.
 */
export async function onRequestGet({ env }) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };
  if (!env || !env.DB) {
    return new Response(JSON.stringify({ success: false, message: "D1 binding DB is unavailable." }), { status: 503, headers });
  }
  try {
    const [records, migrations, state] = await Promise.all([
      env.DB.prepare("SELECT collection, COUNT(*) AS count FROM app_records GROUP BY collection ORDER BY collection").all(),
      env.DB.prepare("SELECT migration_name, status, source_record_count, target_record_count, checksum, started_at, completed_at FROM app_migration_state ORDER BY started_at DESC").all(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM app_state").first()
    ]);
    return new Response(JSON.stringify({
      success: true,
      database: "connected",
      d1Records: records.results || [],
      migrationHistory: migrations.results || [],
      legacyStateRows: Number(state && state.count || 0),
      note: "Read-only status. No application data was changed."
    }), { status: 200, headers });
  } catch (_error) {
    return new Response(JSON.stringify({ success: false, message: "Migration status is unavailable; verify the D1 schema first." }), { status: 503, headers });
  }
}

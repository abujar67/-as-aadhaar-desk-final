/**
 * A.S Aadhaar Desk — read-only migration status and encryption audit.
 * Returns aggregate counts only; never returns customer or staff payloads.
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
    const [records, migrations, state, encryptionAudit] = await Promise.all([
      env.DB.prepare("SELECT collection, COUNT(*) AS count FROM app_records GROUP BY collection ORDER BY collection").all(),
      env.DB.prepare("SELECT migration_name, status, source_record_count, target_record_count, checksum, started_at, completed_at FROM app_migration_state ORDER BY started_at DESC").all(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM app_state").first(),
      env.DB.prepare(`
        SELECT collection,
          COUNT(*) AS totalRecords,
          SUM(CASE
            WHEN json_valid(payload_json)
             AND json_extract(payload_json, '$._encryption') = 'A256GCM'
             AND json_extract(payload_json, '$.iv') IS NOT NULL
             AND json_extract(payload_json, '$.ciphertext') IS NOT NULL
            THEN 1 ELSE 0 END) AS encryptedRecords,
          SUM(CASE
            WHEN json_valid(payload_json)
             AND json_extract(payload_json, '$._encryption') = 'A256GCM'
             AND json_extract(payload_json, '$.iv') IS NOT NULL
             AND json_extract(payload_json, '$.ciphertext') IS NOT NULL
            THEN 0 ELSE 1 END) AS notVerifiedEncryptedRecords
        FROM app_records
        GROUP BY collection
        ORDER BY collection
      `).all()
    ]);
    return new Response(JSON.stringify({
      success: true,
      database: "connected",
      d1Records: records.results || [],
      encryptionAudit: encryptionAudit.results || [],
      migrationHistory: migrations.results || [],
      legacyStateRows: Number(state && state.count || 0),
      note: "Read-only status and encryption-envelope audit. No application data was changed; payload contents are never returned."
    }), { status: 200, headers });
  } catch (_error) {
    return new Response(JSON.stringify({ success: false, message: "Migration status or encryption audit is unavailable; verify the D1 schema first." }), { status: 503, headers });
  }
}

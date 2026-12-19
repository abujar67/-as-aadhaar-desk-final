-- A.S Aadhaar Desk: normalized D1 record store.
-- Safe additive migration: does not delete or modify existing app_state/sync tables.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS app_records (
  collection TEXT NOT NULL,
  record_id TEXT NOT NULL,
  staff_id TEXT,
  bank_name TEXT,
  branch_name TEXT,
  record_type TEXT,
  created_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  payload_json TEXT NOT NULL,
  PRIMARY KEY (collection, record_id)
);

CREATE INDEX IF NOT EXISTS idx_app_records_scope
  ON app_records (bank_name, branch_name, collection);

CREATE INDEX IF NOT EXISTS idx_app_records_staff
  ON app_records (staff_id, collection);

CREATE INDEX IF NOT EXISTS idx_app_records_type
  ON app_records (collection, record_type);

CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash TEXT PRIMARY KEY,
  mobile_number TEXT NOT NULL,
  staff_id TEXT,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'STAFF')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_app_sessions_expiry
  ON app_sessions (expires_at);

CREATE TABLE IF NOT EXISTS app_login_attempts (
  mobile_hash TEXT PRIMARY KEY,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  window_started_at TEXT NOT NULL,
  blocked_until TEXT
);

CREATE TABLE IF NOT EXISTS app_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_staff_id TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  collection TEXT,
  record_id TEXT,
  details_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_app_audit_created
  ON app_audit_log (created_at);

CREATE TABLE IF NOT EXISTS app_migration_state (
  migration_name TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  source_record_count INTEGER,
  target_record_count INTEGER,
  checksum TEXT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  details TEXT
);

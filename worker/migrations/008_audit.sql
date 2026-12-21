-- Denetim kaydı veritabanı.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS audit_logs (
  id         TEXT PRIMARY KEY,
  admin_uid  TEXT NOT NULL,
  action     TEXT NOT NULL,
  target_id  TEXT,
  timestamp  TEXT NOT NULL
);

-- Ayarlar ve yönetici deneme veritabanı.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS config (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS admin_attempts (
  uid           TEXT PRIMARY KEY,
  count         INTEGER NOT NULL DEFAULT 0,
  blocked_until INTEGER NOT NULL DEFAULT 0
);

-- Hesaplar / kullanıcı profilleri veritabanı.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  uid                TEXT PRIMARY KEY,
  email              TEXT NOT NULL,
  username           TEXT NOT NULL,
  username_lower     TEXT NOT NULL UNIQUE,
  avatar_emoji       TEXT NOT NULL DEFAULT '🦊',
  avatar_bg          TEXT NOT NULL DEFAULT 'grad-1',
  bio                TEXT NOT NULL DEFAULT '',
  status             TEXT NOT NULL DEFAULT 'online',
  role               TEXT NOT NULL DEFAULT 'user',
  created_at         TEXT NOT NULL,
  last_seen_at       TEXT NOT NULL,
  public_key         TEXT NOT NULL,
  signing_public_key TEXT
);

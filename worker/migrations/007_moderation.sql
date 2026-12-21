-- Şikayet / moderasyon veritabanı.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS reports (
  id           TEXT PRIMARY KEY,
  reporter_uid TEXT NOT NULL,
  target_uid   TEXT,
  chat_id      TEXT,
  reason       TEXT NOT NULL,
  status       TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

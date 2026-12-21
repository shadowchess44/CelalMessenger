-- Davetler veritabanı.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS invites (
  id          TEXT PRIMARY KEY,
  chat_id     TEXT NOT NULL,
  invited_uid TEXT NOT NULL,
  invited_by  TEXT NOT NULL,
  status      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_uid ON invites(invited_uid);

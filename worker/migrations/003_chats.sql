-- Sohbetler ve üyelik veritabanı.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS chats (
  id              TEXT PRIMARY KEY,
  type            TEXT NOT NULL,
  name            TEXT,
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  last_message_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_members (
  chat_id TEXT NOT NULL,
  uid     TEXT NOT NULL,
  PRIMARY KEY (chat_id, uid)
);
CREATE INDEX IF NOT EXISTS idx_chat_members_uid ON chat_members(uid);

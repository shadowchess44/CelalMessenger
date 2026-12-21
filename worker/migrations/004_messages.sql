-- Mesajlar veritabanı.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS messages (
  id                   TEXT PRIMARY KEY,
  chat_id              TEXT NOT NULL,
  sender_uid           TEXT NOT NULL,
  ciphertext           TEXT,
  iv                   TEXT,
  wrapped_keys         TEXT NOT NULL,
  wrapped_key_for_school TEXT,
  signature            TEXT,
  timestamp            TEXT NOT NULL,
  deleted              INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, timestamp);

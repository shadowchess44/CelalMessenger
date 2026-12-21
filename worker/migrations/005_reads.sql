-- Okundu bilgisi veritabanı.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS reads (
  chat_id TEXT NOT NULL,
  uid     TEXT NOT NULL,
  at      INTEGER NOT NULL,
  PRIMARY KEY (chat_id, uid)
);

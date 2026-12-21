-- Arkadaşlık ilişkileri veritabanı.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS friendships (
  id           TEXT PRIMARY KEY,
  user_a       TEXT NOT NULL,
  user_b       TEXT NOT NULL,
  status       TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_friendships_a ON friendships(user_a);
CREATE INDEX IF NOT EXISTS idx_friendships_b ON friendships(user_b);

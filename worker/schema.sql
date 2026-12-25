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
  account_visibility  TEXT NOT NULL DEFAULT 'public',
  created_at         TEXT NOT NULL,
  last_seen_at       TEXT NOT NULL,
  public_key         TEXT NOT NULL,
  signing_public_key TEXT,
  key_vault          TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_username ON users(username_lower);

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

CREATE TABLE IF NOT EXISTS reads (
  chat_id TEXT NOT NULL,
  uid     TEXT NOT NULL,
  at      INTEGER NOT NULL,
  PRIMARY KEY (chat_id, uid)
);

CREATE TABLE IF NOT EXISTS invites (
  id          TEXT PRIMARY KEY,
  chat_id     TEXT NOT NULL,
  invited_uid TEXT NOT NULL,
  invited_by  TEXT NOT NULL,
  status      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_uid ON invites(invited_uid);

CREATE TABLE IF NOT EXISTS reports (
  id           TEXT PRIMARY KEY,
  reporter_uid TEXT NOT NULL,
  target_uid   TEXT,
  chat_id      TEXT,
  reason       TEXT NOT NULL,
  status       TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         TEXT PRIMARY KEY,
  admin_uid  TEXT NOT NULL,
  action     TEXT NOT NULL,
  target_id  TEXT,
  timestamp  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         TEXT PRIMARY KEY,
  uid        TEXT NOT NULL,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_uid ON push_subscriptions(uid);

CREATE TABLE IF NOT EXISTS config (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS admin_attempts (
  uid           TEXT PRIMARY KEY,
  count         INTEGER NOT NULL DEFAULT 0,
  blocked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS admin_claim_limits (
  key           TEXT PRIMARY KEY,
  count         INTEGER NOT NULL DEFAULT 0,
  window_start  INTEGER NOT NULL DEFAULT 0,
  blocked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key        TEXT PRIMARY KEY,
  count      INTEGER NOT NULL DEFAULT 0,
  reset_at   INTEGER NOT NULL DEFAULT 0
);

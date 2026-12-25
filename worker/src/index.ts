// CelalMessenger API: Firebase kimliği + D1 veri + Web Push.
// İstemci yalnızca şifreli mesaj yükler; sunucu düz metin görmez.

import { verifyFirebasePassword, verifyFirebaseToken } from "./firebase";
import { sendWebPush } from "./push";

// --- Cloudflare tipleri (harici paket gerekmez) ---
interface D1Result<T> {
  results?: T[];
}
interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<unknown>;
}
interface D1Database {
  prepare(sql: string): D1Statement;
}
interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface Env {
  DB: D1Database; // hesaplar (users)
  DB_FRIENDS: D1Database;
  DB_CHATS: D1Database;
  DB_MESSAGES: D1Database;
  DB_READS: D1Database;
  DB_INVITES: D1Database;
  DB_MODERATION: D1Database;
  DB_AUDIT: D1Database;
  DB_PUSH: D1Database;
  DB_CONFIG: D1Database;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_API_KEY?: string;
  ALLOWED_ORIGINS?: string;
  ADMIN_SETUP_CODE?: string;
  ADMIN_KEY_PASSWORD?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  TURNSTILE_SECRET_KEY?: string;
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

// --- Yardımcılar ---
async function all<T>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
  const result = await db.prepare(sql).bind(...params).all<T>();
  return result.results ?? [];
}

async function first<T>(db: D1Database, sql: string, ...params: unknown[]): Promise<T | null> {
  return db.prepare(sql).bind(...params).first<T>();
}

interface RunResult {
  meta?: { changes?: number };
}

/** SQL çalıştırır ve etkilenen satır sayısını döner. */
async function run(db: D1Database, sql: string, ...params: unknown[]): Promise<number> {
  const result = (await db.prepare(sql).bind(...params).run()) as RunResult | undefined;
  return result?.meta?.changes ?? 0;
}

const ROBOTS_TAG = "noindex, nofollow, noarchive, nosnippet, noimageindex";

function securityHeaders(): Record<string, string> {
  return {
    "X-Robots-Tag": ROBOTS_TAG,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...securityHeaders(), ...headers },
  });
}

function today(): string {
  return new Date().toISOString();
}

function text(value: unknown, max = 500): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function isValidP256Key(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const key = value as Record<string, unknown>;
  if (key.kty !== "EC") return false;
  if (key.crv !== undefined && key.crv !== "P-256") return false;
  return typeof key.x === "string" && key.x.length > 0 && typeof key.y === "string" && key.y.length > 0;
}

function isValidSigningKey(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const key = value as Record<string, unknown>;
  if (key.kty !== "EC") return false;
  if (key.crv !== undefined && key.crv !== "P-256") return false;
  return typeof key.x === "string" && key.x.length > 0 && typeof key.y === "string" && key.y.length > 0;
}

function timingSafeEqualText(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  return diff === 0;
}

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/** GitHub Pages aynası (*.github.io) otomatik izinlidir. */
function isAllowedOrigin(origin: string, env: Env): boolean {
  return allowedOrigins(env).includes(origin);
}

function cors(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("origin");
  if (!origin) return {};
  if (!isAllowedOrigin(origin, env)) throw new HttpError(403, "Bu adres izinli değil.");
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

interface Session {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function requireSession(request: Request, env: Env): Promise<Session> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) throw new HttpError(401, "Oturum gerekli.");
  const user = await verifyFirebaseToken(token, env.FIREBASE_PROJECT_ID, env.FIREBASE_API_KEY);
  if (!user) throw new HttpError(401, "Oturum geçersiz veya süresi doldu.");
  return { uid: user.uid, email: user.email, emailVerified: user.emailVerified };
}

async function isAdmin(env: Env, uid: string): Promise<boolean> {
  const row = await first<{ role: string }>(env.DB, "SELECT role FROM users WHERE uid = ?", uid);
  return row?.role === "admin";
}

async function requireAdmin(env: Env, uid: string): Promise<void> {
  if (!(await isAdmin(env, uid))) throw new HttpError(403, "Yönetici yetkisi gerekir.");
}

async function isMember(env: Env, chatId: string, uid: string): Promise<boolean> {
  const row = await first(env.DB_CHATS, "SELECT 1 AS ok FROM chat_members WHERE chat_id = ? AND uid = ?", chatId, uid);
  return Boolean(row);
}

async function readBody<T>(request: Request): Promise<T> {
  const raw = await request.text();
  if (raw.length > 512_000) throw new HttpError(413, "İstek çok büyük.");
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, "Geçersiz istek gövdesi.");
  }
}

// --- Satır eşleme ---
interface UserRow {
  uid: string;
  email: string;
  username: string;
  username_lower: string;
  avatar_emoji: string;
  avatar_bg: string;
  bio: string;
  status: string;
  role: string;
  account_visibility: string;
  created_at: string;
  last_seen_at: string;
  public_key: string;
  signing_public_key: string | null;
  key_vault: string | null;
}

interface ChatRow {
  id: string;
  type: string;
  name: string | null;
  created_by: string;
  created_at: string;
  last_message_at: string;
}

interface MessageRow {
  id: string;
  chat_id: string;
  sender_uid: string;
  ciphertext: string | null;
  iv: string | null;
  wrapped_keys: string;
  wrapped_key_for_school: string | null;
  signature: string | null;
  timestamp: string;
  deleted: number;
}

interface FriendshipRow {
  id: string;
  user_a: string;
  user_b: string;
  status: string;
  requested_by: string;
  created_at: string;
}

interface InviteRow {
  id: string;
  chat_id: string;
  invited_uid: string;
  invited_by: string;
  status: string;
  created_at: string;
}

interface ReportRow {
  id: string;
  reporter_uid: string;
  target_uid: string | null;
  chat_id: string | null;
  reason: string;
  status: string;
  created_at: string;
}

interface AuditRow {
  id: string;
  admin_uid: string;
  action: string;
  target_id: string | null;
  timestamp: string;
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toUser(row: UserRow) {
  return {
    uid: row.uid,
    username: row.username,
    usernameLower: row.username_lower,
    email: row.email,
    avatarEmoji: row.avatar_emoji,
    avatarBg: row.avatar_bg,
    bio: row.bio,
    status: row.status,
    role: row.role,
    accountVisibility: row.account_visibility === "public" ? "public" : "private",
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    publicKey: parseJson<JsonWebKey | null>(row.public_key, null),
    signingPublicKey: parseJson<JsonWebKey | null>(row.signing_public_key, null),
    keyVault: row.key_vault ?? null,
  };
}

function toChat(row: ChatRow, members: string[]) {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    members,
    createdBy: row.created_by,
    createdAt: row.created_at,
    lastMessageAt: row.last_message_at,
  };
}

function toMessage(row: MessageRow) {
  return {
    id: row.id,
    chatId: row.chat_id,
    senderUid: row.sender_uid,
    ciphertext: row.ciphertext,
    iv: row.iv,
    wrappedKeys: parseJson<Record<string, string>>(row.wrapped_keys, {}),
    wrappedKeyForSchool: row.wrapped_key_for_school,
    signature: row.signature,
    timestamp: row.timestamp,
    deleted: row.deleted === 1,
  };
}

async function buildState(env: Env, uid: string, admin: boolean) {
  const userRows = await all<UserRow>(env.DB, "SELECT uid, email, username, username_lower, avatar_emoji, avatar_bg, bio, status, role, account_visibility, created_at, last_seen_at, public_key, signing_public_key, key_vault FROM users");

  // Yönetici denetim için tüm sohbetleri ve mesajları görür; diğerleri yalnızca üyesi olduklarını.
  const chatRows = admin
    ? await all<ChatRow>(env.DB_CHATS, "SELECT id, type, name, created_by, created_at, last_message_at FROM chats ORDER BY last_message_at DESC")
    : await all<ChatRow>(env.DB_CHATS, "SELECT c.id, c.type, c.name, c.created_by, c.created_at, c.last_message_at FROM chats c JOIN chat_members m ON m.chat_id = c.id WHERE m.uid = ? ORDER BY c.last_message_at DESC",
        uid,
      );
  const ids = chatRows.map((chat) => chat.id);
  const members = ids.length
    ? await all<{ chat_id: string; uid: string }>(env.DB_CHATS, `SELECT chat_id, uid FROM chat_members WHERE chat_id IN (${ids.map(() => "?").join(",")})`,
        ...ids,
      )
    : [];
  // Her sohbetin yalnızca son 50 mesajı çekilir; eski mesajlar istek üzerine yüklenir.
  const messages: MessageRow[] = [];
  if (ids.length) {
    for (const chatId of ids) {
      const recent = await all<MessageRow>(env.DB_MESSAGES, "SELECT id, chat_id, sender_uid, ciphertext, iv, wrapped_keys, wrapped_key_for_school, signature, timestamp, deleted FROM messages WHERE chat_id = ? ORDER BY timestamp DESC LIMIT 50", chatId);
      messages.push(...recent.reverse());
    }
  }
  const reads = ids.length
    ? await all<{ chat_id: string; uid: string; at: number }>(env.DB_READS, `SELECT chat_id, uid, at FROM reads WHERE chat_id IN (${ids.map(() => "?").join(",")})`,
        ...ids,
      )
    : [];
  const friends = await all<FriendshipRow>(env.DB_FRIENDS, "SELECT id, user_a, user_b, status, requested_by, created_at FROM friendships WHERE user_a = ? OR user_b = ? ORDER BY created_at DESC",
    uid,
    uid,
  );

  const friendUids = new Set<string>();
  for (const friendship of friends) {
    if (friendship.status !== "accepted") continue;
    const other = friendship.user_a === uid ? friendship.user_b : friendship.user_a;
    friendUids.add(other);
  }
  const invites = await all<InviteRow>(env.DB_INVITES, "SELECT id, chat_id, invited_uid, invited_by, status, created_at FROM invites WHERE invited_uid = ? OR invited_by = ? ORDER BY created_at DESC",
    uid,
    uid,
  );
  const reports = admin
    ? await all<ReportRow>(env.DB_MODERATION, "SELECT * FROM reports ORDER BY created_at DESC LIMIT 500")
    : await all<ReportRow>(env.DB_MODERATION, "SELECT * FROM reports WHERE reporter_uid = ? ORDER BY created_at DESC LIMIT 200", uid);
  const audits = admin
    ? await all<AuditRow>(env.DB_AUDIT, "SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 500")
    : [];
  const school = await first<{ value: string }>(env.DB_CONFIG, "SELECT value FROM config WHERE key = 'school_public_key'");

  const byChat = new Map<string, string[]>();
  for (const row of members) {
    byChat.set(row.chat_id, [...(byChat.get(row.chat_id) ?? []), row.uid]);
  }

  return {
    serverTime: today(),
    // Başka kullanıcıların e-posta adresi istemciye verilmez.
        users: userRows
      .filter((row) => {
        if (row.uid === uid) return true;
        if (friendUids.has(row.uid)) return true;
        return row.account_visibility === "public";
      })
      .map((row) => {
      const user = toUser(row);
      const isSelf = row.uid === uid;
      const isFriend = friendUids.has(row.uid);
      if (!isSelf) {
        user.email = "";
        (user as { keyVault?: string | null }).keyVault = null;
        if (!isFriend) {
          // Genel hesaplar yalnız sınırlı alanlarla döner; son görülme yalnızca arkadaşlara verilir.
          user.bio = "";
          user.lastSeenAt = "";
        }
      }

      return user;
    }),
    chats: chatRows.map((chat) => toChat(chat, byChat.get(chat.id) ?? [])),
    messages: messages.map(toMessage),
    reads: reads.map((row) => ({ chatId: row.chat_id, uid: row.uid, at: row.at })),
    friendships: friends.map((row) => ({
      id: row.id,
      users: [row.user_a, row.user_b],
      status: row.status,
      requestedBy: row.requested_by,
      createdAt: row.created_at,
    })),
    invites: invites.map((row) => ({
      id: row.id,
      chatId: row.chat_id,
      invitedUid: row.invited_uid,
      invitedBy: row.invited_by,
      status: row.status,
      createdAt: row.created_at,
    })),
    reports: reports.map((row) => ({
      id: row.id,
      reporterUid: row.reporter_uid,
      targetUid: row.target_uid,
      chatId: row.chat_id,
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
    })),
    auditLogs: audits.map((row) => ({
      id: row.id,
      adminUid: row.admin_uid,
      action: row.action,
      targetId: row.target_id,
      timestamp: row.timestamp,
    })),
    schoolPublicKey: school ? parseJson<JsonWebKey | null>(school.value, null) : null,
  };
}

// --- İşlemler (istemci farkı) ---
type Op =
  | { type: "profile"; profile: Record<string, unknown>; publicKey: JsonWebKey; signingPublicKey: JsonWebKey | null; keyVault?: string | null }
  | { type: "friend_request"; id: string; users: [string, string]; createdAt: string }
  | { type: "friend_accept"; id: string }
  | { type: "friend_remove"; id: string }
  | { type: "chat_create"; chat: { id: string; type: string; name: string | null; members: string[]; createdBy: string; createdAt: string; lastMessageAt: string } }
  | { type: "chat_delete"; id: string }
  | { type: "chat_leave"; id: string }
  | { type: "chat_remove_member"; id: string; uid: string }
  | { type: "message_create"; message: Record<string, unknown> }
  | { type: "message_delete"; chatId: string; messageId: string }
  | { type: "read"; chatId: string; at: number }
  | { type: "invite_create"; invite: { id: string; chatId: string; invitedUid: string; invitedBy: string; createdAt: string } }
  | { type: "invite_accept"; id: string }
  | { type: "invite_reject"; id: string }
  | { type: "report_create"; report: { id: string; reporterUid: string; targetUid: string | null; chatId: string | null; reason: string; createdAt: string } }
  | { type: "report_status"; id: string; status: string }
  | { type: "audit"; log: { id: string; adminUid: string; action: string; targetId: string | null; timestamp: string } }
  | { type: "school_key"; publicKey: JsonWebKey; escrow?: string | null };

const ALLOWED_EMAIL_DOMAINS = ["okul.edu.tr"];

const CHAT_TYPES = new Set(["direct", "group"]);
const REPORT_STATUS = new Set(["open", "reviewed", "closed"]);
const AUDIT_ACTIONS = new Set(["unlock", "view_chat", "view_stats", "admin_claim", "report_update", "school_key"]);

async function applyOp(env: Env, session: Session, op: Op, pending: string[][]): Promise<void> {
  if (!session.emailVerified) throw new HttpError(403, "E-posta doğrulanmadı.");
  switch (op.type) {
    case "profile": {
      const profile = op.profile as Record<string, unknown>;
      const username = text(profile.username, 20);
      const usernameLower = text(profile.usernameLower, 20).toLowerCase();
      if (!/^[a-z0-9_]{3,20}$/.test(usernameLower)) throw new HttpError(400, "Kullanıcı adı geçersiz.");
      const clash = await first<{ uid: string }>(env.DB, "SELECT uid FROM users WHERE username_lower = ?", usernameLower);
      if (clash && clash.uid !== session.uid) throw new HttpError(409, "Bu kullanıcı adı alınmış.");
      if (op.publicKey === null || typeof op.publicKey !== "object") throw new HttpError(400, "Açık anahtar gerekli.");
      if (!isValidP256Key(op.publicKey)) throw new HttpError(400, "Açık anahtar geçersiz.");
      if (op.signingPublicKey !== null && op.signingPublicKey !== undefined && !isValidSigningKey(op.signingPublicKey)) {
        throw new HttpError(400, "İmza anahtarı geçersiz.");
      }
      const allowedDomains = ALLOWED_EMAIL_DOMAINS.map((item) => item.trim().toLowerCase()).filter(Boolean);
      const emailDomain = session.email.split("@")[1]?.toLowerCase() ?? "";
      if (allowedDomains.length > 0 && !allowedDomains.includes(emailDomain)) {
        throw new HttpError(403, "Bu e-posta alan adına izin verilmiyor.");
      }

      const existingKey = await first<{ public_key: string; signing_public_key: string | null }>(
        env.DB,
        "SELECT public_key, signing_public_key FROM users WHERE uid = ?",
        session.uid,
      );
      if (existingKey && !session.emailVerified) {
        throw new HttpError(403, "E-posta doğrulanmadı.");
      }
      if (existingKey) {
        const samePublic = existingKey.public_key === JSON.stringify(op.publicKey);
        const sameSigning =
          (existingKey.signing_public_key ?? null) ===
          (op.signingPublicKey ? JSON.stringify(op.signingPublicKey) : null);
        if (!samePublic || !sameSigning) {
          // İmzalı anahtar geçişi (eski anahtarla imzalanmış rotasyon) uygulanmadıkça reddedilir.
          throw new HttpError(403, "Anahtar değişikliği imzalı geçiş olmadan reddedildi.");
        }
      }

      const keyVaultValue = typeof op.keyVault === "string" ? op.keyVault.slice(0, 20000) : (op.keyVault === null ? null : undefined);
      const accountVisibility = profile.accountVisibility === "public" ? "public" : "private";
      await run(env.DB, `INSERT INTO users (uid, email, username, username_lower, avatar_emoji, avatar_bg, bio, status, role, account_visibility, created_at, last_seen_at, public_key, signing_public_key, key_vault)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user', ?, ?, ?, ?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET
           email = excluded.email,
           username = excluded.username,
           username_lower = excluded.username_lower,
           avatar_emoji = excluded.avatar_emoji,
           avatar_bg = excluded.avatar_bg,
           bio = excluded.bio,
           status = excluded.status,
           account_visibility = excluded.account_visibility,
           last_seen_at = excluded.last_seen_at,
           public_key = excluded.public_key,
           signing_public_key = COALESCE(excluded.signing_public_key, users.signing_public_key),
           key_vault = COALESCE(excluded.key_vault, users.key_vault)`,
        session.uid,
        // E-posta yalnızca doğrulanmış kimlikten gelir; istemci değiştiremez.
        session.email.toLowerCase(),
        username,
        usernameLower,
        text(profile.avatarEmoji, 8) || "🦊",
        text(profile.avatarBg, 20) || "grad-1",
        text(profile.bio, 100),
        text(profile.status, 10) || "online",
        accountVisibility,
        text(profile.createdAt, 40) || today(),
        today(),
        JSON.stringify(op.publicKey),
        op.signingPublicKey ? JSON.stringify(op.signingPublicKey) : null,
        keyVaultValue ?? null,
      );
      return;
    }

    case "friend_request": {
      if (!Array.isArray(op.users) || op.users.length !== 2) throw new HttpError(400, "Geçersiz istek.");
      const [a, b] = [text(op.users[0], 80), text(op.users[1], 80)];
      if (a === b || (a !== session.uid && b !== session.uid)) throw new HttpError(400, "Geçersiz istek.");
      const other = a === session.uid ? b : a;
      if (!other || !(await first(env.DB, "SELECT 1 AS ok FROM users WHERE uid = ?", other))) {
        throw new HttpError(404, "Kullanıcı bulunamadı.");
      }
      // Aynı iki kişi arasında tek kayıt olur; ikinci istek sessizce geçer.
      const existing = await first(env.DB_FRIENDS, "SELECT 1 AS ok FROM friendships WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)",
        session.uid,
        other,
        other,
        session.uid,
      );
      if (existing) return;
      const pendingCount = await first<{ c: number }>(env.DB_FRIENDS, "SELECT COUNT(*) AS c FROM friendships WHERE requested_by = ? AND status = 'pending'",
        session.uid,
      );
      if ((pendingCount?.c ?? 0) >= 100) throw new HttpError(429, "Çok fazla bekleyen istek var.");
      await run(env.DB_FRIENDS, `INSERT INTO friendships (id, user_a, user_b, status, requested_by, created_at)
         VALUES (?, ?, ?, 'pending', ?, ?)
         ON CONFLICT(id) DO NOTHING`,
        op.id,
        a,
        b,
        session.uid,
        text(op.createdAt, 40) || today(),
      );
      return;
    }

    case "friend_accept": {
      const row = await first<FriendshipRow>(env.DB_FRIENDS, "SELECT * FROM friendships WHERE id = ?", op.id);
      if (!row) throw new HttpError(404, "İstek bulunamadı.");
      if (row.user_a !== session.uid && row.user_b !== session.uid) throw new HttpError(403, "Bu istek size ait değil.");
      if (row.requested_by === session.uid) throw new HttpError(403, "Kendi isteğinizi onaylayamazsınız.");
      await run(env.DB_FRIENDS, "UPDATE friendships SET status = 'accepted' WHERE id = ?", op.id);
      return;
    }

    case "friend_remove": {
      const row = await first<FriendshipRow>(env.DB_FRIENDS, "SELECT * FROM friendships WHERE id = ?", op.id);
      if (!row) return;
      if (row.user_a !== session.uid && row.user_b !== session.uid) throw new HttpError(403, "Bu istek size ait değil.");
      await run(env.DB_FRIENDS, "DELETE FROM friendships WHERE id = ?", op.id);
      return;
    }

    case "chat_create": {
      const chat = op.chat;
      if (!chat || chat.createdBy !== session.uid) throw new HttpError(403, "Sohbeti yalnızca kuran açar.");
      if (!CHAT_TYPES.has(chat.type)) throw new HttpError(400, "Sohbet türü geçersiz.");
      const chatId = text(chat.id, 80);
      if (!chatId) throw new HttpError(400, "Sohbet kimliği gerekli.");
      const members = Array.from(
        new Set((Array.isArray(chat.members) ? chat.members : []).map((id) => text(id, 80)).filter(Boolean)),
      ).slice(0, 100);
      if (!members.includes(session.uid)) members.push(session.uid);
      if (chat.type === "direct") {
        if (members.length !== 2) throw new HttpError(400, "Birebir sohbet iki kişiliktir.");
        if (chatId !== `dm_${[...members].sort().join("_")}`) {
          throw new HttpError(400, "Birebir sohbet kimliği geçersiz.");
        }
      }
      // Mevcut bir sohbetin kimliği yeniden kullanılamaz: hiç kimse başka bir sohbete sonradan eklenemez.
      const existingChat = await first<ChatRow>(env.DB_CHATS, "SELECT * FROM chats WHERE id = ?", chatId);
      if (existingChat) {
        if (!(await isMember(env, chatId, session.uid))) {
          throw new HttpError(403, "Bu sohbet zaten var.");
        }
        return;
      }
      // Sohbete yalnızca kabul edilmiş arkadaşlar eklenir; başkası zorla içeri alınamaz.
      for (const member of members) {
        if (member === session.uid) continue;
        const friend = await first<{ status: string }>(env.DB_FRIENDS, "SELECT status FROM friendships WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)",
          session.uid,
          member,
          member,
          session.uid,
        );
        if (friend?.status !== "accepted") {
          throw new HttpError(403, "Sohbete yalnızca arkadaşlarınızı ekleyebilirsiniz.");
        }
      }
      await run(env.DB_CHATS, `INSERT INTO chats (id, type, name, created_by, created_at, last_message_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        chatId,
        chat.type,
        chat.type === "group" ? text(chat.name, 40) || "Grup" : null,
        session.uid,
        text(chat.createdAt, 40) || today(),
        text(chat.lastMessageAt, 40) || today(),
      );
      for (const member of members) {
        await run(env.DB_CHATS, "INSERT INTO chat_members (chat_id, uid) VALUES (?, ?) ON CONFLICT DO NOTHING", chatId, member);
      }
      return;
    }

    case "chat_delete": {
      const chat = await first<ChatRow>(env.DB_CHATS, "SELECT * FROM chats WHERE id = ?", op.id);
      if (!chat) return;
      if (chat.type !== "group") throw new HttpError(400, "Birebir sohbet silinemez.");
      if (chat.created_by !== session.uid) throw new HttpError(403, "Grubu yalnızca kurucusu siler.");

      await run(env.DB_MESSAGES, "DELETE FROM messages WHERE chat_id = ?", op.id);
      await run(env.DB_READS, "DELETE FROM reads WHERE chat_id = ?", op.id);
      await run(env.DB_CHATS, "DELETE FROM chat_members WHERE chat_id = ?", op.id);
      await run(env.DB_INVITES, "DELETE FROM invites WHERE chat_id = ?", op.id);
      await run(env.DB_CHATS, "DELETE FROM chats WHERE id = ?", op.id);
      return;
    }

    case "chat_leave": {
      if (!(await isMember(env, op.id, session.uid))) return;
      await run(env.DB_CHATS, "DELETE FROM chat_members WHERE chat_id = ? AND uid = ?", op.id, session.uid);
      return;
    }

    case "chat_remove_member": {
      const chat = await first<ChatRow>(env.DB_CHATS, "SELECT * FROM chats WHERE id = ?", op.id);
      if (!chat) return;
      if (chat.created_by !== session.uid) throw new HttpError(403, "Üyeyi yalnızca kurucu çıkarır.");
      if (op.uid === session.uid) throw new HttpError(400, "Kendinizi çıkaramazsınız.");
      await run(env.DB_CHATS, "DELETE FROM chat_members WHERE chat_id = ? AND uid = ?", op.id, op.uid);
      return;
    }

    case "message_create": {
      const message = op.message as Record<string, unknown>;
      const chatId = text(message.chatId, 80);
      if (text(message.senderUid, 80) !== session.uid) throw new HttpError(403, "Başkası adına mesaj gönderilemez.");
      if (!(await isMember(env, chatId, session.uid))) throw new HttpError(403, "Bu sohbetin üyesi değilsiniz.");
      if (text(message.ciphertext, 20_000).length === 0) throw new HttpError(400, "Şifreli gövde gerekli.");
      if (text(message.iv, 64).length === 0) throw new HttpError(400, "Şifreleme vektörü gerekli.");
      const messageId = text(message.id, 80);
      if (!messageId) throw new HttpError(400, "Mesaj kimliği gerekli.");
      const timestamp = text(message.timestamp, 40) || today();
      const parsedTimestamp = Date.parse(timestamp);
      if (!Number.isFinite(parsedTimestamp)) throw new HttpError(400, "Zaman damgası geçersiz.");
      if (parsedTimestamp > Date.now() + 5 * 60 * 1000) throw new HttpError(400, "Zaman damgası çok ileri.");
      if (parsedTimestamp < Date.now() - 30 * 60 * 1000) throw new HttpError(400, "Zaman damgası çok eski.");
      const inserted = await run(env.DB_MESSAGES, `INSERT INTO messages (id, chat_id, sender_uid, ciphertext, iv, wrapped_keys, wrapped_key_for_school, signature, timestamp, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT(id) DO NOTHING`,
        messageId,
        chatId,
        session.uid,
        text(message.ciphertext, 20_000),
        text(message.iv, 64),
        JSON.stringify(message.wrappedKeys ?? {}),
        message.wrappedKeyForSchool ? text(message.wrappedKeyForSchool, 4000) : null,
        message.signature ? text(message.signature, 4000) : null,
        timestamp,
      );
      // Aynı mesaj yeniden gönderilirse (ağ tekrarı) ikinci bildirim çıkmaz.
      if (inserted === 0) return;
      await run(env.DB_CHATS, "UPDATE chats SET last_message_at = ? WHERE id = ? AND last_message_at < ?", timestamp, chatId, timestamp);
      const members = await all<{ uid: string }>(env.DB_CHATS, "SELECT uid FROM chat_members WHERE chat_id = ?", chatId);
      pending.push(members.map((row) => row.uid).filter((id) => id !== session.uid));
      return;
    }

    case "message_delete": {
      const row = await first<MessageRow>(env.DB_MESSAGES, "SELECT * FROM messages WHERE id = ? AND chat_id = ?",
        op.messageId,
        op.chatId,
      );
      if (!row) return;
      if (row.sender_uid !== session.uid) throw new HttpError(403, "Mesajı yalnızca yazan siler.");
      await run(env.DB_MESSAGES, "UPDATE messages SET deleted = 1, ciphertext = NULL, iv = NULL, wrapped_keys = '{}', wrapped_key_for_school = NULL, signature = NULL WHERE id = ?",
        op.messageId,
      );
      return;
    }

    case "read": {
      if (!(await isMember(env, op.chatId, session.uid))) return;
      const at = Number.isFinite(op.at) ? Math.floor(op.at) : Date.now();
      await run(env.DB_READS, `INSERT INTO reads (chat_id, uid, at) VALUES (?, ?, ?)
         ON CONFLICT(chat_id, uid) DO UPDATE SET at = MAX(reads.at, excluded.at)`,
        op.chatId,
        session.uid,
        at,
      );
      return;
    }

    case "invite_create": {
      const invite = op.invite;
      if (!invite || invite.invitedBy !== session.uid) throw new HttpError(403, "Daveti yalnızca gönderen oluşturur.");
      const chatId = text(invite.chatId, 80);
      const invitedUid = text(invite.invitedUid, 80);
      const chat = await first<ChatRow>(env.DB_CHATS, "SELECT * FROM chats WHERE id = ?", chatId);
      if (!chat) throw new HttpError(404, "Sohbet bulunamadı.");
      if (chat.type !== "group") throw new HttpError(400, "Yalnızca gruba davet gönderilir.");
      if (chat.created_by !== session.uid) throw new HttpError(403, "Üye davetini yalnızca grup kurucusu yapar.");
      if (!invitedUid || !(await first(env.DB, "SELECT 1 AS ok FROM users WHERE uid = ?", invitedUid))) {
        throw new HttpError(404, "Kullanıcı bulunamadı.");
      }
      if (await isMember(env, chatId, invitedUid)) return;
      const friend = await first<{ status: string }>(env.DB_FRIENDS, "SELECT status FROM friendships WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)",
        session.uid,
        invitedUid,
        invitedUid,
        session.uid,
      );
      if (friend?.status !== "accepted") {
        throw new HttpError(403, "Gruba yalnızca arkadaşlarınızı davet edebilirsiniz.");
      }
      const openInvites = await first<{ c: number }>(env.DB_INVITES, "SELECT COUNT(*) AS c FROM invites WHERE chat_id = ? AND status = 'pending'",
        chatId,
      );
      if ((openInvites?.c ?? 0) >= 200) throw new HttpError(429, "Çok fazla bekleyen davet var.");
      await run(env.DB_INVITES, `INSERT INTO invites (id, chat_id, invited_uid, invited_by, status, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?)
         ON CONFLICT(id) DO NOTHING`,
        text(invite.id, 80),
        chatId,
        invitedUid,
        session.uid,
        text(invite.createdAt, 40) || today(),
      );
      return;
    }

    case "invite_accept": {
      const row = await first<InviteRow>(env.DB_INVITES, "SELECT * FROM invites WHERE id = ?", op.id);
      if (!row) throw new HttpError(404, "Davet bulunamadı.");
      if (row.invited_uid !== session.uid) throw new HttpError(403, "Bu davet size ait değil.");
      const count = await first<{ c: number }>(env.DB_CHATS, "SELECT COUNT(*) AS c FROM chat_members WHERE chat_id = ?", row.chat_id);
      if ((count?.c ?? 0) >= 100) throw new HttpError(400, "Grup üye sınırı aşıldı.");
      await run(env.DB_CHATS, "INSERT INTO chat_members (chat_id, uid) VALUES (?, ?) ON CONFLICT DO NOTHING", row.chat_id, session.uid);
      await run(env.DB_INVITES, "UPDATE invites SET status = 'accepted' WHERE id = ?", op.id);
      return;
    }

    case "invite_reject": {
      const row = await first<InviteRow>(env.DB_INVITES, "SELECT * FROM invites WHERE id = ?", op.id);
      if (!row) return;
      if (row.invited_uid !== session.uid) throw new HttpError(403, "Bu davet size ait değil.");
      await run(env.DB_INVITES, "DELETE FROM invites WHERE id = ?", op.id);
      return;
    }

    case "report_create": {
      const report = op.report;
      if (report.reporterUid !== session.uid) throw new HttpError(403, "Şikayeti kendi adınıza açın.");
      const reason = text(report.reason, 500).trim();
      if (reason.length < 3) throw new HttpError(400, "Şikayet sebebi yazın.");
      if (report.chatId && !(await isMember(env, report.chatId, session.uid))) {
        throw new HttpError(403, "Bu sohbetin üyesi değilsiniz.");
      }
      await run(env.DB_MODERATION, `INSERT INTO reports (id, reporter_uid, target_uid, chat_id, reason, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?)
         ON CONFLICT(id) DO NOTHING`,
        text(report.id, 80),
        session.uid,
        report.targetUid ? text(report.targetUid, 80) : null,
        report.chatId ? text(report.chatId, 80) : null,
        reason,
        text(report.createdAt, 40) || today(),
      );
      return;
    }

    case "report_status": {
      await requireAdmin(env, session.uid);
      if (!REPORT_STATUS.has(op.status)) throw new HttpError(400, "Rapor durumu geçersiz.");
      await run(env.DB_MODERATION, "UPDATE reports SET status = ? WHERE id = ?", op.status, op.id);
      return;
    }

    case "audit": {
      await requireAdmin(env, session.uid);
      if (!AUDIT_ACTIONS.has(op.log.action)) throw new HttpError(400, "Kayıt türü geçersiz.");
      await run(env.DB_AUDIT, `INSERT INTO audit_logs (id, admin_uid, action, target_id, timestamp)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`,
        text(op.log.id, 80),
        session.uid,
        op.log.action,
        op.log.targetId ? text(op.log.targetId, 80) : null,
        text(op.log.timestamp, 40) || today(),
      );
      return;
    }

    case "school_key": {
      await requireAdmin(env, session.uid);
      if (!op.publicKey || typeof op.publicKey !== "object") throw new HttpError(400, "Açık anahtar gerekli.");
      const escrowText = typeof op.escrow === "string" ? op.escrow.trim() : "";
      if (escrowText) {
        if (escrowText.length > 20_000) throw new HttpError(400, "Yönetim anahtarı yedeği çok büyük.");
        let valid = false;
        try {
          const parsed = JSON.parse(escrowText) as { type?: string; ciphertext?: string; salt?: string; iv?: string; publicKey?: unknown };
          valid =
            parsed.type === "celalmessenger-school-key" &&
            typeof parsed.ciphertext === "string" &&
            parsed.ciphertext.length > 0 &&
            typeof parsed.salt === "string" &&
            typeof parsed.iv === "string" &&
            Boolean(parsed.publicKey);
        } catch {
          valid = false;
        }
        if (!valid) throw new HttpError(400, "Yönetim anahtarı yedeği geçersiz.");
      }
      const exists = await first(env.DB_CONFIG, "SELECT 1 AS ok FROM config WHERE key = 'school_public_key'");
      if (exists) throw new HttpError(409, "Okul anahtarı zaten tanımlı.");
      await run(env.DB_CONFIG, "INSERT INTO config (key, value) VALUES ('school_public_key', ?)", JSON.stringify(op.publicKey));
      // Okul özel anahtarı sunucuda saklanmaz.
      await run(env.DB_CONFIG, "DELETE FROM config WHERE key = 'school_private_key_escrow'");
      return;
    }

    default:
      throw new HttpError(400, "Bilinmeyen işlem.");
  }
}

async function notifyMembers(env: Env, memberIds: string[], senderUid: string): Promise<void> {
  if (memberIds.length === 0) return;
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) return;
  const vapidPublic = env.VAPID_PUBLIC_KEY;
  const vapidPrivate = env.VAPID_PRIVATE_KEY;
  const vapidSubject = env.VAPID_SUBJECT;
  const sender = await first<{ username: string }>(env.DB, "SELECT username FROM users WHERE uid = ?", senderUid);
  const placeholders = memberIds.map(() => "?").join(",");
  const subs = await all<{ id: string; endpoint: string; p256dh: string; auth: string }>(env.DB_PUSH, `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE uid IN (${placeholders})`,
    ...memberIds,
  );
  const payload = {
    title: "CelalMessenger",
    body: sender ? `@${sender.username} yeni bir mesaj gönderdi.` : "Yeni bir mesajınız var.",
    url: "/",
  };
  await Promise.allSettled(
    subs.map(async (sub) => {
      const ok = await sendWebPush(sub, payload, {
        VAPID_PUBLIC_KEY: vapidPublic,
        VAPID_PRIVATE_KEY: vapidPrivate,
        VAPID_SUBJECT: vapidSubject,
      });
      if (!ok) await run(env.DB_PUSH, "DELETE FROM push_subscriptions WHERE id = ?", sub.id).catch(() => undefined);
    }),
  );
}

// --- İstek sınırı: kullanıcı başına dakikada 120 istek (D1'de kalıcı) ---
async function checkRate(env: Env, uid: string): Promise<void> {
  await checkD1Rate(env, `user:${uid}`, 120, 60_000);
}

async function checkD1Rate(env: Env, key: string, limit: number, windowMs = 60_000): Promise<void> {
  const now = Date.now();
  const row = await first<{ count: number; reset_at: number }>(env.DB_CONFIG, "SELECT count, reset_at FROM rate_limits WHERE key = ?", key);
  if (!row || row.reset_at <= now) {
    await run(env.DB_CONFIG, "INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = ?", key, now + windowMs, now + windowMs);
    return;
  }
  if (row.count >= limit) throw new HttpError(429, "Çok fazla istek. Biraz bekleyin.");
  await run(env.DB_CONFIG, "UPDATE rate_limits SET count = count + 1 WHERE key = ?", key);
}

// --- IP başına hız sınırı (Worker belleğinde) ---
const ipRate = new Map<string, { count: number; reset: number }>();

function clientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "unknown";
}

function checkIpRate(request: Request, key: string, limit: number, windowMs = 60_000): void {
  const now = Date.now();
  if (ipRate.size > 10_000) ipRate.clear();
  const bucket = `${key}:${clientIp(request)}`;
  const entry = ipRate.get(bucket);
  if (!entry || entry.reset <= now) {
    ipRate.set(bucket, { count: 1, reset: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > limit) throw new HttpError(429, "Çok fazla istek. Biraz bekleyin.");
}

const ADMIN_CLAIM_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_CLAIM_THRESHOLD = 5;
const ADMIN_CLAIM_BASE_LOCK_MS = 15 * 60 * 1000;
const ADMIN_CLAIM_MAX_LOCK_MS = 24 * 60 * 60 * 1000;

async function getAdminClaimLimit(env: Env, key: string): Promise<{ count: number; window_start: number; blocked_until: number }> {
  const row = await first<{ count: number; window_start: number; blocked_until: number }>(
    env.DB_CONFIG,
    "SELECT count, window_start, blocked_until FROM admin_claim_limits WHERE key = ?",
    key,
  );
  return row ?? { count: 0, window_start: 0, blocked_until: 0 };
}

async function checkAdminClaimLimits(env: Env, ip: string): Promise<void> {
  const now = Date.now();
  const keys = [`ip:${ip}`, "global"];
  for (const key of keys) {
    const row = await getAdminClaimLimit(env, key);
    if (row.blocked_until > now) {
      const remaining = Math.ceil((row.blocked_until - now) / 1000);
      throw new HttpError(429, `Çok fazla hatalı deneme. ${remaining} saniye bekleyin.`);
    }
  }
}

async function recordAdminClaimFailure(env: Env, ip: string): Promise<void> {
  const now = Date.now();
  const keys = [`ip:${ip}`, "global"];
  for (const key of keys) {
    const row = await getAdminClaimLimit(env, key);
    let count = row.count;
    let windowStart = row.window_start;
    let blockedUntil = row.blocked_until;
    if (windowStart === 0 || now - windowStart >= ADMIN_CLAIM_WINDOW_MS) {
      count = 0;
      windowStart = now;
      blockedUntil = 0;
    }
    count += 1;
    if (count >= ADMIN_CLAIM_THRESHOLD) {
      const exponent = count - ADMIN_CLAIM_THRESHOLD;
      const lockMs = Math.min(ADMIN_CLAIM_BASE_LOCK_MS * 2 ** exponent, ADMIN_CLAIM_MAX_LOCK_MS);
      const base = Math.max(now, blockedUntil);
      blockedUntil = base + lockMs;
    }
    await run(
      env.DB_CONFIG,
      `INSERT INTO admin_claim_limits (key, count, window_start, blocked_until) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET count = excluded.count, window_start = excluded.window_start, blocked_until = excluded.blocked_until`,
      key,
      count,
      windowStart,
      blockedUntil,
    );
  }
}

async function clearAdminClaimLimits(env: Env, ip: string): Promise<void> {
  await run(env.DB_CONFIG, "DELETE FROM admin_claim_limits WHERE key = ? OR key = ?", `ip:${ip}`, "global");
}

async function verifyTurnstile(env: Env, token: string, ip: string): Promise<boolean> {
  if (!env.TURNSTILE_SECRET_KEY) return false;
  if (!token) return false;
  const body = new FormData();
  body.set("secret", env.TURNSTILE_SECRET_KEY);
  body.set("response", token);
  body.set("remoteip", ip);
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body,
  });
  const data = (await response.json().catch(() => ({}))) as { success?: boolean };
  return data.success === true;
}

// --- HTTP yönlendirme ---
async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;

  if (route === "GET /api/health") return json({ ok: true, time: today() });

  if (route === "GET /api/messages") {
    const session = await requireSession(request, env);
    await checkRate(env, session.uid);
    const chatId = text(url.searchParams.get("chatId") ?? "", 80);
    if (!chatId) throw new HttpError(400, "Sohbet kimliği gerekli.");
    if (!(await isMember(env, chatId, session.uid))) throw new HttpError(403, "Bu sohbetin üyesi değilsiniz.");
    const before = url.searchParams.get("before");
    const limitRaw = Number(url.searchParams.get("limit") ?? 50);
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 50, 1), 100);
    let sql = "SELECT id, chat_id, sender_uid, ciphertext, iv, wrapped_keys, wrapped_key_for_school, signature, timestamp, deleted FROM messages WHERE chat_id = ?";
    const params: unknown[] = [chatId];
    if (before) {
      sql += " AND timestamp < ?";
      params.push(text(before, 40));
    }
    sql += " ORDER BY timestamp DESC LIMIT ?";
    params.push(limit);
    const rows = await all<MessageRow>(env.DB_MESSAGES, sql, ...params);
    return json({ messages: rows.map(toMessage).reverse() });
  }

  if (route === "GET /api/state") {
    const session = await requireSession(request, env);
    await checkRate(env, session.uid);
    const admin = await isAdmin(env, session.uid);
    return json(await buildState(env, session.uid, admin));
  }

  if (route === "POST /api/sync") {
    const session = await requireSession(request, env);
    await checkRate(env, session.uid);
    const body = await readBody<{ ops?: Op[] }>(request);
    const ops = Array.isArray(body.ops) ? body.ops.slice(0, 200) : [];
    const pending: string[][] = [];
    for (const op of ops) await applyOp(env, session, op, pending);

    const recipients = Array.from(new Set(pending.flat()));
    if (recipients.length > 0) {
      ctx.waitUntil(notifyMembers(env, recipients, session.uid).catch(() => undefined));
    }

    const admin = await isAdmin(env, session.uid);
    return json(await buildState(env, session.uid, admin));
  }

  if (route === "POST /api/admin/claim") {
    const session = await requireSession(request, env);
    checkIpRate(request, "admin-claim", 10);
    const ip = clientIp(request);
    const body = await readBody<{ password?: string; code?: string; turnstileToken?: string }>(request);
    const code = (body.code ?? "").trim();
    const setupCode = (env.ADMIN_SETUP_CODE ?? "").trim();
    if (setupCode.length < 16) throw new HttpError(400, "Yönetici kurulum kodu tanımlı değil.");
    if (!env.FIREBASE_API_KEY) throw new HttpError(400, "Sunucuda Firebase API anahtarı yok.");

    // Owner admin bir kez atandıktan sonra bu uç tamamen kapalıdır.
    const existingAdmin = await first<{ c: number }>(env.DB, "SELECT COUNT(*) AS c FROM users WHERE role = 'admin'");
    if ((existingAdmin?.c ?? 0) > 0) throw new HttpError(403, "Yönetici zaten atanmış.");

    // Turnstile varsa kontrol et; yoksa atla.
    if (env.TURNSTILE_SECRET_KEY) {
      const turnstileOk = await verifyTurnstile(env, body.turnstileToken ?? "", ip);
      if (!turnstileOk) throw new HttpError(400, "İnsan doğrulaması başarısız.");
    }

    // D1'de kalıcı hız sınırı: aynı IP ve genel başarısız denemeler.
    await checkAdminClaimLimits(env, ip);

    // Deneme sınırı: 5 hatalı denemeden sonra 15 dakika (uid bazlı, eski davranış).
    const attempt = await first<{ count: number; blocked_until: number }>(env.DB_CONFIG, "SELECT count, blocked_until FROM admin_attempts WHERE uid = ?",
      session.uid,
    );
    if (attempt && attempt.blocked_until > Date.now()) {
      const remaining = Math.ceil((attempt.blocked_until - Date.now()) / 1000);
      throw new HttpError(429, `Çok fazla hatalı deneme. ${remaining} saniye bekleyin.`);
    }

    const fail = async (message: string, status = 400): Promise<never> => {
      const count = (attempt?.count ?? 0) + 1;
      const blocked = count >= 5 ? Date.now() + 15 * 60 * 1000 : 0;
      await run(env.DB_CONFIG, `INSERT INTO admin_attempts (uid, count, blocked_until) VALUES (?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET count = ?, blocked_until = ?`,
        session.uid,
        count >= 5 ? 0 : count,
        blocked,
        count >= 5 ? 0 : count,
        blocked,
      );
      await recordAdminClaimFailure(env, ip);
      throw new HttpError(status, message);
    };

    const used = await first(env.DB_CONFIG, "SELECT 1 AS ok FROM config WHERE key = 'admin_setup_code_used'");
    if (used) await fail("Kurulum kodu tek kullanımlıktır.", 409);

    if (!timingSafeEqualText(code, setupCode)) await fail("Kurulum kodu yanlış.");
    if (!session.email) await fail("Hesap e-postası bulunamadı.");

    const verifiedUid = await verifyFirebasePassword(session.email, body.password ?? "", env.FIREBASE_API_KEY);
    if (!verifiedUid || verifiedUid !== session.uid) await fail("Şifre yanlış.");

    const target = await first<{ role: string }>(env.DB, "SELECT role FROM users WHERE uid = ?", session.uid);
    if (!target) {
      await recordAdminClaimFailure(env, ip);
      throw new HttpError(400, "Profil bilgisi henüz sunucuya yazılmadı. Birkaç saniye sonra tekrar deneyin.");
    }

    await run(env.DB, "UPDATE users SET role = 'admin' WHERE uid = ?", session.uid);
    // Eşzamanlı iki atama olursa ikincisi geri alınır: yönetici tek kalır.
    const adminCount = await first<{ c: number }>(env.DB, "SELECT COUNT(*) AS c FROM users WHERE role = 'admin'");
    if ((adminCount?.c ?? 0) > 1) {
      await run(env.DB, "UPDATE users SET role = 'user' WHERE uid = ?", session.uid);
      await fail("Yönetici zaten atanmış.", 409);
    }
    await run(env.DB_CONFIG, "DELETE FROM admin_attempts WHERE uid = ?", session.uid);
    await clearAdminClaimLimits(env, ip);
    await run(env.DB_CONFIG, "INSERT INTO config (key, value) VALUES ('admin_setup_code_used', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", session.uid);
    await run(env.DB_AUDIT, "INSERT INTO audit_logs (id, admin_uid, action, target_id, timestamp) VALUES (?, ?, 'admin_claim', ?, ?)",
      crypto.randomUUID(),
      session.uid,
      session.uid,
      today(),
    );
    return json({ ok: true });
  }

  if (route === "GET /api/admin/messages") {
    const session = await requireSession(request, env);
    await checkRate(env, session.uid);
    // Yönetim mesajları okuma uç noktası: yalnızca yönetici rolü.
    await requireAdmin(env, session.uid);
    const chatId = text(url.searchParams.get("chatId") ?? "", 80);
    const rows = chatId
      ? await all<MessageRow>(env.DB_MESSAGES, "SELECT * FROM messages WHERE chat_id = ? ORDER BY timestamp ASC", chatId)
      : await all<MessageRow>(env.DB_MESSAGES, "SELECT * FROM messages ORDER BY timestamp ASC");
    const senderRows = await all<{ uid: string; username: string }>(env.DB, "SELECT uid, username FROM users",
    );
    const chatRows = await all<ChatRow>(env.DB_CHATS, "SELECT * FROM chats ORDER BY last_message_at DESC");
    const memberRows = await all<{ chat_id: string; uid: string }>(env.DB_CHATS, "SELECT chat_id, uid FROM chat_members",
    );
    return json({
      messages: rows.map(toMessage),
      senders: Object.fromEntries(senderRows.map((row) => [row.uid, row.username])),
      chats: chatRows.map((chat) => ({
        id: chat.id,
        type: chat.type,
        name: chat.name,
        members: memberRows.filter((row) => row.chat_id === chat.id).map((row) => row.uid),
      })),
    });
  }

  if (route === "GET /api/push/key") {
    if (!env.VAPID_PUBLIC_KEY) throw new HttpError(404, "Push kapalı.");
    return json({ publicKey: env.VAPID_PUBLIC_KEY });
  }

  if (route === "POST /api/push/subscribe") {
    const session = await requireSession(request, env);
    const body = await readBody<{ endpoint?: string; keys?: { p256dh?: string; auth?: string } }>(request);
    const endpoint = text(body.endpoint, 500);
    const p256dh = text(body.keys?.p256dh, 200);
    const auth = text(body.keys?.auth, 100);
    if (!endpoint.startsWith("https://") || !p256dh || !auth) throw new HttpError(400, "Abonelik geçersiz.");
    await run(env.DB_PUSH, `INSERT INTO push_subscriptions (id, uid, endpoint, p256dh, auth, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET uid = excluded.uid, p256dh = excluded.p256dh, auth = excluded.auth`,
      crypto.randomUUID(),
      session.uid,
      endpoint,
      p256dh,
      auth,
      today(),
    );
    return json({ ok: true });
  }

  if (route === "DELETE /api/push/subscribe") {
    const session = await requireSession(request, env);
    const body = await readBody<{ endpoint?: string }>(request);
    await run(env.DB_PUSH, "DELETE FROM push_subscriptions WHERE uid = ? AND endpoint = ?",
      session.uid,
      text(body.endpoint, 500),
    );
    return json({ ok: true });
  }

  if (route === "POST /api/push/test") {
    const session = await requireSession(request, env);
    await checkRate(env, session.uid);
    const subs = await all<{ id: string; endpoint: string; p256dh: string; auth: string }>(env.DB_PUSH, "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE uid = ?",
      session.uid,
    );
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) throw new HttpError(400, "Push anahtarları tanımlı değil.");
    const vapidPublic = env.VAPID_PUBLIC_KEY;
    const vapidPrivate = env.VAPID_PRIVATE_KEY;
    const vapidSubject = env.VAPID_SUBJECT ?? "mailto:yonetim@okul.edu.tr";
    let sent = 0;
    const results = await Promise.allSettled(
      subs.map(async (sub) => {
        const ok = await sendWebPush(
          sub,
          { title: "CelalMessenger", body: "Bildirimler çalışıyor.", url: "/" },
          {
            VAPID_PUBLIC_KEY: vapidPublic,
            VAPID_PRIVATE_KEY: vapidPrivate,
            VAPID_SUBJECT: vapidSubject,
          },
        );
        if (ok) sent += 1;
        else await run(env.DB_PUSH, "DELETE FROM push_subscriptions WHERE id = ?", sub.id).catch(() => undefined);
        return ok;
      }),
    );
    sent = results.filter((r) => r.status === "fulfilled" && r.value).length;
    return json({ sent });
  }

  throw new HttpError(404, "Bulunamadı.");
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    let headers: Record<string, string> = {};
    try {
      const allowedMethods = new Set(["GET", "POST", "DELETE", "OPTIONS"]);
      if (!allowedMethods.has(request.method)) {
        throw new HttpError(405, "İzin verilmeyen metot.");
      }

      const contentLength = Number(request.headers.get("content-length") ?? "0");
      if (Number.isFinite(contentLength) && contentLength > 1_048_576) {
        throw new HttpError(413, "İstek çok büyük.");
      }

      // Tarayıcıdan gelen istekler için Origin denetimi cors() içinde yapılır.
      checkIpRate(request, "api", 600);

      headers = cors(request, env);
      if (request.method === "OPTIONS") {
        const preflight = new Headers(headers);
        for (const [key, value] of Object.entries(securityHeaders())) preflight.set(key, value);
        return new Response(null, { status: 204, headers: preflight });
      }
      const response = await handle(request, env, ctx);
      const merged = new Headers(response.headers);
      for (const [key, value] of Object.entries(headers)) merged.set(key, value);
      for (const [key, value] of Object.entries(securityHeaders())) merged.set(key, value);
      return new Response(response.body, { status: response.status, headers: merged });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof HttpError ? error.message : "Sunucu hatası.";
      const mergedHeaders = { ...headers, ...securityHeaders() };
      return json({ error: message }, status, mergedHeaders);
    }
  },
};

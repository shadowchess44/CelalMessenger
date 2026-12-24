import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Vite "node:sqlite" adını tanımadığı için Node'un kendi yükleyicisi kullanılır.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = InstanceType<typeof DatabaseSync>;

const { accounts, passwords } = vi.hoisted(() => ({
  accounts: {
    tok_a: { uid: "u_a", email: "a@okul.edu.tr", emailVerified: true },
    tok_b: { uid: "u_b", email: "b@okul.edu.tr", emailVerified: true },
    tok_c: { uid: "u_c", email: "c@okul.edu.tr", emailVerified: true },
    tok_d: { uid: "u_d", email: "d@okul.edu.tr", emailVerified: true },
    tok_e: { uid: "u_e", email: "e@okul.edu.tr", emailVerified: true },
  } as Record<string, { uid: string; email: string; emailVerified: boolean }>,
  passwords: {
    "d@okul.edu.tr": "u_d",
    "e@okul.edu.tr": "u_e",
  } as Record<string, string>,
}));

vi.mock("../worker/src/firebase", () => ({
  verifyFirebaseToken: async (token: string) => accounts[token] ?? null,
  verifyFirebasePassword: async (email: string) => passwords[email] ?? null,
}));

const worker = (await import("../worker/src/index")).default;
const schema = readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8");

type Json = Record<string, any>;

function makeD1(sqlite: DatabaseSync) {
  return {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      let params: unknown[] = [];
      const api = {
        bind(...values: unknown[]) {
          params = values;
          return api;
        },
        async first() {
          return (statement.get(...(params as never[])) as Json | undefined) ?? null;
        },
        async all() {
          return { results: statement.all(...(params as never[])) as Json[] };
        },
        async run() {
          const result = statement.run(...(params as never[]));
          return { meta: { changes: Number(result.changes ?? 0) } };
        },
      };
      return api;
    },
  };
}

let sqlite: DatabaseSync;
let env: Json;

function profileOp(uid: string, username: string) {
  return {
    type: "profile",
    profile: {
      uid,
      username,
      usernameLower: username,
      email: "sahte@disaridan.gelir",
      avatarEmoji: "🦊",
      avatarBg: "grad-1",
      bio: "",
      status: "online",
      role: "admin",
      createdAt: "2026-01-01T00:00:00.000Z",
      lastSeenAt: "2026-01-01T00:00:00.000Z",
    },
    publicKey: { kty: "EC", x: "x", y: "y" },
    signingPublicKey: null,
  };
}

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = {
    origin: "http://localhost:3000",
    "content-type": "application/json",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const request = new Request(`https://api.test${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await worker.fetch(request, env, { waitUntil: () => undefined });
  const data = (await response.json().catch(() => ({}))) as Json;
  return { status: response.status, data };
}

async function sync(token: string, ops: unknown[]) {
  return call(token, "POST", "/api/sync", { ops });
}

async function state(token: string) {
  const result = await call(token, "GET", "/api/state");
  expect(result.status).toBe(200);
  return result.data;
}

async function seed(): Promise<void> {
  await sync("tok_a", [profileOp("u_a", "ali")]);
  await sync("tok_b", [profileOp("u_b", "berk")]);
  await sync("tok_c", [profileOp("u_c", "can")]);
}

async function addFriend(tokenA: string, uidA: string, tokenB: string, uidB: string): Promise<string> {
  const id = `dm_${[uidA, uidB].sort().join("_")}`;
  const requested = await sync(tokenA, [
    { type: "friend_request", id, users: [uidA, uidB], createdAt: "2026-01-01T00:00:00.000Z" },
  ]);
  expect(requested.status).toBe(200);
  const accepted = await sync(tokenB, [{ type: "friend_accept", id }]);
  expect(accepted.status).toBe(200);
  return id;
}

function groupOp(id: string, creator: string, members: string[]) {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    type: "chat_create",
    chat: { id, type: "group", name: "Grup", members, createdBy: creator, createdAt: now, lastMessageAt: now },
  };
}

function directOp(id: string, creator: string, members: string[]) {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    type: "chat_create",
    chat: { id, type: "direct", name: null, members, createdBy: creator, createdAt: now, lastMessageAt: now },
  };
}

function messageOp(id: string, chatId: string, senderUid: string, wrappedForSchool: string | null = null) {
  return {
    type: "message_create",
    message: {
      id,
      chatId,
      senderUid,
      ciphertext: "c2l2cmU=",
      iv: "aXY=",
      wrappedKeys: {},
      wrappedKeyForSchool: wrappedForSchool,
      signature: null,
      timestamp: new Date().toISOString(),
      deleted: false,
    },
  };
}

function makeAdmin(uid: string): void {
  sqlite.prepare("UPDATE users SET role = 'admin' WHERE uid = ?").run(uid);
}

const validEscrow = JSON.stringify({
  type: "celalmessenger-school-key",
  version: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  publicKey: { kty: "EC", x: "okul-x", y: "okul-y" },
  salt: "dHV6",
  iv: "aXY=",
  ciphertext: "c2l2cmVsaS1rZXk=",
  iterations: 1000,
});

describe("Worker yetki denetimleri", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ success: true }) })));
    sqlite = new DatabaseSync(":memory:");
    sqlite.exec(schema);
    const d1 = makeD1(sqlite);
    env = {
      DB: d1,
      DB_FRIENDS: d1,
      DB_CHATS: d1,
      DB_MESSAGES: d1,
      DB_READS: d1,
      DB_INVITES: d1,
      DB_MODERATION: d1,
      DB_AUDIT: d1,
      DB_PUSH: d1,
      DB_CONFIG: d1,
      FIREBASE_PROJECT_ID: "test",
      FIREBASE_API_KEY: "key",
      ALLOWED_ORIGINS: "http://localhost:3000",
      ADMIN_SETUP_CODE: "cok-gizli-kurulum-kodu-1234",
      TURNSTILE_SECRET_KEY: "test-turnstile-secret",
      VAPID_PUBLIC_KEY: "BHeNu3OS9lUM2oh2ocG-iTCsmM6yoSZMpGuyfKsAhiKRBvGqQkH8VSv8Y6pJ3piGrzg1iGkbCB14UEFuilK5qD0",
      VAPID_PRIVATE_KEY: "QzfF_DZp6ix3Q2Vp1y8J1SjUYrA7Mh2b4t0g3p-ooBo",
      VAPID_SUBJECT: "mailto:test@okul.edu.tr",
    };
  });

  it("kullanıcı e-postası istemciye yazılan değerden değil kimlikten gelir, başkalarının e-postası gizlenir", async () => {
    await seed();
    await addFriend("tok_a", "u_a", "tok_b", "u_b");
    const data = await state("tok_a");
    const ali = data.users.find((user: Json) => user.uid === "u_a");
    const berk = data.users.find((user: Json) => user.uid === "u_b");
    expect(ali.email).toBe("a@okul.edu.tr");
    expect(berk.email).toBe("");
    expect(ali.role).toBe("user");
  });

  it("mevcut sohbetin kimliği kullanılarak sohbete sonradan katılınamaz", async () => {
    await seed();
    await addFriend("tok_a", "u_a", "tok_b", "u_b");

    const created = await sync("tok_a", [groupOp("grp_x", "u_a", ["u_a", "u_b"])]);
    expect(created.status).toBe(200);

    const hijack = await sync("tok_c", [groupOp("grp_x", "u_c", ["u_c"])]);
    expect(hijack.status).toBe(403);

    const chat = (await state("tok_a")).chats.find((item: Json) => item.id === "grp_x");
    expect(chat.members.sort()).toEqual(["u_a", "u_b"]);
  });

  it("birebir sohbet kimliği üyelerle uyuşmazsa ve arkadaş değilse sohbet açılmaz", async () => {
    await seed();
    const mismatch = await sync("tok_a", [directOp("dm_u_a_u_b", "u_a", ["u_a", "u_c"])]);
    expect(mismatch.status).toBe(400);

    const notFriend = await sync("tok_a", [directOp("dm_u_a_u_c", "u_a", ["u_a", "u_c"])]);
    expect(notFriend.status).toBe(403);

    await addFriend("tok_a", "u_a", "tok_b", "u_b");
    const ok = await sync("tok_a", [directOp("dm_u_a_u_b", "u_a", ["u_a", "u_b"])]);
    expect(ok.status).toBe(200);

    // İkinci kullanıcı aynı birebir sohbeti kendi adına yeniden açmaya çalışırsa sessizce geçer.
    const again = await sync("tok_b", [directOp("dm_u_a_u_b", "u_b", ["u_a", "u_b"])]);
    expect(again.status).toBe(200);
  });

  it("davet yalnızca gruba, kurucudan ve arkadaşa gider; başkası daveti kabul edemez", async () => {
    await seed();
    await sync("tok_d", [profileOp("u_d", "deniz")]);
    await sync("tok_e", [profileOp("u_e", "ece")]);
    await addFriend("tok_a", "u_a", "tok_b", "u_b");
    await addFriend("tok_a", "u_a", "tok_c", "u_c");
    await addFriend("tok_a", "u_a", "tok_d", "u_d");
    const now = "2026-01-01T00:00:00.000Z";
    const invite = (id: string, chatId: string, invitedUid: string, invitedBy: string) => ({
      type: "invite_create",
      invite: { id, chatId, invitedUid, invitedBy, createdAt: now },
    });

    await sync("tok_a", [directOp("dm_u_a_u_b", "u_a", ["u_a", "u_b"])]);
    await sync("tok_a", [groupOp("grp_g", "u_a", ["u_a", "u_b"])]);

    const direct = await sync("tok_a", [invite("i1", "dm_u_a_u_b", "u_c", "u_a")]);
    expect(direct.status).toBe(400);

    const notCreator = await sync("tok_b", [invite("i2", "grp_g", "u_c", "u_b")]);
    expect(notCreator.status).toBe(403);

    const notFriend = await sync("tok_a", [invite("i3", "grp_g", "u_e", "u_a")]);
    expect(notFriend.status).toBe(403);

    const valid = await sync("tok_a", [invite("i4", "grp_g", "u_c", "u_a")]);
    expect(valid.status).toBe(200);

    const wrongUser = await sync("tok_b", [{ type: "invite_accept", id: "i4" }]);
    expect(wrongUser.status).toBe(403);

    const accepted = await sync("tok_c", [{ type: "invite_accept", id: "i4" }]);
    expect(accepted.status).toBe(200);
    const chat = (await state("tok_a")).chats.find((item: Json) => item.id === "grp_g");
    expect(chat.members).toContain("u_c");
  });

  it("arkadaşlık isteği iki kez eklenmez ve kendi isteğini onaylamak yasaktır", async () => {
    await seed();
    const id = "dm_u_a_u_b";
    const op = { type: "friend_request", id, users: ["u_a", "u_b"], createdAt: "2026-01-01T00:00:00.000Z" };
    expect((await sync("tok_a", [op])).status).toBe(200);
    expect((await sync("tok_a", [{ ...op, id: "baska_id" }])).status).toBe(200);
    const friendships = (await state("tok_a")).friendships;
    expect(friendships.filter((item: Json) => item.users.includes("u_a"))).toHaveLength(1);

    const selfAccept = await sync("tok_a", [{ type: "friend_accept", id }]);
    expect(selfAccept.status).toBe(403);

    const unknown = await sync("tok_a", [
      { type: "friend_request", id: "x", users: ["u_a", "u_yok"], createdAt: "2026-01-01T00:00:00.000Z" },
    ]);
    expect(unknown.status).toBe(404);

    const stranger = await sync("tok_c", [{ type: "friend_remove", id }]);
    expect(stranger.status).toBe(403);
  });

  it("mesaj, silme ve üye çıkarma işlemleri üyelik ve sahiplik denetiminden geçer", async () => {
    await seed();
    await addFriend("tok_a", "u_a", "tok_b", "u_b");
    await sync("tok_a", [directOp("dm_u_a_u_b", "u_a", ["u_a", "u_b"])]);
    await sync("tok_a", [groupOp("grp_g", "u_a", ["u_a", "u_b"])]);

    const outsider = await sync("tok_c", [messageOp("m1", "dm_u_a_u_b", "u_c")]);
    expect(outsider.status).toBe(403);
    const spoof = await sync("tok_b", [messageOp("m2", "dm_u_a_u_b", "u_a")]);
    expect(spoof.status).toBe(403);

    const sent = await sync("tok_a", [messageOp("m3", "dm_u_a_u_b", "u_a")]);
    expect(sent.status).toBe(200);
    // Aynı mesajın ağ tekrarı sorun çıkarmaz.
    expect((await sync("tok_a", [messageOp("m3", "dm_u_a_u_b", "u_a")])).status).toBe(200);

    const deleteOther = await sync("tok_b", [{ type: "message_delete", chatId: "dm_u_a_u_b", messageId: "m3" }]);
    expect(deleteOther.status).toBe(403);
    const deleteOwn = await sync("tok_a", [{ type: "message_delete", chatId: "dm_u_a_u_b", messageId: "m3" }]);
    expect(deleteOwn.status).toBe(200);

    const removeByMember = await sync("tok_b", [{ type: "chat_remove_member", id: "grp_g", uid: "u_a" }]);
    expect(removeByMember.status).toBe(403);
    const deleteDirect = await sync("tok_a", [{ type: "chat_delete", id: "dm_u_a_u_b" }]);
    expect(deleteDirect.status).toBe(400);
    const deleteGroupByMember = await sync("tok_b", [{ type: "chat_delete", id: "grp_g" }]);
    expect(deleteGroupByMember.status).toBe(403);
  });

  it("yönetici işlemleri yönetici olmayana kapalıdır ve yönetici tek atanır", async () => {
    await seed();
    expect((await sync("tok_a", [{ type: "report_status", id: "r1", status: "closed" }])).status).toBe(403);
    expect((await sync("tok_a", [{ type: "school_key", publicKey: { kty: "EC", x: "x", y: "y" } }])).status).toBe(403);
    expect(
      (
        await sync("tok_a", [
          {
            type: "audit",
            log: { id: "l1", adminUid: "u_a", action: "unlock", targetId: null, timestamp: "2026-01-01T00:00:00.000Z" },
          },
        ])
      ).status,
    ).toBe(403);

    // Profil satırı olmadan atama yapılmaz; işlem başarılı görünüp yetki vermez.
    const missingRow = await call("tok_d", "POST", "/api/admin/claim", {
      password: "dogru",
      code: "cok-gizli-kurulum-kodu-1234",
      turnstileToken: "ok",
    });
    expect(missingRow.status).toBe(400);
    expect(missingRow.data.error).toContain("Profil");

    await sync("tok_d", [profileOp("u_d", "deniz")]);
    const wrongCode = await call("tok_d", "POST", "/api/admin/claim", { password: "dogru", code: "yanlis", turnstileToken: "ok" });
    expect(wrongCode.status).toBe(400);

    const claimed = await call("tok_d", "POST", "/api/admin/claim", {
      password: "dogru",
      code: "cok-gizli-kurulum-kodu-1234",
      turnstileToken: "ok",
    });
    expect(claimed.status).toBe(200);
    const d = (await state("tok_d")).users.find((user: Json) => user.uid === "u_d");
    expect(d.role).toBe("admin");

    await sync("tok_e", [profileOp("u_e", "ece")]);
    const second = await call("tok_e", "POST", "/api/admin/claim", {
      password: "dogru",
      code: "cok-gizli-kurulum-kodu-1234",
      turnstileToken: "ok",
    });
    expect(second.status).toBe(409);
  });

  it("yönetici mesajları okuyabilir; normal üye ve yabancı 403 alır", async () => {
    await seed();
    await sync("tok_c", [profileOp("u_c", "can")]);
    makeAdmin("u_a");
    await addFriend("tok_a", "u_a", "tok_b", "u_b");
    await addFriend("tok_b", "u_b", "tok_c", "u_c");
    await sync("tok_a", [directOp("dm_u_a_u_b", "u_a", ["u_a", "u_b"])]);
    await sync("tok_b", [directOp("dm_u_b_u_c", "u_b", ["u_b", "u_c"])]);
    await sync("tok_a", [messageOp("m_ab", "dm_u_a_u_b", "u_a", "okul-kopyasi-1")]);
    await sync("tok_b", [messageOp("m_bc", "dm_u_b_u_c", "u_b", "okul-kopyasi-2")]);

    // Yönetici, üyesi olmadığı sohbetin mesajlarını da yönetim uç noktasından okur.
    const ownChat = await call("tok_a", "GET", "/api/admin/messages?chatId=dm_u_a_u_b");
    expect(ownChat.status).toBe(200);
    expect(ownChat.data.messages).toHaveLength(1);
    expect(ownChat.data.messages[0].wrappedKeyForSchool).toBe("okul-kopyasi-1");
    expect(ownChat.data.senders.u_a).toBe("ali");

    const otherChat = await call("tok_a", "GET", "/api/admin/messages?chatId=dm_u_b_u_c");
    expect(otherChat.status).toBe(200);
    expect(otherChat.data.messages[0].wrappedKeyForSchool).toBe("okul-kopyasi-2");

    const all = await call("tok_a", "GET", "/api/admin/messages");
    expect(all.status).toBe(200);
    expect(all.data.messages.map((m: Json) => m.id).sort()).toEqual(["m_ab", "m_bc"]);
    // E-posta alanı yönetim yanıtına da eklenmez.
    expect(JSON.stringify(all.data)).not.toContain("@okul.edu.tr");

    // Normal üye (sohbetin üyesi olsa da) yönetim uç noktasına erişemez.
    const memberOwn = await call("tok_b", "GET", "/api/admin/messages?chatId=dm_u_a_u_b");
    expect(memberOwn.status).toBe(403);
    const memberAny = await call("tok_b", "GET", "/api/admin/messages");
    expect(memberAny.status).toBe(403);

    // Üye olmadığı sohbeti normal kullanıcı ne yönetim uç noktasından ne de durumdan okur.
    const outsider = await call("tok_c", "GET", "/api/admin/messages?chatId=dm_u_a_u_b");
    expect(outsider.status).toBe(403);
    const cState = await state("tok_c");
    expect(cState.messages.some((m: Json) => m.chatId === "dm_u_a_u_b")).toBe(false);
    expect(JSON.stringify(cState)).not.toContain("okul-kopyasi-1");
  });

  it("yönetim anahtarı yedeği yalnızca yöneticiye açılır ve sunucuda doğrulanır", async () => {
    await seed();
    makeAdmin("u_a");

    // Henüz anahtar yok.
    const before = await call("tok_a", "GET", "/api/admin/escrow");
    expect(before.status).toBe(404);

    // Normal üye anahtar yedeğini ne okur ne yazar.
    const memberRead = await call("tok_b", "GET", "/api/admin/escrow");
    expect(memberRead.status).toBe(404);
    const memberWrite = await sync("tok_b", [
      { type: "school_key", publicKey: { kty: "EC", x: "x", y: "y" }, escrow: validEscrow },
    ]);
    expect(memberWrite.status).toBe(403);

    // Geçersiz yedek reddedilir.
    const invalid = await sync("tok_a", [
      { type: "school_key", publicKey: { kty: "EC", x: "okul-x", y: "okul-y" }, escrow: "{}" },
    ]);
    expect(invalid.status).toBe(400);

    const saved = await sync("tok_a", [
      { type: "school_key", publicKey: { kty: "EC", x: "okul-x", y: "okul-y" }, escrow: validEscrow },
    ]);
    expect(saved.status).toBe(200);

    const escrow = await call("tok_a", "GET", "/api/admin/escrow");
    expect(escrow.status).toBe(404);

    // Yedek ikinci kez değiştirilemez.
    const again = await sync("tok_a", [
      { type: "school_key", publicKey: { kty: "EC", x: "baska", y: "y" }, escrow: validEscrow },
    ]);
    expect(again.status).toBe(409);

    // Normal kullanıcının durumunda yedek (şifreli özel anahtar) bulunmaz; yalnızca açık anahtar bulunur.
    const memberState = await state("tok_b");
    expect(memberState.schoolPublicKey.x).toBe("okul-x");
    expect(JSON.stringify(memberState)).not.toContain("c2l2cmVsaS1rZXk=");
    expect(memberState.escrow).toBeUndefined();
  });

  it("üye olunmayan sohbetin durumu istenemez ve yabancı sohbete okundu yazılmaz", async () => {
    await seed();
    await addFriend("tok_a", "u_a", "tok_b", "u_b");
    await sync("tok_a", [directOp("dm_u_a_u_b", "u_a", ["u_a", "u_b"])]);
    await sync("tok_a", [messageOp("m1", "dm_u_a_u_b", "u_a")]);

    const cState = await state("tok_c");
    expect(cState.chats).toHaveLength(0);
    expect(cState.messages).toHaveLength(0);

    // Okundu işlemi üye olmayan için sessizce yok sayılır.
    await sync("tok_c", [{ type: "read", chatId: "dm_u_a_u_b", at: Date.now() }]);
    const aState = await state("tok_a");
    expect(aState.reads.some((item: Json) => item.uid === "u_c")).toBe(false);
  });
});

describe("Push aboneliği", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ success: true }) })));
    sqlite = new DatabaseSync(":memory:");
    sqlite.exec(schema);
    const d1 = makeD1(sqlite);
    env = {
      DB: d1,
      DB_FRIENDS: d1,
      DB_CHATS: d1,
      DB_MESSAGES: d1,
      DB_READS: d1,
      DB_INVITES: d1,
      DB_MODERATION: d1,
      DB_AUDIT: d1,
      DB_PUSH: d1,
      DB_CONFIG: d1,
      FIREBASE_PROJECT_ID: "test",
      FIREBASE_API_KEY: "key",
      ALLOWED_ORIGINS: "http://localhost:3000",
      ADMIN_SETUP_CODE: "cok-gizli-kurulum-kodu-1234",
      TURNSTILE_SECRET_KEY: "test-turnstile-secret",
      VAPID_PUBLIC_KEY: "BHeNu3OS9lUM2oh2ocG-iTCsmM6yoSZMpGuyfKsAhiKRBvGqQkH8VSv8Y6pJ3piGrzg1iGkbCB14UEFuilK5qD0",
      VAPID_PRIVATE_KEY: "QzfF_DZp6ix3Q2Vp1y8J1SjUYrA7Mh2b4t0g3p-ooBo",
      VAPID_SUBJECT: "mailto:test@okul.edu.tr",
    };
  });

  it("açık anahtar uç noktası anahtarı döner", async () => {
    const result = await call(null, "GET", "/api/push/key");
    expect(result.status).toBe(200);
    expect(result.data.publicKey).toBe(env.VAPID_PUBLIC_KEY);
  });

  it("abonelik kaydedilir ve tekrar kayıt tek satır bırakır", async () => {
    await sync("tok_a", [profileOp("u_a", "ali")]);
    const sub = { endpoint: "https://push.example.com/abc", keys: { p256dh: "p", auth: "a" } };
    const first = await call("tok_a", "POST", "/api/push/subscribe", sub);
    expect(first.status).toBe(200);
    const second = await call("tok_a", "POST", "/api/push/subscribe", sub);
    expect(second.status).toBe(200);
    const count = sqlite.prepare("SELECT COUNT(*) AS c FROM push_subscriptions WHERE uid = ?").get("u_a") as { c: number };
    expect(count.c).toBe(1);
  });

  it("geçersiz abonelik (https olmayan uç) reddedilir", async () => {
    await sync("tok_a", [profileOp("u_a", "ali")]);
    const result = await call("tok_a", "POST", "/api/push/subscribe", {
      endpoint: "http://push.example.com/abc",
      keys: { p256dh: "p", auth: "a" },
    });
    expect(result.status).toBe(400);
  });

  it("abonelik silinir", async () => {
    await sync("tok_a", [profileOp("u_a", "ali")]);
    const sub = { endpoint: "https://push.example.com/xyz", keys: { p256dh: "p", auth: "a" } };
    await call("tok_a", "POST", "/api/push/subscribe", sub);
    const del = await call("tok_a", "DELETE", "/api/push/subscribe", { endpoint: sub.endpoint });
    expect(del.status).toBe(200);
    const count = sqlite.prepare("SELECT COUNT(*) AS c FROM push_subscriptions WHERE uid = ?").get("u_a") as { c: number };
    expect(count.c).toBe(0);
  });

  it("test bildirimi başarısız aboneliği siler", async () => {
    await sync("tok_a", [profileOp("u_a", "ali")]);
    await call("tok_a", "POST", "/api/push/subscribe", {
      endpoint: "https://push.example.invalid/abc",
      keys: { p256dh: "p", auth: "a" },
    });
    const result = await call("tok_a", "POST", "/api/push/test", {});
    expect(result.status).toBe(200);
    expect(result.data.sent).toBe(0);
    const count = sqlite.prepare("SELECT COUNT(*) AS c FROM push_subscriptions WHERE uid = ?").get("u_a") as { c: number };
    expect(count.c).toBe(0);
  });
});

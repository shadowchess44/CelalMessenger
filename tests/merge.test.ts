import { describe, expect, it } from "vitest";
import { mergeState } from "../src/lib/cloud/sync";
import type { Data } from "../src/lib/db";
import type { RemoteState } from "../src/lib/cloud/api";
import type { Chat, StoredMessage, UserProfile } from "../src/types";

function profile(uid: string, email = `${uid}@okul.edu.tr`): UserProfile {
  return {
    uid,
    username: uid,
    usernameLower: uid,
    email,
    avatarEmoji: "🦊",
    avatarBg: "grad-1",
    bio: "",
    status: "online",
    role: "user",
    createdAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-01-01T00:00:00.000Z",
  };
}

function message(id: string, chatId: string, senderUid: string, timestamp: string): StoredMessage {
  return {
    id,
    chatId,
    senderUid,
    ciphertext: "c2l2cmU=",
    iv: "aXY=",
    wrappedKeys: { [senderUid]: "k" },
    wrappedKeyForSchool: null,
    signature: null,
    timestamp,
    deleted: false,
  };
}

function base(): Data {
  return {
    version: 3,
    users: {
      a: {
        profile: profile("a"),
        publicKey: { kty: "EC", x: "x", y: "y" },
        signingPublicKey: { kty: "EC", x: "x", y: "y" },
        passwordHash: "h",
        passwordSalt: "s",
      },
    },
    usernames: { a: "a" },
    friendships: {},
    chats: {},
    messages: {},
    reads: {},
    typing: {},
    groupInvites: {},
    schoolPublicKey: null,
    schoolKeyCreatedAt: null,
    reports: [],
    auditLogs: [],
    sessionUid: "a",
  };
}

function remote(overrides: Partial<RemoteState> = {}): RemoteState {
  return {
    serverTime: "2026-01-01T00:00:00.000Z",
    users: [
      {
        ...profile("a"),
        publicKey: { kty: "EC", x: "x", y: "y" },
        signingPublicKey: { kty: "EC", x: "x", y: "y" },
      },
    ],
    chats: [],
    messages: [],
    reads: [],
    friendships: [],
    invites: [],
    reports: [],
    auditLogs: [],
    schoolPublicKey: null,
    ...overrides,
  };
}

const chat: Chat = {
  id: "dm_a_b",
  type: "direct",
  name: null,
  members: ["a", "b"],
  createdBy: "a",
  createdAt: "2026-01-01T00:00:00.000Z",
  lastMessageAt: "2026-01-01T00:00:00.000Z",
};

describe("bulut birleştirme", () => {
  it("gönderilmemiş yerel mesaj ve sohbet korunur", () => {
    const local = base();
    local.chats[chat.id] = chat;
    local.messages[chat.id] = [message("m1", chat.id, "a", "2026-01-01T00:00:00.000Z")];
    local.messages[chat.id].push(message("m2", chat.id, "a", "2026-01-01T00:01:00.000Z"));

    // Sunucu m1'i bilir, m2 henüz ulaşmamıştır.
    const merged = mergeState(
      local,
      remote({
        chats: [chat],
        messages: [message("m1", chat.id, "a", "2026-01-01T00:00:00.000Z")],
      }),
      new Set(["chat:dm_a_b", "message:dm_a_b:m2"]),
    );
    expect(merged.chats[chat.id]).toBeTruthy();
    expect(merged.messages[chat.id].map((item) => item.id)).toEqual(["m1", "m2"]);
  });

  it("sunucudaki durum korunmayan kayıtların yerine geçer", () => {
    const local = base();
    local.chats[chat.id] = chat;

    const merged = mergeState(local, remote(), new Set());
    expect(merged.chats[chat.id]).toBeUndefined();
  });

  it("sunucu hâlâ eskiyken yerel silinen mesaj geri gelmez", () => {
    const local = base();
    local.chats[chat.id] = chat;
    const deleted = { ...message("m1", chat.id, "a", "2026-01-01T00:00:00.000Z"), deleted: true };
    local.messages[chat.id] = [deleted];

    const merged = mergeState(
      local,
      remote({
        chats: [chat],
        messages: [message("m1", chat.id, "a", "2026-01-01T00:00:00.000Z")],
      }),
      new Set(["message:dm_a_b:m1"]),
    );
    expect(merged.messages[chat.id][0].deleted).toBe(true);
  });

  it("başka kullanıcının e-postası boş gelse de yerel kayıt korunur", () => {
    const local = base();
    local.users.b = {
      profile: profile("b", "b@okul.edu.tr"),
      publicKey: { kty: "EC", x: "x", y: "y" },
      signingPublicKey: null,
      passwordHash: "h",
      passwordSalt: "s",
    };

    const merged = mergeState(
      local,
      remote({
        users: [
          { ...profile("b", ""), publicKey: { kty: "EC", x: "x", y: "y" }, signingPublicKey: null },
        ],
      }),
      new Set(),
    );
    expect(merged.users.b.profile.email).toBe("b@okul.edu.tr");
  });
});

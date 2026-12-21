import { beforeEach, describe, expect, it, vi } from "vitest";

function installStorage(): Map<string, string> {
  const storage = new Map<string, string>();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, String(value)),
    removeItem: (key: string) => void storage.delete(key),
  });
  return storage;
}

function userRecord(uid: string, username: string) {
  return {
    profile: {
      uid,
      username,
      usernameLower: username,
      email: `${username}@okul.edu.tr`,
      avatarEmoji: "🦊",
      avatarBg: "grad-1",
      bio: "",
      status: "online" as const,
      role: "user" as const,
      createdAt: "2026-01-01T00:00:00.000Z",
      lastSeenAt: "2026-01-01T00:00:00.000Z",
    },
    publicKey: { kty: "EC", x: "x", y: "y" },
    signingPublicKey: null,
    passwordHash: "gizli-ozet",
    passwordSalt: "gizli-tuz",
  };
}

describe("yerel yetki ve arkadaşlık işlemleri", () => {
  beforeEach(() => {
    vi.resetModules();
    installStorage();
  });

  it("arkadaşlıktan çıkarma iki tarafta da çalışır, yabancıya kapalıdır", async () => {
    const db = await import("../src/lib/db");
    const chats = await import("../src/lib/chats");
    db.update((draft) => {
      draft.users.u_a = userRecord("u_a", "ali");
      draft.users.u_b = userRecord("u_b", "berk");
      draft.users.u_c = userRecord("u_c", "can");
      draft.usernames = { ali: "u_a", berk: "u_b", can: "u_c" };
      draft.sessionUid = "u_a";
    });

    chats.sendFriendRequest("u_a", "u_b");
    const id = Object.keys(db.getSnapshot().friendships)[0];
    expect(chats.removeFriend(id)).toBeUndefined();
    expect(db.getSnapshot().friendships[id]).toBeUndefined();

    chats.sendFriendRequest("u_a", "u_b");
    db.update((draft) => {
      draft.sessionUid = "u_b";
    });
    chats.acceptFriendRequest(id);
    expect(db.getSnapshot().friendships[id].status).toBe("accepted");
    chats.removeFriend(id);
    expect(db.getSnapshot().friendships[id]).toBeUndefined();

    chats.sendFriendRequest("u_b", "u_c");
    const otherId = Object.keys(db.getSnapshot().friendships)[0];
    db.update((draft) => {
      draft.sessionUid = "u_a";
    });
    expect(() => chats.removeFriend(otherId)).toThrow();
    expect(db.getSnapshot().friendships[otherId]).toBeTruthy();
  });

  it("sohbet yalnızca arkadaşla açılır, mesajı yalnızca yazan siler", async () => {
    const db = await import("../src/lib/db");
    const chats = await import("../src/lib/chats");
    db.update((draft) => {
      draft.users.u_a = userRecord("u_a", "ali");
      draft.users.u_b = userRecord("u_b", "berk");
      draft.users.u_c = userRecord("u_c", "can");
      draft.usernames = { ali: "u_a", berk: "u_b", can: "u_c" };
      draft.sessionUid = "u_a";
    });

    expect(() => chats.openDirectChat("u_a", "u_b")).toThrow();

    chats.sendFriendRequest("u_a", "u_b");
    const id = Object.keys(db.getSnapshot().friendships)[0];
    db.update((draft) => {
      draft.sessionUid = "u_b";
    });
    chats.acceptFriendRequest(id);
    db.update((draft) => {
      draft.sessionUid = "u_a";
    });
    const chat = chats.openDirectChat("u_a", "u_b");
    expect(chat.members.sort()).toEqual(["u_a", "u_b"]);

    db.update((draft) => {
      draft.messages[chat.id] = [
        {
          id: "m1",
          chatId: chat.id,
          senderUid: "u_a",
          ciphertext: "c2l2cmU=",
          iv: "aXY=",
          wrappedKeys: {},
          wrappedKeyForSchool: null,
          signature: null,
          timestamp: "2026-01-01T00:00:00.000Z",
          deleted: false,
        },
      ];
    });

    db.update((draft) => {
      draft.sessionUid = "u_b";
    });
    chats.deleteMessage(chat.id, "m1", "u_b");
    expect(db.getSnapshot().messages[chat.id][0].deleted).toBe(false);
    db.update((draft) => {
      draft.sessionUid = "u_a";
    });
    chats.deleteMessage(chat.id, "m1", "u_a");
    expect(db.getSnapshot().messages[chat.id][0].deleted).toBe(true);
  });

  it("kullanıcı araması parola özetini dışarı vermez", async () => {
    const db = await import("../src/lib/db");
    const chats = await import("../src/lib/chats");
    db.update((draft) => {
      draft.users.u_a = userRecord("u_a", "ali");
      draft.usernames = { ali: "u_a" };
    });
    const found = chats.searchUser(" ALI ");
    expect(found?.uid).toBe("u_a");
    expect(found).not.toHaveProperty("passwordHash");
    expect(found).not.toHaveProperty("passwordSalt");
    expect(chats.searchUser("yok")).toBeNull();
  });
});

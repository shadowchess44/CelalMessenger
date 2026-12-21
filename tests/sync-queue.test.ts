import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteState } from "../src/lib/cloud/api";

const { syncMock } = vi.hoisted(() => ({ syncMock: vi.fn() }));

vi.mock("../src/lib/cloud/config", () => ({ cloudEnabled: true }));
vi.mock("../src/lib/cloud/firebase", () => ({
  currentCloudUid: () => "a",
  getIdToken: async () => "token",
}));
vi.mock("../src/lib/cloud/push", () => ({
  refreshPushSubscription: async () => false,
}));
vi.mock("../src/lib/cloud/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/cloud/api")>();
  return { ...actual, cloudSync: (ops: unknown[]) => syncMock(ops) };
});

const emptyRemote: RemoteState = {
  serverTime: "2026-01-01T00:00:00.000Z",
  users: [],
  chats: [],
  messages: [],
  reads: [],
  friendships: [],
  invites: [],
  reports: [],
  auditLogs: [],
  schoolPublicKey: null,
};

const profile = {
  uid: "a",
  username: "a",
  usernameLower: "a",
  email: "a@okul.edu.tr",
  avatarEmoji: "🦊",
  avatarBg: "grad-1",
  bio: "",
  status: "online" as const,
  role: "user" as const,
  createdAt: "2026-01-01T00:00:00.000Z",
  lastSeenAt: "2026-01-01T00:00:00.000Z",
};

let storage: Map<string, string>;

function installBrowser(): void {
  storage = new Map<string, string>();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, String(value)),
    removeItem: (key: string) => void storage.delete(key),
  });
}

async function seedUser(): Promise<void> {
  const db = await import("../src/lib/db");
  db.update((draft) => {
    draft.users.a = {
      profile,
      publicKey: { kty: "EC", x: "x", y: "y" },
      signingPublicKey: null,
      passwordHash: "h",
      passwordSalt: "s",
    };
    draft.usernames.a = "a";
    draft.sessionUid = "a";
  });
}

describe("bulut kuyruğu", () => {
  beforeEach(() => {
    vi.resetModules();
    syncMock.mockReset();
    installBrowser();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("gönderilmemiş işlemler sayfa yenilenince kuyrukta kalır", async () => {
    await seedUser();
    syncMock.mockRejectedValue(new Error("bağlantı yok"));
    const first = await import("../src/lib/cloud/sync");
    await first.startCloudSync("a");

    const raw = storage.get("celal-cloud-queue");
    expect(raw).toBeTruthy();
    const saved = JSON.parse(raw as string) as { uid: string; ops: { type: string }[] };
    expect(saved.uid).toBe("a");
    expect(saved.ops.length).toBeGreaterThan(0);
    first.stopCloudSync();

    // Sayfa yenilendi: yeni modül örneği aynı kuyruğu okur ve gönderir.
    vi.resetModules();
    syncMock.mockReset();
    syncMock.mockResolvedValue(emptyRemote);
    const second = await import("../src/lib/cloud/sync");
    await second.startCloudSync("a");

    const sent = syncMock.mock.calls[0][0] as { type: string }[];
    expect(sent.length).toBeGreaterThan(0);
    expect(storage.has("celal-cloud-queue")).toBe(false);
    expect(second.pendingCount()).toBe(0);
    second.stopCloudSync();
  });

  it("paket reddedilince yalnızca sorunlu işlem ayrılır ve kullanıcıya bildirilir", async () => {
    await seedUser();
    const { CloudRejection } = await import("../src/lib/cloud/api");
    syncMock.mockResolvedValue(emptyRemote);

    const sync = await import("../src/lib/cloud/sync");
    await sync.startCloudSync("a");

    // İki işlem aynı pakete girer: profil güncellemesi ve arkadaşlık isteği.
    syncMock.mockImplementation(async (ops: { type: string }[]) => {
      if (ops.length > 1) throw new CloudRejection("Sunucu paketi reddetti.", 400);
      if (ops[0].type === "friend_request") throw new CloudRejection("Bu istek geçersiz.", 400);
      return emptyRemote;
    });
    const db = await import("../src/lib/db");
    db.update((draft) => {
      draft.friendships.f1 = {
        id: "f1",
        users: ["a", "b"],
        status: "pending",
        createdAt: "2026-01-01T00:00:00.000Z",
      };
      draft.users.a.profile.bio = "merhaba";
    });
    await new Promise((resolve) => setTimeout(resolve, 800));

    // Profil işlemi gönderildi, arkadaşlık isteği tek başına reddedildi.
    expect(sync.pendingCount()).toBe(0);
    const { useUiStore } = await import("../src/store/uiStore");
    const toasts = useUiStore.getState().toasts;
    expect(toasts.some((toast) => toast.title.includes("gönderilemedi"))).toBe(true);
    sync.stopCloudSync();
  });

  it("yetkisiz (403) işlem kuyruğu tıkamaz; ayrılır, bildirilir ve kalan işlemler gider", async () => {
    await seedUser();
    const { CloudRejection } = await import("../src/lib/cloud/api");
    syncMock.mockResolvedValue(emptyRemote);
    const sync = await import("../src/lib/cloud/sync");
    await sync.startCloudSync("a");

    syncMock.mockImplementation(async (ops: { type: string }[]) => {
      if (ops.length > 1) throw new CloudRejection("Sohbete yalnızca arkadaşlarınızı ekleyebilirsiniz.", 403);
      if (ops[0].type === "friend_request") {
        throw new CloudRejection("Sohbete yalnızca arkadaşlarınızı ekleyebilirsiniz.", 403);
      }
      return emptyRemote;
    });
    const db = await import("../src/lib/db");
    db.update((draft) => {
      draft.friendships.f1 = {
        id: "f1",
        users: ["a", "b"],
        status: "pending",
        createdAt: "2026-01-01T00:00:00.000Z",
      };
      draft.users.a.profile.bio = "merhaba";
    });
    await new Promise((resolve) => setTimeout(resolve, 800));

    expect(sync.pendingCount()).toBe(0);
    const { useUiStore } = await import("../src/store/uiStore");
    expect(useUiStore.getState().toasts.some((toast) => toast.title.includes("gönderilemedi"))).toBe(true);
    sync.stopCloudSync();
  });
});

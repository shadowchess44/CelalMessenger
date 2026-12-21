import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));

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

vi.mock("../src/lib/cloud/config", () => ({ cloudConfig: { firebaseApiKey: "key", apiUrl: "", firebaseProjectId: "", vapidPublicKey: "" }, cloudEnabled: false }));

describe("oturum kalıcılığı", () => {
  beforeEach(() => {
    vi.resetModules();
    installStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sayfa yenilenince yerel oturum geri yüklenir", async () => {
    const db = await import("../src/lib/db");
    db.update((draft) => {
      draft.users.u1 = {
        profile: {
          uid: "u1",
          username: "enes",
          usernameLower: "enes",
          email: "enes@okul.edu.tr",
          avatarEmoji: "🦊",
          avatarBg: "grad-1",
          bio: "",
          status: "online",
          role: "user",
          createdAt: "2026-01-01T00:00:00.000Z",
          lastSeenAt: "2026-01-01T00:00:00.000Z",
        },
        publicKey: { kty: "EC", x: "x", y: "y" },
        signingPublicKey: null,
        passwordHash: "h",
        passwordSalt: "s",
      };
      draft.usernames.enes = "u1";
      draft.sessionUid = "u1";
    });

    // Sayfa yenileme: modül yeniden yüklenir, aynı localStorage okunur.
    vi.resetModules();
    const db2 = await import("../src/lib/db");
    const { restoreSession } = await import("../src/lib/auth");
    const user = restoreSession();
    expect(user?.uid).toBe("u1");
    expect(db2.getSnapshot().sessionUid).toBe("u1");
  });

  it("oturum yoksa restoreSession null döner", async () => {
    await import("../src/lib/db");
    const { restoreSession } = await import("../src/lib/auth");
    expect(restoreSession()).toBeNull();
  });
});

describe("token yenileme", () => {
  beforeEach(() => {
    vi.resetModules();
    const storage = new Map<string, string>();
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, String(value)),
      removeItem: (key: string) => void storage.delete(key),
    });
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    // Geçerli bir oturum kaydet.
    const session = {
      idToken: "old-token",
      refreshToken: "refresh-token",
      expiresAt: Date.now() - 1000,
      uid: "u1",
      email: "u1@okul.edu.tr",
    };
    (globalThis as { localStorage: Storage }).localStorage.setItem("celal-cloud-session", JSON.stringify(session));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("süresi dolmuş token yenilenir", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ id_token: "new-token", refresh_token: "new-refresh", expires_in: 3600, user_id: "u1" }),
    });
    const firebase = await import("../src/lib/cloud/firebase");
    const token = await firebase.getIdToken();
    expect(token).toBe("new-token");
  });

  it("geçersiz refresh token oturumu kapatır", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: "INVALID_REFRESH_TOKEN" }),
    });
    const firebase = await import("../src/lib/cloud/firebase");
    const token = await firebase.getIdToken();
    expect(token).toBeNull();
    const raw = (globalThis as { localStorage: Storage }).localStorage.getItem("celal-cloud-session");
    expect(raw).toBeNull();
  });

  it("ağ hatası oturumu kapatmaz", async () => {
    fetchMock.mockRejectedValue(new Error("network"));
    const firebase = await import("../src/lib/cloud/firebase");
    const token = await firebase.getIdToken();
    expect(token).toBeNull();
    const raw = (globalThis as { localStorage: Storage }).localStorage.getItem("celal-cloud-session");
    expect(raw).not.toBeNull();
  });
});

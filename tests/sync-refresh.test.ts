import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteState } from "../src/lib/cloud/api";

const { syncMock } = vi.hoisted(() => ({ syncMock: vi.fn() }));

vi.mock("../src/lib/cloud/config", () => ({ cloudEnabled: true }));
vi.mock("../src/lib/cloud/firebase", () => ({
  currentCloudUid: () => "a",
  getIdToken: async () => "token",
}));
vi.mock("../src/lib/cloud/push", () => ({
  pushSupported: () => false,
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
let listeners: Record<string, ((...args: unknown[]) => void)[]>;

function installBrowser(): void {
  storage = new Map<string, string>();
  listeners = {};
  const fakeWindow = {
    setTimeout: (cb: () => void, ms: number) => globalThis.setTimeout(cb, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    setInterval: (cb: () => void, ms: number) => globalThis.setInterval(cb, ms),
    clearInterval: (id: ReturnType<typeof setInterval>) => globalThis.clearInterval(id),
    addEventListener: (type: string, cb: (...args: unknown[]) => void) => {
      (listeners[type] ??= []).push(cb);
    },
    removeEventListener: (type: string, cb: (...args: unknown[]) => void) => {
      listeners[type] = (listeners[type] ?? []).filter((x) => x !== cb);
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, String(value)),
      removeItem: (key: string) => void storage.delete(key),
    },
  };
  vi.stubGlobal("window", fakeWindow);
  vi.stubGlobal("localStorage", fakeWindow.localStorage);
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: (type: string, cb: (...args: unknown[]) => void) => {
      (listeners[type] ??= []).push(cb);
    },
    removeEventListener: (type: string, cb: (...args: unknown[]) => void) => {
      listeners[type] = (listeners[type] ?? []).filter((x) => x !== cb);
    },
  });
  vi.stubGlobal("navigator", { serviceWorker: { addEventListener: () => {}, removeEventListener: () => {} } });
  vi.stubGlobal("Notification", { permission: "denied" });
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

describe("yenileme tetikleyicileri", () => {
  beforeEach(() => {
    vi.resetModules();
    syncMock.mockReset();
    installBrowser();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refreshNow birden çok çağrıyı tek isteğe indirger", async () => {
    await seedUser();
    syncMock.mockResolvedValue(emptyRemote);
    const sync = await import("../src/lib/cloud/sync");
    await sync.startCloudSync("a");

    syncMock.mockClear();
    sync.refreshNow();
    sync.refreshNow();
    sync.refreshNow();

    await new Promise((resolve) => setTimeout(resolve, 500));
    // debounce: 3 çağrı → en fazla 1 ek sync
    expect(syncMock.mock.calls.length).toBeLessThanOrEqual(1);
    sync.stopCloudSync();
  });

  it("çalışmıyor durumdayken refreshNow istek atmaz", async () => {
    syncMock.mockResolvedValue(emptyRemote);
    const sync = await import("../src/lib/cloud/sync");
    sync.refreshNow();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(syncMock.mock.calls.length).toBe(0);
  });

  it("setChatOpen(true) yenilemeyi tetikler", async () => {
    await seedUser();
    syncMock.mockResolvedValue(emptyRemote);
    const sync = await import("../src/lib/cloud/sync");
    await sync.startCloudSync("a");
    syncMock.mockClear();
    sync.setChatOpen(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(syncMock.mock.calls.length).toBeGreaterThanOrEqual(1);
    sync.setChatOpen(false);
    sync.stopCloudSync();
  });
});

import {
  applyRemoteState,
  getSnapshot,
  setReplicationHook,
  type Data,
} from "../db";
import { useUiStore } from "../../store/uiStore";
import type { UserProfile, UserRole, UserStatus } from "../../types";
import type { CloudOp, RemoteState } from "./api";
import { cloudSync, isCloudRejection } from "./api";
import { cloudEnabled } from "./config";
import { currentCloudUid } from "./firebase";
import { pushSupported, refreshPushSubscription } from "./push";

const IDLE_POLL_MS = 600000;
const CHAT_POLL_MS = 120000;
const REFRESH_DEBOUNCE_MS = 300;
const MAX_BATCH = 100;
const MAX_ATTEMPTS = 5;
const MAX_QUEUE = 1000;
const QUEUE_KEY = "celal-cloud-queue";

interface StoredQueue {
  uid: string;
  ops: CloudOp[];
  savedAt: string;
}

let viewerUid: string | null = null;
let running = false;
let busy = false;
let queue: CloudOp[] = [];
const protectedKeys = new Set<string>();
let attempts = 0;
let chatPollTimer: number | null = null;
let idlePollTimer: number | null = null;
let flushTimer: number | null = null;
let refreshTimer: number | null = null;
let refreshPending = false;
let chatOpen = false;
let warnedQuota = false;

function pushAvailable(): boolean {
  try {
    return pushSupported() && typeof Notification !== "undefined" && Notification.permission === "granted";
  } catch {
    return false;
  }
}

function clearPollTimers(): void {
  if (chatPollTimer !== null) window.clearInterval(chatPollTimer);
  if (idlePollTimer !== null) window.clearInterval(idlePollTimer);
  chatPollTimer = null;
  idlePollTimer = null;
}

function updatePolling(): void {
  clearPollTimers();
  if (!running || typeof window === "undefined" || typeof document === "undefined") return;
  if (document.visibilityState !== "visible") return;
  if (pushAvailable()) return;
  const ms = chatOpen ? CHAT_POLL_MS : IDLE_POLL_MS;
  const timer = window.setInterval(() => {
    if (document.visibilityState === "visible") void syncNow();
  }, ms);
  if (chatOpen) chatPollTimer = timer;
  else idlePollTimer = timer;
}

export function refreshNow(): void {
  if (!running || typeof window === "undefined") return;
  if (refreshTimer !== null) return;
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    void doRefresh();
  }, REFRESH_DEBOUNCE_MS);
}

async function doRefresh(): Promise<void> {
  if (!running) return;
  if (busy) {
    refreshPending = true;
    return;
  }
  refreshPending = false;
  await syncNow();
  if (refreshPending) {
    refreshPending = false;
    refreshNow();
  }
}

export function setChatOpen(open: boolean): void {
  chatOpen = open;
  updatePolling();
  if (open) refreshNow();
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function entityKey(op: CloudOp): string {
  switch (op.type) {
    case "profile":
      return `user:${op.profile.uid}`;
    case "friend_request":
    case "friend_accept":
    case "friend_remove":
      return `friend:${op.id}`;
    case "chat_create":
      return `chat:${op.chat.id}`;
    case "chat_delete":
    case "chat_leave":
    case "chat_remove_member":
      return `chat:${op.id}`;
    case "message_create":
      return `message:${op.message.chatId}:${op.message.id}`;
    case "message_delete":
      return `message:${op.chatId}:${op.messageId}`;
    case "read":
      return `read:${op.chatId}:${viewerUid ?? ""}`;
    case "invite_create":
      return `invite:${op.invite.id}`;
    case "invite_accept":
    case "invite_reject":
      return `invite:${op.id}`;
    case "report_create":
      return `report:${op.report.id}`;
    case "report_status":
      return `report:${op.id}`;
    case "audit":
      return `audit:${op.log.id}`;
    case "school_key":
      return "school";
    default:
      return "unknown";
  }
}

function labelFor(op: CloudOp): string {
  switch (op.type) {
    case "profile":
      return "Profil bilgisi";
    case "friend_request":
      return "Arkadaşlık isteği";
    case "friend_accept":
      return "Arkadaşlık onayı";
    case "friend_remove":
      return "Arkadaşlıktan çıkarma";
    case "chat_create":
      return op.chat.type === "group" ? "Grup sohbeti" : "Sohbet";
    case "chat_delete":
      return "Sohbet silme";
    case "chat_leave":
      return "Sohbetten ayrılma";
    case "chat_remove_member":
      return "Üye çıkarma";
    case "message_create":
      return "Mesaj";
    case "message_delete":
      return "Mesaj silme";
    case "read":
      return "Okundu bilgisi";
    case "invite_create":
      return "Grup daveti";
    case "invite_accept":
      return "Davet onayı";
    case "invite_reject":
      return "Davet reddi";
    case "report_create":
      return "Şikayet";
    case "report_status":
      return "Şikayet durumu";
    case "audit":
      return "Denetim kaydı";
    case "school_key":
      return "Okul anahtarı";
    default:
      return "Değişiklik";
  }
}

function saveQueue(): void {
  if (!viewerUid || typeof window === "undefined") return;
  try {
    if (queue.length === 0) window.localStorage.removeItem(QUEUE_KEY);
    else {
      const file: StoredQueue = { uid: viewerUid, ops: queue, savedAt: new Date().toISOString() };
      window.localStorage.setItem(QUEUE_KEY, JSON.stringify(file));
    }
    warnedQuota = false;
  } catch {
    if (!warnedQuota) {
      warnedQuota = true;
      useUiStore.getState().push({
        title: "Bekleyen değişiklikler kaydedilemedi",
        message: "Tarayıcı depolaması dolu. Bağlantı gelince değişiklikler gönderilir.",
      });
    }
  }
}

function loadQueue(uid: string): CloudOp[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<StoredQueue>;
    if (!parsed || parsed.uid !== uid || !Array.isArray(parsed.ops)) return [];
    return parsed.ops as CloudOp[];
  } catch {
    return [];
  }
}

export function opsFromDiff(prev: Data, next: Data, uid: string): CloudOp[] {
  const ops: CloudOp[] = [];

  const before = prev.users[uid];
  const after = next.users[uid];
  if (
    after &&
    (!before ||
      !sameJson(before.profile, after.profile) ||
      !sameJson(before.publicKey, after.publicKey) ||
      !sameJson(before.signingPublicKey, after.signingPublicKey))
  ) {
    ops.push({
      type: "profile",
      profile: after.profile,
      publicKey: after.publicKey,
      signingPublicKey: after.signingPublicKey,
      keyVault: after.keyVault ?? null,
    });
  }

  for (const [id, friend] of Object.entries(next.friendships)) {
    const old = prev.friendships[id];
    if (!old) {
      ops.push({ type: "friend_request", id, users: friend.users, createdAt: friend.createdAt });
      if (friend.status === "accepted") ops.push({ type: "friend_accept", id });
    } else if (old.status === "pending" && friend.status === "accepted") {
      ops.push({ type: "friend_accept", id });
    }
  }
  for (const id of Object.keys(prev.friendships)) {
    if (!next.friendships[id]) ops.push({ type: "friend_remove", id });
  }

  for (const [id, chat] of Object.entries(next.chats)) {
    const old = prev.chats[id];
    if (!old) {
      ops.push({ type: "chat_create", chat });
      continue;
    }
    if (old.members.includes(uid) && !chat.members.includes(uid)) {
      ops.push({ type: "chat_leave", id });
    }
    if (chat.createdBy === uid) {
      for (const member of old.members) {
        if (member !== uid && !chat.members.includes(member)) {
          ops.push({ type: "chat_remove_member", id, uid: member });
        }
      }
    }
  }
  for (const id of Object.keys(prev.chats)) {
    if (!next.chats[id]) ops.push({ type: "chat_delete", id });
  }

  for (const [chatId, list] of Object.entries(next.messages)) {
    const known = new Map((prev.messages[chatId] ?? []).map((message) => [message.id, message]));
    for (const message of list) {
      const old = known.get(message.id);
      if (!old) ops.push({ type: "message_create", message });
      else if (!old.deleted && message.deleted) {
        ops.push({ type: "message_delete", chatId, messageId: message.id });
      }
    }
  }

  for (const [chatId, readers] of Object.entries(next.reads)) {
    for (const [id, at] of Object.entries(readers)) {
      if (id !== uid) continue;
      if ((prev.reads[chatId]?.[id] ?? 0) < at) ops.push({ type: "read", chatId, at });
    }
  }

  for (const [id, invite] of Object.entries(next.groupInvites)) {
    const old = prev.groupInvites[id];
    if (!old) {
      ops.push({ type: "invite_create", invite });
      if (invite.status === "accepted" && invite.invitedUid === uid) {
        ops.push({ type: "invite_accept", id });
      }
    } else if (old.status === "pending" && invite.status === "accepted" && invite.invitedUid === uid) {
      ops.push({ type: "invite_accept", id });
    }
  }
  for (const [id, invite] of Object.entries(prev.groupInvites)) {
    if (!next.groupInvites[id] && invite.invitedUid === uid) ops.push({ type: "invite_reject", id });
  }

  for (const report of next.reports) {
    const old = prev.reports.find((item) => item.id === report.id);
    if (!old) ops.push({ type: "report_create", report });
    else if (old.status !== report.status) {
      ops.push({ type: "report_status", id: report.id, status: report.status });
    }
  }

  for (const log of next.auditLogs) {
    if (!prev.auditLogs.some((item) => item.id === log.id)) ops.push({ type: "audit", log });
  }

  if (!prev.schoolPublicKey && next.schoolPublicKey) {
    ops.push({
      type: "school_key",
      publicKey: next.schoolPublicKey,
      escrow: next.schoolKeyEscrow ?? null,
    });
  }

  return ops;
}

export function mergeState(local: Data, remote: RemoteState, keep: Set<string>): Data {
  const draft: Data = JSON.parse(JSON.stringify(local)) as Data;

  const users: Data["users"] = { ...draft.users };
  const usernames: Data["usernames"] = { ...draft.usernames };
  for (const user of remote.users) {
    if (!user.publicKey) continue;
    const existing = users[user.uid];
    const own = keep.has(`user:${user.uid}`) && existing ? existing.profile : null;
    const profile: UserProfile = own ?? {
      uid: user.uid,
      username: user.username,
      usernameLower: user.usernameLower,
      email: user.email || existing?.profile.email || "",
      avatarEmoji: user.avatarEmoji,
      avatarBg: user.avatarBg,
      bio: user.bio,
      status: user.status as UserStatus,
      role: user.role as UserRole,
      accountVisibility: (user.accountVisibility as "private" | "public") ?? "private",
      hiddenChats: user.hiddenChats ?? existing?.profile.hiddenChats,
      createdAt: user.createdAt,
      lastSeenAt: user.lastSeenAt,
    };
    users[user.uid] = {
      profile,
      publicKey: own ? (existing?.publicKey ?? user.publicKey) : user.publicKey,
      signingPublicKey: user.signingPublicKey ?? existing?.signingPublicKey ?? null,
      passwordHash: existing?.passwordHash ?? "",
      passwordSalt: existing?.passwordSalt ?? "",
      passwordIterations: existing?.passwordIterations,
      keyVault: user.keyVault ?? existing?.keyVault ?? null,
    };
    usernames[user.usernameLower] = user.uid;
  }
  draft.users = users;
  draft.usernames = usernames;

  const friendships: Data["friendships"] = {};
  for (const item of remote.friendships) {
    if (!keep.has(`friend:${item.id}`)) friendships[item.id] = item;
  }
  for (const [id, item] of Object.entries(local.friendships)) {
    if (keep.has(`friend:${id}`) && !friendships[id]) friendships[id] = item;
  }
  draft.friendships = friendships;

  const chats: Data["chats"] = {};
  for (const chat of remote.chats) {
    if (!keep.has(`chat:${chat.id}`)) chats[chat.id] = chat;
  }
  for (const [id, chat] of Object.entries(local.chats)) {
    if (keep.has(`chat:${id}`) && !chats[id]) chats[id] = chat;
  }
  draft.chats = chats;

  const messages: Data["messages"] = {};
  for (const [chatId, list] of Object.entries(local.messages)) {
    if (!chats[chatId]) continue;
    messages[chatId] = list.map((message) => ({ ...message }));
  }
  for (const message of remote.messages) {
    if (!chats[message.chatId]) continue;
    const key = `message:${message.chatId}:${message.id}`;
    if (keep.has(key)) continue;
    const list = messages[message.chatId] ?? [];
    const index = list.findIndex((item) => item.id === message.id);
    if (index >= 0) list[index] = message;
    else list.push(message);
    messages[message.chatId] = list;
  }
  for (const list of Object.values(messages)) {
    list.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
  }
  draft.messages = messages;

  const reads: Data["reads"] = {};
  for (const [chatId, room] of Object.entries(local.reads)) {
    if (chats[chatId]) reads[chatId] = { ...room };
  }
  for (const item of remote.reads) {
    if (!chats[item.chatId]) continue;
    const room = { ...(reads[item.chatId] ?? {}) };
    const current = room[item.uid] ?? 0;
    room[item.uid] = keep.has(`read:${item.chatId}:${item.uid}`)
      ? current
      : Math.max(current, item.at);
    reads[item.chatId] = room;
  }
  draft.reads = reads;

  const invites: Data["groupInvites"] = {};
  for (const invite of remote.invites) {
    if (!keep.has(`invite:${invite.id}`)) invites[invite.id] = invite;
  }
  for (const [id, invite] of Object.entries(local.groupInvites)) {
    if (keep.has(`invite:${id}`) && !invites[id]) invites[id] = invite;
  }
  draft.groupInvites = invites;

  const remoteReportIds = new Set(remote.reports.map((report) => report.id));
  const reports = remote.reports.filter((report) => !keep.has(`report:${report.id}`));
  for (const report of local.reports) {
    if (keep.has(`report:${report.id}`) || !remoteReportIds.has(report.id)) {
      if (!reports.some((item) => item.id === report.id)) reports.push(report);
    }
  }
  draft.reports = reports;

  const auditCutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const remoteAuditIds = new Set(remote.auditLogs.map((log) => log.id));
  const audits = remote.auditLogs.filter(
    (log) =>
      !keep.has(`audit:${log.id}`) &&
      new Date(log.timestamp).getTime() >= auditCutoff,
  );
  for (const log of local.auditLogs) {
    if ((keep.has(`audit:${log.id}`) || !remoteAuditIds.has(log.id)) && !audits.some((item) => item.id === log.id)) {
      audits.push(log);
    }
  }
  draft.auditLogs = audits;

  if (keep.has("school")) {
  } else if (remote.schoolPublicKey) {
    draft.schoolPublicKey = remote.schoolPublicKey;
  } else if (local.schoolPublicKey && !remote.schoolPublicKey) {
    draft.schoolPublicKey = local.schoolPublicKey;
  }

  return draft;
}

function mergeRemote(remote: RemoteState): void {
  const prev = getSnapshot();
  const newIncoming: string[] = [];
  if (viewerUid) {
    const uid = viewerUid;
    const prevIncoming = new Set(
      Object.values(prev.friendships)
        .filter((f) => f.users.includes(uid) && f.requestedBy !== uid && f.status === "pending")
        .map((f) => f.id),
    );
    for (const f of remote.friendships) {
      if (
        f.users.includes(uid) &&
        f.requestedBy !== uid &&
        f.status === "pending" &&
        !prevIncoming.has(f.id)
      ) {
        newIncoming.push(f.id);
      }
    }
  }
  const next = mergeState(getSnapshot(), remote, protectedKeys);
  applyRemoteState((draft) => {
    Object.assign(draft, next);
  });
  if (viewerUid && newIncoming.length > 0) {
    for (const id of newIncoming) {
      const f = remote.friendships.find((item) => item.id === id);
      if (!f) continue;
      const otherId = f.users.find((u) => u !== viewerUid) ?? null;
      const remoteUser = otherId ? remote.users.find((u) => u.uid === otherId) : null;
      const name = remoteUser?.username ?? "Bir kullanıcı";
      useUiStore.getState().push({ title: "Arkadaşlık isteği", message: `${name} sizi arkadaş olarak eklemek istiyor.` });
    }
  }
  const own = remote.users.find((user) => user.uid === viewerUid);
  if (own?.keyVault && viewerUid) {
    void (async () => {
      try {
        const { loadVault, saveVault } = await import("../vaultStore");
        const existing = await loadVault(viewerUid);
        if (!existing) await saveVault(viewerUid, JSON.parse(own.keyVault as string));
      } catch {
        // Yedek bozuksa sessiz geç; kullanıcı parolayla yeni anahtar üretebilir.
      }
    })();
  }
}

function protect(ops: CloudOp[]): void {
  for (const op of ops) protectedKeys.add(entityKey(op));
}

function releaseBatch(batch: CloudOp[]): void {
  const stillQueued = new Set(queue.map(entityKey));
  for (const key of new Set(batch.map(entityKey))) {
    if (!stillQueued.has(key)) protectedKeys.delete(key);
  }
}

function enqueue(ops: CloudOp[]): void {
  protect(ops);
  queue.push(...ops);
  if (queue.length > MAX_QUEUE) {
    const dropped = queue.splice(0, queue.length - MAX_QUEUE);
    releaseBatch(dropped);
    useUiStore.getState().push({
      title: "Bekleyen değişiklik sınırı aşıldı",
      message: "En eski değişiklikler gönderilemedi. Bağlantıyı denetleyin.",
    });
  }
  saveQueue();
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void syncNow();
  }, 500);
}

function isRetryable(error: unknown): boolean {
  if (!isCloudRejection(error)) return true;
  return (
    error.status === 401 ||
    error.status === 408 ||
    error.status === 429 ||
    error.status >= 500
  );
}

function warnNetwork(): void {
  attempts += 1;
  if (attempts < MAX_ATTEMPTS) return;
  attempts = 0;
  useUiStore.getState().push({
    title: "Bağlantı kurulamadı",
    message: "Bekleyen değişiklikler bu cihazda saklanıyor. Kod: NETWORK. Bağlantı gelince kendiliğinden gönderilir.",
    action: { label: "Yeniden dene", onClick: () => refreshNow() },
  });
}

function dropOp(op: CloudOp, problem?: string): void {
  const index = queue.indexOf(op);
  if (index >= 0) queue.splice(index, 1);
  saveQueue();
  releaseBatch([op]);
  if (problem) {
    useUiStore.getState().push({ title: `${labelFor(op)} gönderilemedi`, message: problem });
  }
}

async function isolateRejects(batch: CloudOp[]): Promise<boolean> {
  for (const op of batch) {
    try {
      await cloudSync([op]);
    } catch (error) {
      if (isRetryable(error)) return false;
      const message = error instanceof Error ? error.message : "Sunucu bu işlemi kabul etmedi.";
      dropOp(op, message);
      continue;
    }
    dropOp(op);
  }
  return true;
}

async function syncNow(): Promise<void> {
  if (!running || busy) return;
  busy = true;
  try {
    while (queue.length > 0) {
      const batch = queue.slice(0, MAX_BATCH);
      try {
        const remote = await cloudSync(batch);
        queue.splice(0, batch.length);
        saveQueue();
        mergeRemote(remote);
        releaseBatch(batch);
        attempts = 0;
      } catch (error) {
        if (isRetryable(error)) {
          warnNetwork();
          return;
        }
        const settled = await isolateRejects(batch);
        if (!settled) {
          warnNetwork();
          return;
        }
      }
    }
    mergeRemote(await cloudSync([]));
    attempts = 0;
  } catch {
    warnNetwork();
  } finally {
    busy = false;
  }
}

export async function startCloudSync(uid: string): Promise<boolean> {
  if (!cloudEnabled) return false;
  const firebaseUid = currentCloudUid();
  if (!firebaseUid || firebaseUid !== uid) return false;

  stopCloudSync();
  viewerUid = uid;
  running = true;

  const stored = loadQueue(uid);
  if (stored.length > 0) enqueue(stored);

  setReplicationHook((prev, next) => {
    if (!running || !viewerUid) return;
    const ops = opsFromDiff(prev, next, viewerUid);
    if (ops.length === 0) return;
    enqueue(ops);
    scheduleFlush();
  });

  const own = getSnapshot().users[uid];
  if (own) {
    const op: CloudOp = {
      type: "profile",
      profile: own.profile,
      publicKey: own.publicKey,
      signingPublicKey: own.signingPublicKey,
      keyVault: own.keyVault ?? null,
    };
    enqueue([op]);
  }
  await syncNow();
  if (!running || viewerUid !== uid) return false;

  const onVisible = () => {
    if (document.visibilityState === "visible") {
      updatePolling();
      refreshNow();
    }
  };
  const onFocus = () => refreshNow();
  const onSwMessage = (event: MessageEvent) => {
    const data = event.data as { type?: string } | null;
    if (data && data.type === "celal-push") refreshNow();
  };
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onVisible);
  }
  if (typeof window.addEventListener === "function") {
    window.addEventListener("focus", onFocus);
  }
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof navigator.serviceWorker.addEventListener === "function") {
    navigator.serviceWorker.addEventListener("message", onSwMessage);
  }
  (window as unknown as { __celalCleanup?: () => void }).__celalCleanup = () => {
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", onVisible);
    }
    if (typeof window.removeEventListener === "function") {
      window.removeEventListener("focus", onFocus);
    }
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof navigator.serviceWorker.removeEventListener === "function") {
      navigator.serviceWorker.removeEventListener("message", onSwMessage);
    }
  };

  updatePolling();
  void refreshPushSubscription().then(() => updatePolling());
  return true;
}

export function stopCloudSync(): void {
  saveQueue();
  clearPollTimers();
  if (flushTimer !== null) window.clearTimeout(flushTimer);
  if (refreshTimer !== null) window.clearTimeout(refreshTimer);
  flushTimer = null;
  refreshTimer = null;
  refreshPending = false;
  const cleanup = (window as unknown as { __celalCleanup?: () => void }).__celalCleanup;
  if (typeof cleanup === "function") cleanup();
  delete (window as unknown as { __celalCleanup?: () => void }).__celalCleanup;
  queue = [];
  running = false;
  busy = false;
  attempts = 0;
  viewerUid = null;
  protectedKeys.clear();
  setReplicationHook(null);
}

export async function flushCloudSync(): Promise<void> {
  if (!running) return;
  await syncNow();
}

export function cloudSyncActive(): boolean {
  return running;
}

export function pendingCount(): number {
  return queue.length;
}

import { AppError } from "./errors";
import type {
  AuditLog,
  Chat,
  Friendship,
  GroupInvite,
  Report,
  StoredMessage,
  UserProfile,
} from "../types";

export interface StoredUser {
  profile: UserProfile;
  publicKey: JsonWebKey;
  signingPublicKey: JsonWebKey | null;
  passwordHash: string;
  passwordSalt: string;
  passwordIterations?: number;
  keyVault?: string | null;
}

export interface Data {
  version: 3;
  users: Record<string, StoredUser>;
  usernames: Record<string, string>;
  friendships: Record<string, Friendship>;
  chats: Record<string, Chat>;
  messages: Record<string, StoredMessage[]>;
  reads: Record<string, Record<string, number>>;
  typing: Record<string, Record<string, number>>;
  groupInvites: Record<string, GroupInvite>;
  schoolPublicKey: JsonWebKey | null;
  schoolKeyCreatedAt: string | null;
  schoolKeyEscrow?: string | null;
  schoolKeyWrappingEnabled?: boolean;
  reports: Report[];
  auditLogs: AuditLog[];
  sessionUid: string | null;
}

const STORAGE_KEY = "celal-db-v3";

function emptyData(): Data {
  return {
    version: 3,
    users: {},
    usernames: {},
    friendships: {},
    chats: {},
    messages: {},
    reads: {},
    typing: {},
    groupInvites: {},
    schoolPublicKey: null,
    schoolKeyCreatedAt: null,
    schoolKeyEscrow: null,
    schoolKeyWrappingEnabled: false,
    reports: [],
    auditLogs: [],
    sessionUid: null,
  };
}

function loadData(): Data {
  if (typeof window === "undefined") return emptyData();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyData();
    const parsed = JSON.parse(raw) as Partial<Data>;
    if (parsed.version !== 3) return emptyData();
    const data = { ...emptyData(), ...parsed } as Data;
    // Eski kayıtlarda eksik kalmış kullanıcı adı dizinini onar.
    for (const user of Object.values(data.users)) {
      const lower = (user.profile.usernameLower || user.profile.username || "").trim().toLowerCase();
      if (lower && !data.usernames[lower]) data.usernames[lower] = user.profile.uid;
      user.profile.usernameLower = lower || user.profile.usernameLower;
    }
    return data;
  } catch {
    return emptyData();
  }
}

let state: Data = loadData();
const listeners = new Set<() => void>();

function persist(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Kota dolu olsa bile bellek içi oturum devam eder.
  }
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSnapshot(): Data {
  return state;
}

export type ReplicationHook = (prev: Data, next: Data) => void;

let replicationHook: ReplicationHook | null = null;

export function setReplicationHook(hook: ReplicationHook | null): void {
  replicationHook = hook;
}

export function update(mutator: (draft: Data) => void): void {
  const prev = state;
  const next: Data = JSON.parse(JSON.stringify(state)) as Data;
  mutator(next);
  state = next;
  persist();
  listeners.forEach((listener) => listener());
  if (replicationHook) replicationHook(prev, next);
}

export function applyRemoteState(mutator: (draft: Data) => void): void {
  const next: Data = JSON.parse(JSON.stringify(state)) as Data;
  mutator(next);
  state = next;
  persist();
  listeners.forEach((listener) => listener());
}

export function requireSession(): string {
  if (!state.sessionUid) throw new AppError("Oturum kapalı. Yeniden giriş yapın.");
  return state.sessionUid;
}

export function requireAdmin(): string {
  const uid = requireSession();
  if (state.users[uid]?.profile.role !== "admin") {
    throw new AppError("Bu işlem için yönetici yetkisi gerekir.");
  }
  return uid;
}

export function isAdmin(uid: string | null): boolean {
  return Boolean(uid && state.users[uid]?.profile.role === "admin");
}

export function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function findUserByUsername(usernameLower: string): StoredUser | null {
  const uid = state.usernames[usernameLower];
  return uid ? state.users[uid] ?? null : null;
}

export function getUser(uid: string): StoredUser | null {
  return state.users[uid] ?? null;
}

export function getProfile(uid: string): UserProfile | null {
  return state.users[uid]?.profile ?? null;
}

export function directory(): UserProfile[] {
  return Object.values(state.users).map((user) => user.profile);
}

export function hiddenAt(uid: string, chatId: string): string | null {
  return state.users[uid]?.profile.hiddenChats?.[chatId] ?? null;
}

export function chatVisibleTo(uid: string, chatId: string): boolean {
  const at = hiddenAt(uid, chatId);
  if (!at) return true;
  const list = state.messages[chatId] ?? [];
  return list.some((m) => new Date(m.timestamp).getTime() > new Date(at).getTime());
}

export function listChats(uid: string): Chat[] {
  return Object.values(state.chats)
    .filter((chat) => chat.members.includes(uid) && chatVisibleTo(uid, chat.id))
    .sort((a, b) => (a.lastMessageAt < b.lastMessageAt ? 1 : -1));
}

export function getChat(chatId: string): Chat | null {
  return state.chats[chatId] ?? null;
}

export function getMessages(chatId: string): StoredMessage[] {
  return state.messages[chatId] ?? [];
}

export function friendshipsOf(uid: string): Friendship[] {
  return Object.values(state.friendships).filter((item) => item.users.includes(uid));
}

export function displayNameFor(chat: Chat, viewerUid: string): string {
  if (chat.type === "group") return chat.name ?? "Grup";
  const otherId = chat.members.find((id) => id !== viewerUid);
  return otherId ? (state.users[otherId]?.profile.username ?? "Bilinmeyen") : "Sohbet";
}

export function chatPartner(chat: Chat, viewerUid: string): UserProfile | null {
  if (chat.type !== "direct") return null;
  const otherId = chat.members.find((id) => id !== viewerUid);
  return otherId ? (state.users[otherId]?.profile ?? null) : null;
}

export function lastActivity(chatId: string): StoredMessage | null {
  const list = state.messages[chatId] ?? [];
  return list.length > 0 ? list[list.length - 1] : null;
}

export function unreadTotal(data: Data, uid: string): number {
  let total = 0;
  for (const [chatId, list] of Object.entries(data.messages)) {
    if (!data.chats[chatId]?.members.includes(uid)) continue;
    const lastRead = data.reads[chatId]?.[uid] ?? 0;
    const hidden = state.users[uid]?.profile.hiddenChats?.[chatId];
    const hiddenTime = hidden ? new Date(hidden).getTime() : 0;
    total += list.filter(
      (message) =>
        !message.deleted &&
        message.senderUid !== uid &&
        new Date(message.timestamp).getTime() > lastRead &&
        (!hidden || new Date(message.timestamp).getTime() > hiddenTime),
    ).length;
  }
  return total;
}

export function hasAdmin(): boolean {
  return Object.values(state.users).some((user) => user.profile.role === "admin");
}

import { cloudEnabled } from "./config";
import { cloudState, replaceState, fetchMessages } from "./api";
import { useAuthStore } from "../../store/authStore";
import { getSnapshot, update } from "../../lib/db";
import { useDbStore } from "../../store/dbStore";
import {
  decryptMessageText,
  decryptMessages,
} from "../../lib/chats";
import { CryptoKey } from "../types" as never;

let syncTimer: number | null = null;
let pushing = false;
let lastPushAt = 0;
let chatOpen = false;

export function setChatOpen(value: boolean): void {
  chatOpen = value;
}

export async function startCloudSync(uid: string): Promise<void> {
  if (!cloudEnabled) return;
  await pull(uid);
  if (syncTimer) window.clearInterval(syncTimer);
  syncTimer = window.setInterval(() => void pull(uid), 4000);
}

export function stopCloudSync(): void {
  if (syncTimer) window.clearInterval(syncTimer);
  syncTimer = null;
}

async function pull(uid: string): Promise<void> {
  try {
    const remote = await cloudState();
    const local = getSnapshot();
    const mergedUsers = { ...local.users };
    for (const remoteUser of remote.users) {
      const existing = mergedUsers[remoteUser.uid];
      mergedUsers[remoteUser.uid] = {
        profile: {
          uid: remoteUser.uid,
          username: remoteUser.username,
          usernameLower: remoteUser.usernameLower,
          email: remoteUser.email,
          avatarEmoji: remoteUser.avatarEmoji,
          avatarBg: remoteUser.avatarBg,
          bio: remoteUser.bio,
          hiddenChats: remoteUser.hiddenChats ?? existing?.profile.hiddenChats,
          status: remoteUser.status,
          role: remoteUser.role,
          accountVisibility: (remoteUser.accountVisibility as "private" | "public") ?? "private",
          createdAt: remoteUser.createdAt,
          lastSeenAt: remoteUser.lastSeenAt,
        },
        publicKey: remoteUser.publicKey ?? existing?.publicKey ?? ({ kty: "EC" } as JsonWebKey),
        signingPublicKey: remoteUser.signingPublicKey ?? existing?.signingPublicKey ?? null,
        passwordHash: existing?.passwordHash ?? "",
        passwordSalt: existing?.passwordSalt ?? "",
        passwordIterations: existing?.passwordIterations,
        keyVault: remoteUser.keyVault ?? existing?.keyVault ?? null,
      };
    }
    update((draft) => {
      draft.users = mergedUsers;
      draft.usernames = remote.usernames ?? local.usernames;
      draft.friendships = { ...local.friendships, ...remote.friendships };
      draft.chats = { ...local.chats, ...remote.chats };
      draft.messages = mergeMessages(local.messages, remote.messages);
      draft.reads = { ...local.reads, ...remote.reads };
      draft.typing = { ...local.typing, ...remote.typing };
      draft.reports = remote.reports ?? local.reports;
      draft.sessionUid = uid;
    });
    useDbStore.getState().bump();
  } catch {
  }
}

function mergeMessages(
  local: Record<string, any[]>,
  remote: Record<string, any[]>,
): Record<string, any[]> {
  const result: Record<string, any[]> = { ...local };
  for (const chatId of Object.keys(remote ?? {})) {
    const localList = result[chatId] ?? [];
    const remoteList = remote[chatId] ?? [];
    const ids = new Set(localList.map((m) => m.id));
    result[chatId] = [...localList, ...remoteList.filter((m) => !ids.has(m.id))].sort((a, b) =>
      a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0,
    );
  }
  return result;
}

export async function pushState(): Promise<void> {
  if (!cloudEnabled) return;
  const uid = useAuthStore.getState().user?.uid;
  if (!uid) return;
  if (pushing) return;
  pushing = true;
  try {
    const snapshot = getSnapshot();
    await replaceState(snapshot);
    lastPushAt = Date.now();
  } catch {
  } finally {
    pushing = false;
  }
}

export async function flushCloudSync(): Promise<void> {
  if (!cloudEnabled) return;
  await pushState();
}

export async function refreshNow(): Promise<void> {
  const uid = useAuthStore.getState().user?.uid;
  if (!uid) return;
  if (Date.now() - lastPushAt < 1500) return;
  await pushState();
}

export function startSyncLoop(): void {
  if (!cloudEnabled) return;
  if (syncTimer) return;
  syncTimer = window.setInterval(() => {
    const uid = useAuthStore.getState().user?.uid;
    if (uid) void pull(uid);
  }, 4000);
}

export async function fetchOlderMessages(
  chatId: string,
  before: string,
  limit: number,
): Promise<any[]> {
  try {
    return await fetchMessages(chatId, before, limit);
  } catch {
    return [];
  }
}

export async function decryptPreview(
  message: any,
  viewerUid: string,
  privateKey: CryptoKey,
): Promise<string | null> {
  return decryptMessageText(message, viewerUid, privateKey);
}

export { decryptMessages };

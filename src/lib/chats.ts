import {
  decryptText,
  encryptText,
  exportMessageKey,
  generateMessageKey,
  importMessageKey,
  unwrapKeyWithPrivate,
  wrapKeyForRecipient,
} from "../crypto/message";
import { signPayload, verifyPayload } from "../crypto/signature";
import { AppError } from "./errors";
import {
  findUserByUsername,
  getMessages,
  getSnapshot,
  getUser,
  hiddenAt,
  nowIso,
  requireSession,
  update,
  uuid,
} from "./db";
import {
  GROUP_MAX_MEMBERS,
  GROUP_NAME_MAX_LENGTH,
  MESSAGE_MAX_LENGTH,
  REPORT_REASON_MAX_LENGTH,
} from "./security";
import type {
  Chat,
  DecryptedMessage,
  Friendship,
  GroupInvite,
  StoredMessage,
  UserProfile,
} from "../types";

function friendshipId(a: string, b: string): string {
  return ["dm", a, b].sort().join("_");
}

export function directChatId(a: string, b: string): string {
  return `dm_${[a, b].sort().join("_")}`;
}

function sameUser(uid: string): string {
  const session = requireSession();
  if (session !== uid) throw new AppError("Bu işlem için yetkiniz yok.");
  return session;
}

export function searchUser(username: string): UserProfile | null {
  return findUserByUsername(username.trim().toLowerCase())?.profile ?? null;
}

export function friendshipBetween(a: string, b: string): Friendship | null {
  return getSnapshot().friendships[friendshipId(a, b)] ?? null;
}

export function sendFriendRequest(fromUid: string, toUid: string): void {
  sameUser(fromUid);
  if (fromUid === toUid) throw new AppError("Kendinize istek gönderemezsiniz.");
  if (!getUser(toUid)) throw new AppError("Kullanıcı bulunamadı.");
  if (friendshipBetween(fromUid, toUid)) throw new AppError("Bu kullanıcı ile zaten istek var.");
  const id = friendshipId(fromUid, toUid);
  update((draft) => {
    draft.friendships[id] = {
      id,
      users: [fromUid, toUid],
      status: "pending",
      requestedBy: fromUid,
      createdAt: nowIso(),
    };
  });
}

function requireAddressee(id: string): Friendship {
  const request = getSnapshot().friendships[id];
  if (!request) throw new AppError("İstek bulunamadı.");
  const session = requireSession();
  if (!request.users.includes(session)) throw new AppError("Bu istek size ait değil.");
  if (request.requestedBy === session) throw new AppError("Kendi isteğinizi yanıtlayamazsınız.");
  return request;
}

export function acceptFriendRequest(id: string): void {
  const request = requireAddressee(id);
  update((draft) => {
    draft.friendships[id] = { ...request, status: "accepted" };
  });
}

export function rejectFriendRequest(id: string): void {
  requireAddressee(id);
  update((draft) => {
    delete draft.friendships[id];
  });
}

export function removeFriend(id: string): void {
  const request = getSnapshot().friendships[id];
  if (!request) return;
  const session = requireSession();
  if (!request.users.includes(session)) throw new AppError("Bu istek size ait değil.");
  update((draft) => {
    delete draft.friendships[id];
  });
}

export function friendsOf(uid: string): string[] {
  return Object.values(getSnapshot().friendships)
    .filter((item) => item.status === "accepted" && item.users.includes(uid))
    .map((item) => (item.users[0] === uid ? item.users[1] : item.users[0]));
}

export function openDirectChat(a: string, b: string): Chat {
  sameUser(a);
  const existing = getSnapshot().chats[directChatId(a, b)];
  if (existing) return existing;
  if (!getUser(b)) throw new AppError("Kullanıcı bulunamadı.");
  const target = getUser(b);
  const friend = friendshipBetween(a, b);
  const isPublic = target?.profile.accountVisibility === "public";
  if (!isPublic && (!friend || friend.status !== "accepted")) {
    throw new AppError("Sohbet açmak için önce arkadaşlık isteği kabul edilmeli.");
  }
  const id = directChatId(a, b);
  const chat: Chat = {
    id,
    type: "direct",
    name: null,
    members: [a, b],
    createdBy: a,
    createdAt: nowIso(),
    lastMessageAt: nowIso(),
  };
  update((draft) => {
    draft.chats[id] = chat;
    draft.messages[id] = draft.messages[id] ?? [];
  });
  return chat;
}

export function createGroup(
  creatorUid: string,
  name: string,
  invitedUids: string[],
): Chat {
  sameUser(creatorUid);
  const trimmed = name.trim();
  if (trimmed.length < 2) throw new AppError("Grup adı en az 2 karakter olmalı.");
  if (trimmed.length > GROUP_NAME_MAX_LENGTH) {
    throw new AppError(`Grup adı en fazla ${GROUP_NAME_MAX_LENGTH} karakter olabilir.`);
  }
  const invited = Array.from(new Set(invitedUids)).filter((uid) => uid !== creatorUid);
  if (invited.length + 1 > GROUP_MAX_MEMBERS) throw new AppError("Grup üye sınırı aşıldı.");

  const id = `grp_${uuid()}`;
  const chat: Chat = {
    id,
    type: "group",
    name: trimmed,
    members: [creatorUid],
    createdBy: creatorUid,
    createdAt: nowIso(),
    lastMessageAt: nowIso(),
  };
  const createdAt = nowIso();
  update((draft) => {
    draft.chats[id] = chat;
    draft.messages[id] = [];
    invited
      .filter((uid) => Boolean(draft.users[uid]))
      .forEach((uid) => {
        const inviteId = uuid();
        const invite: GroupInvite = {
          id: inviteId,
          chatId: id,
          invitedUid: uid,
          invitedBy: creatorUid,
          status: "pending",
          createdAt,
        };
        draft.groupInvites[inviteId] = invite;
      });
  });
  return chat;
}

function requireInvite(inviteId: string): GroupInvite {
  const invite = getSnapshot().groupInvites[inviteId];
  if (!invite) throw new AppError("Davet bulunamadı.");
  if (requireSession() !== invite.invitedUid) throw new AppError("Bu davet size ait değil.");
  return invite;
}

export function acceptGroupInvite(inviteId: string): void {
  const invite = requireInvite(inviteId);
  update((draft) => {
    const chat = draft.chats[invite.chatId];
    if (chat && !chat.members.includes(invite.invitedUid) && chat.members.length < GROUP_MAX_MEMBERS) {
      draft.chats[chat.id] = { ...chat, members: [...chat.members, invite.invitedUid] };
    }
    draft.groupInvites[inviteId] = { ...invite, status: "accepted" };
  });
}

export function rejectGroupInvite(inviteId: string): void {
  requireInvite(inviteId);
  update((draft) => {
    delete draft.groupInvites[inviteId];
  });
}

export function inviteToGroup(chatId: string, userIds: string[], invitedBy: string): void {
  const chat = getSnapshot().chats[chatId];
  if (!chat) throw new AppError("Sohbet bulunamadı.");
  const session = sameUser(invitedBy);
  if (!chat.members.includes(session)) throw new AppError("Bu sohbetin üyesi değilsiniz.");
  if (chat.createdBy !== session) throw new AppError("Üye davetini yalnızca grup kurucusu yapar.");
  if (chat.members.length + userIds.length > GROUP_MAX_MEMBERS) {
    throw new AppError("Grup üye sınırı aşıldı.");
  }

  const createdAt = nowIso();
  update((draft) => {
    Array.from(new Set(userIds)).forEach((uid) => {
      if (!draft.users[uid] || draft.chats[chatId].members.includes(uid)) return;
      const alreadyInvited = Object.values(draft.groupInvites).some(
        (invite) =>
          invite.chatId === chatId && invite.invitedUid === uid && invite.status === "pending",
      );
      if (alreadyInvited) return;
      const inviteId = uuid();
      draft.groupInvites[inviteId] = {
        id: inviteId,
        chatId,
        invitedUid: uid,
        invitedBy,
        status: "pending",
        createdAt,
      };
    });
  });
}

export function leaveGroup(chatId: string, uid: string): void {
  sameUser(uid);
  const chat = getSnapshot().chats[chatId];
  if (!chat) throw new AppError("Sohbet bulunamadı.");
  if (!chat.members.includes(uid)) throw new AppError("Bu sohbetin üyesi değilsiniz.");
  update((draft) => {
    const current = draft.chats[chatId];
    if (!current) return;
    draft.chats[chatId] = { ...current, members: current.members.filter((id) => id !== uid) };
  });
}

export function removeMember(chatId: string, uid: string): void {
  const chat = getSnapshot().chats[chatId];
  const session = requireSession();
  if (!chat) throw new AppError("Sohbet bulunamadı.");
  if (chat.createdBy !== session) throw new AppError("Üye çıkarmayı yalnızca grup kurucusu yapar.");
  if (uid === session) throw new AppError("Kendinizi çıkaramazsınız; gruptan ayrılın.");
  update((draft) => {
    const current = draft.chats[chatId];
    if (!current) return;
    draft.chats[chatId] = { ...current, members: current.members.filter((id) => id !== uid) };
  });
}

export function deleteGroup(chatId: string): void {
  const chat = getSnapshot().chats[chatId];
  const session = requireSession();
  if (!chat) throw new AppError("Sohbet bulunamadı.");
  if (chat.createdBy !== session) throw new AppError("Grubu yalnızca kurucusu silebilir.");
  update((draft) => {
    delete draft.chats[chatId];
    delete draft.messages[chatId];
    delete draft.reads[chatId];
    delete draft.typing[chatId];
  });
}

function requireMember(chatId: string, uid: string): Chat {
  sameUser(uid);
  const chat = getSnapshot().chats[chatId];
  if (!chat) throw new AppError("Sohbet bulunamadı.");
  if (!chat.members.includes(uid)) throw new AppError("Bu sohbete erişiminiz yok.");
  return chat;
}

export async function sendMessage(
  chatId: string,
  senderUid: string,
  text: string,
  signingKey: CryptoKey | null,
): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;
  if (trimmed.length > MESSAGE_MAX_LENGTH) {
    throw new AppError(`Mesaj en fazla ${MESSAGE_MAX_LENGTH} karakter olabilir.`);
  }
  if (!signingKey) throw new AppError("Mesaj anahtarı kilitli. Sayfayı yenileyip kilidi açın.");
  const chat = requireMember(chatId, senderUid);
  const data = getSnapshot();

  const messageKey = await generateMessageKey();
  const rawKey = await exportMessageKey(messageKey);
  const { ciphertext, iv } = await encryptText(trimmed, messageKey);
  const timestamp = nowIso();

  const wrappedKeys: Record<string, string> = {};
  for (const memberId of chat.members) {
    const publicKey = data.users[memberId]?.publicKey;
    if (!publicKey) continue;
    wrappedKeys[memberId] = await wrapKeyForRecipient(rawKey, publicKey);
  }

  let wrappedKeyForSchool: string | null = null;
  if (data.schoolKeyWrappingEnabled === true && data.schoolPublicKey) {
    wrappedKeyForSchool = await wrapKeyForRecipient(rawKey, data.schoolPublicKey);
  }

  const signature = await signPayload(signingKey, {
    chatId,
    senderUid,
    timestamp,
    ciphertext,
    iv,
    wrappedKeys,
    wrappedKeyForSchool,
  });

  const message: StoredMessage = {
    id: uuid(),
    chatId,
    senderUid,
    ciphertext,
    iv,
    wrappedKeys,
    wrappedKeyForSchool,
    signature,
    timestamp,
    deleted: false,
  };

  update((draft) => {
    draft.messages[chatId] = [...(draft.messages[chatId] ?? []), message];
    if (draft.chats[chatId]) {
      draft.chats[chatId] = { ...draft.chats[chatId], lastMessageAt: message.timestamp };
    }
  });
}

export async function decryptMessages(
  chatId: string,
  viewerUid: string,
  privateKey: CryptoKey,
): Promise<DecryptedMessage[]> {
  const data = getSnapshot();
  const result: DecryptedMessage[] = [];
  const hidden = hiddenAt(viewerUid, chatId);
  const hiddenTime = hidden ? new Date(hidden).getTime() : 0;
  for (const message of getMessages(chatId)) {
    if (hidden && new Date(message.timestamp).getTime() <= hiddenTime) continue;
    if (message.deleted || !message.ciphertext || !message.iv) {
      result.push({
        id: message.id,
        senderUid: message.senderUid,
        text: null,
        timestamp: message.timestamp,
        deleted: true,
        failed: false,
        verified: true,
      });
      continue;
    }
    const wrapped = message.wrappedKeys[viewerUid];
    if (!wrapped) {
      result.push({
        id: message.id,
        senderUid: message.senderUid,
        text: null,
        timestamp: message.timestamp,
        deleted: false,
        failed: true,
        verified: false,
      });
      continue;
    }
    try {
      const rawKey = await unwrapKeyWithPrivate(wrapped, privateKey);
      const key = await importMessageKey(rawKey);
      const text = await decryptText(message.ciphertext, message.iv, key);
      const verified = await verifyPayload(
        data.users[message.senderUid]?.signingPublicKey ?? null,
        {
          chatId: message.chatId,
          senderUid: message.senderUid,
          timestamp: message.timestamp,
          ciphertext: message.ciphertext,
          iv: message.iv,
          wrappedKeys: message.wrappedKeys,
          wrappedKeyForSchool: message.wrappedKeyForSchool,
        },
        message.signature,
      );
      result.push({
        id: message.id,
        senderUid: message.senderUid,
        text,
        timestamp: message.timestamp,
        deleted: false,
        failed: false,
        verified,
      });
    } catch {
      result.push({
        id: message.id,
        senderUid: message.senderUid,
        text: null,
        timestamp: message.timestamp,
        deleted: false,
        failed: true,
        verified: false,
      });
    }
  }
  return result;
}

export async function decryptMessageText(
  message: StoredMessage,
  viewerUid: string,
  privateKey: CryptoKey,
): Promise<string | null> {
  if (message.deleted || !message.ciphertext || !message.iv) return null;
  const wrapped = message.wrappedKeys[viewerUid];
  if (!wrapped) return null;
  try {
    const rawKey = await unwrapKeyWithPrivate(wrapped, privateKey);
    const key = await importMessageKey(rawKey);
    const text = await decryptText(message.ciphertext, message.iv, key);
    const verified = await verifyPayload(
      getSnapshot().users[message.senderUid]?.signingPublicKey ?? null,
      {
        chatId: message.chatId,
        senderUid: message.senderUid,
        timestamp: message.timestamp,
        ciphertext: message.ciphertext,
        iv: message.iv,
        wrappedKeys: message.wrappedKeys,
        wrappedKeyForSchool: message.wrappedKeyForSchool,
      },
      message.signature,
    );
    return verified ? text : null;
  } catch {
    return null;
  }
}

export function deleteMessage(chatId: string, messageId: string, uid: string): void {
  const chat = requireMember(chatId, uid);
  if (!chat.members.includes(uid)) throw new AppError("Bu sohbete erişiminiz yok.");
  update((draft) => {
    const list = draft.messages[chatId] ?? [];
    draft.messages[chatId] = list.map((message) =>
      message.id === messageId && message.senderUid === uid
        ? {
            ...message,
            ciphertext: null,
            iv: null,
            wrappedKeys: {},
            wrappedKeyForSchool: null,
            signature: null,
            deleted: true,
          }
        : message,
    );
  });
}

export function markRead(chatId: string, uid: string): void {
  requireMember(chatId, uid);
  update((draft) => {
    draft.reads[chatId] = { ...(draft.reads[chatId] ?? {}), [uid]: Date.now() };
  });
}

export function setTyping(chatId: string, uid: string, isTyping: boolean): void {
  const chat = getSnapshot().chats[chatId];
  if (!chat || !chat.members.includes(uid) || requireSession() !== uid) return;
  update((draft) => {
    const room = { ...(draft.typing[chatId] ?? {}) };
    if (isTyping) room[uid] = Date.now();
    else delete room[uid];
    draft.typing[chatId] = room;
  });
}

export function typingUsers(chatId: string, exceptUid: string): string[] {
  const room = getSnapshot().typing[chatId] ?? {};
  const threshold = Date.now() - 4000;
  return Object.entries(room)
    .filter(([uid, at]) => uid !== exceptUid && at > threshold)
    .map(([uid]) => uid);
}

export function unreadCount(chatId: string, uid: string): number {
  const data = getSnapshot();
  if (!data.chats[chatId]?.members.includes(uid)) return 0;
  const lastRead = data.reads[chatId]?.[uid] ?? 0;
  const hidden = hiddenAt(uid, chatId);
  const hiddenTime = hidden ? new Date(hidden).getTime() : 0;
  return getMessages(chatId).filter(
    (message) =>
      message.senderUid !== uid &&
      !message.deleted &&
      new Date(message.timestamp).getTime() > lastRead &&
      (!hidden || new Date(message.timestamp).getTime() > hiddenTime),
  ).length;
}

export function hideChat(chatId: string, uid: string): void {
  sameUser(uid);
  const chat = getSnapshot().chats[chatId];
  if (!chat || !chat.members.includes(uid)) throw new AppError("Sohbet bulunamadı.");
  const at = nowIso();
  update((draft) => {
    const record = draft.users[uid];
    if (!record) return;
    const current = record.profile.hiddenChats ?? {};
    draft.users[uid] = {
      ...record,
      profile: { ...record.profile, hiddenChats: { ...current, [chatId]: at } },
    };
  });
}

export function searchUsers(query: string, viewerUid: string): UserProfile[] {
  const trimmed = query.trim().toLowerCase();
  if (trimmed.length < 2) return [];
  return Object.values(getSnapshot().users)
    .map((u) => u.profile)
    .filter((p) => {
      if (p.uid === viewerUid) return false;
      if (!p.usernameLower.includes(trimmed)) return false;
      if (p.accountVisibility === "public") return true;
      return friendsOf(viewerUid).includes(p.uid);
    })
    .slice(0, 20);
}

export function reportChat(
  reporterUid: string,
  chatId: string,
  targetUid: string | null,
  reason: string,
): void {
  sameUser(reporterUid);
  const chat = getSnapshot().chats[chatId];
  if (!chat || !chat.members.includes(reporterUid)) throw new AppError("Sohbet bulunamadı.");
  const trimmed = reason.trim();
  if (trimmed.length < 3) throw new AppError("Şikayet sebebi yazın.");
  if (trimmed.length > REPORT_REASON_MAX_LENGTH) {
    throw new AppError(`Şikayet en fazla ${REPORT_REASON_MAX_LENGTH} karakter olabilir.`);
  }
  update((draft) => {
    draft.reports.unshift({
      id: uuid(),
      reporterUid,
      targetUid,
      chatId,
      reason: trimmed,
      status: "open",
      createdAt: nowIso(),
    });
  });
}

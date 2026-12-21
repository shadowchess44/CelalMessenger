import { importMessageKey, decryptText, unwrapKeyWithPrivate } from "../crypto/message";
import { getMessages, getSnapshot, nowIso, requireAdmin, update, uuid } from "./db";
import type { AuditLog, DecryptedMessage, Report, StoredMessage } from "../types";

export interface AdminStats {
  totalUsers: number;
  activeToday: number;
  totalMessages: number;
  messagesToday: number;
  daily: { date: string; label: string; count: number }[];
  topChats: { chatId: string; count: number }[];
}

function startOfDay(date: Date): number {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy.getTime();
}

export function computeStats(): AdminStats {
  requireAdmin();
  const data = getSnapshot();
  const allMessages = Object.values(data.messages).flat();
  const todayStart = startOfDay(new Date());
  const dayMs = 24 * 60 * 60 * 1000;

  const daily = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(todayStart - (6 - index) * dayMs);
    const next = day.getTime() + dayMs;
    const count = allMessages.filter((message) => {
      const time = new Date(message.timestamp).getTime();
      return time >= day.getTime() && time < next;
    }).length;
    return {
      date: day.toISOString().slice(0, 10),
      label: day.toLocaleDateString("tr-TR", { weekday: "short" }),
      count,
    };
  });

  const activeToday = Object.values(data.users).filter(
    (user) => new Date(user.profile.lastSeenAt).getTime() >= todayStart,
  ).length;

  const topChats = Object.entries(data.messages)
    .map(([chatId, list]) => ({ chatId, count: list.length }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return {
    totalUsers: Object.keys(data.users).length,
    activeToday,
    totalMessages: allMessages.length,
    messagesToday: allMessages.filter(
      (message) => new Date(message.timestamp).getTime() >= todayStart,
    ).length,
    daily,
    topChats,
  };
}

export function listReports(): Report[] {
  requireAdmin();
  return [...getSnapshot().reports];
}

export function setReportStatus(id: string, status: Report["status"]): void {
  requireAdmin();
  if (!["open", "reviewed", "closed"].includes(status)) {
    throw new Error("Geçersiz rapor durumu.");
  }
  update((draft) => {
    draft.reports = draft.reports.map((report) =>
      report.id === id ? { ...report, status } : report,
    );
  });
}

const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const AUDIT_MAX_LOCAL = 500;

function pruneAuditLogs(logs: AuditLog[]): AuditLog[] {
  const cutoff = Date.now() - AUDIT_RETENTION_MS;
  return logs
    .filter((log) => new Date(log.timestamp).getTime() >= cutoff)
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
    .slice(0, AUDIT_MAX_LOCAL);
}

export function listAuditLogs(): AuditLog[] {
  requireAdmin();
  return pruneAuditLogs(getSnapshot().auditLogs);
}

export function addAuditLog(
  adminUid: string,
  action: AuditLog["action"],
  targetId: string | null,
): void {
  if (requireAdmin() !== adminUid) throw new Error("Denetim kaydı için yetki gerekir.");
  update((draft) => {
    draft.auditLogs.unshift({
      id: uuid(),
      adminUid,
      action,
      targetId,
      timestamp: nowIso(),
    });
    draft.auditLogs = pruneAuditLogs(draft.auditLogs);
  });
}

/** Okul özel anahtarı ile verilen mesaj listesini çözer. */
export async function decryptMessagesWithSchoolKey(
  messages: StoredMessage[],
  schoolPrivateKey: CryptoKey,
): Promise<DecryptedMessage[]> {
  const result: DecryptedMessage[] = [];
  for (const message of messages) {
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
    if (!message.wrappedKeyForSchool) {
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
      const rawKey = await unwrapKeyWithPrivate(message.wrappedKeyForSchool, schoolPrivateKey);
      const key = await importMessageKey(rawKey);
      const text = await decryptText(message.ciphertext, message.iv, key);
      result.push({
        id: message.id,
        senderUid: message.senderUid,
        text,
        timestamp: message.timestamp,
        deleted: false,
        failed: false,
        verified: true,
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

/** Okul özel anahtarı ile bir sohbetin tüm mesajlarını çözer. */
export async function decryptChatWithSchoolKey(
  chatId: string,
  schoolPrivateKey: CryptoKey,
): Promise<DecryptedMessage[]> {
  requireAdmin();
  return decryptMessagesWithSchoolKey(getMessages(chatId), schoolPrivateKey);
}

// Açılan okul anahtarı yalnızca bellek içinde tutulur (sekme değişiminde kaybolmaz).
let schoolSessionKey: CryptoKey | null = null;

export function setSchoolSessionKey(key: CryptoKey | null): void {
  schoolSessionKey = key;
}

export function getSchoolSessionKey(): CryptoKey | null {
  return schoolSessionKey;
}

export function saveSchoolPublicKey(publicKey: JsonWebKey, escrow?: string | null): void {
  const adminUid = requireAdmin();
  if (getSnapshot().schoolPublicKey) throw new Error("Okul anahtarı zaten tanımlı.");
  update((draft) => {
    draft.schoolPublicKey = publicKey;
    draft.schoolKeyEscrow = escrow ?? null;
    draft.schoolKeyCreatedAt = nowIso();
    draft.auditLogs.unshift({
      id: uuid(),
      adminUid,
      action: "school_key",
      targetId: null,
      timestamp: nowIso(),
    });
    draft.auditLogs = pruneAuditLogs(draft.auditLogs);
  });
}

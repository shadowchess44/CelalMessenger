import type { AuditLog, Chat, Friendship, GroupInvite, Report, StoredMessage, UserProfile } from "../../types";
import { AppError } from "../errors";
import { cloudConfig } from "./config";
import { getIdToken } from "./firebase";

export interface RemoteUser extends UserProfile {
  publicKey: JsonWebKey | null;
  signingPublicKey: JsonWebKey | null;
  keyVault?: string | null;
}

export interface RemoteState {
  serverTime: string;
  users: RemoteUser[];
  chats: Chat[];
  messages: StoredMessage[];
  reads: { chatId: string; uid: string; at: number }[];
  friendships: Friendship[];
  invites: GroupInvite[];
  reports: Report[];
  auditLogs: AuditLog[];
  schoolPublicKey: JsonWebKey | null;
}

export type CloudOp =
  | {
      type: "profile";
      profile: UserProfile;
      publicKey: JsonWebKey;
      signingPublicKey: JsonWebKey | null;
      keyVault?: string | null;
    }
  | { type: "friend_request"; id: string; users: [string, string]; createdAt: string }
  | { type: "friend_accept"; id: string }
  | { type: "friend_remove"; id: string }
  | { type: "chat_create"; chat: Chat }
  | { type: "chat_delete"; id: string }
  | { type: "chat_leave"; id: string }
  | { type: "chat_remove_member"; id: string; uid: string }
  | { type: "message_create"; message: StoredMessage }
  | { type: "message_delete"; chatId: string; messageId: string }
  | { type: "read"; chatId: string; at: number }
  | { type: "invite_create"; invite: GroupInvite }
  | { type: "invite_accept"; id: string }
  | { type: "invite_reject"; id: string }
  | { type: "report_create"; report: Report }
  | { type: "report_status"; id: string; status: Report["status"] }
  | { type: "audit"; log: AuditLog }
  | { type: "school_key"; publicKey: JsonWebKey; escrow?: string | null };

export class CloudRejection extends AppError {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CloudRejection";
    this.status = status;
  }
}

export function isCloudRejection(error: unknown): error is CloudRejection {
  return error instanceof CloudRejection;
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const token = await getIdToken();
  if (!token) throw new AppError("Bulut oturumu yok.");
  let response: Response;
  try {
    response = await fetch(`${cloudConfig.apiUrl}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
    });
  } catch (error) {
    throw new AppError(`Bağlantı kurulamadı (ağ). Kod: NETWORK${error instanceof Error ? ` (${error.message})` : ""}`);
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    if (response.status >= 500) {
      throw new AppError(`Bağlantı kurulamadı (sunucu). Kod: ${response.status}`);
    }
    throw new CloudRejection(
      typeof data.error === "string" ? data.error : "Sunucu isteği başarısız.",
      response.status,
    );
  }
  return data as T;
}

export async function cloudSync(ops: CloudOp[]): Promise<RemoteState> {
  return request<RemoteState>("/api/sync", { method: "POST", body: JSON.stringify({ ops }) });
}

export async function cloudState(): Promise<RemoteState> {
  return request<RemoteState>("/api/state", { method: "GET" });
}

export async function fetchOlderMessages(
  chatId: string,
  before: string,
  limit = 50,
): Promise<StoredMessage[]> {
  const data = await request<{ messages: StoredMessage[] }>(
    `/api/messages?chatId=${encodeURIComponent(chatId)}&before=${encodeURIComponent(before)}&limit=${limit}`,
    { method: "GET" },
  );
  return data.messages ?? [];
}

export async function claimAdminRemote(password: string, code: string): Promise<void> {
  await request<{ ok: boolean }>("/api/admin/claim", {
    method: "POST",
    body: JSON.stringify({ password, code }),
  });
}

export async function pushPublicKey(): Promise<string | null> {
  const data = await request<{ publicKey?: string }>("/api/push/key", { method: "GET" });
  return data.publicKey ?? null;
}

export async function subscribePush(subscription: PushSubscription): Promise<void> {
  const json = subscription.toJSON();
  await request<{ ok: boolean }>("/api/push/subscribe", {
    method: "POST",
    body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
  });
}

export async function unsubscribePush(endpoint: string): Promise<void> {
  await request<{ ok: boolean }>("/api/push/subscribe", {
    method: "DELETE",
    body: JSON.stringify({ endpoint }),
  });
}

export interface AdminMessageData {
  messages: StoredMessage[];
  senders: Record<string, string>;
  chats: { id: string; type: "direct" | "group"; name: string | null; members: string[] }[];
}

export async function fetchAdminEscrow(): Promise<{ publicKey: JsonWebKey | null; escrow: string | null }> {
  return request<{ publicKey: JsonWebKey | null; escrow: string | null }>("/api/admin/escrow", {
    method: "GET",
  });
}

export async function fetchAdminKeyPassword(): Promise<string> {
  const data = await request<{ password: string }>("/api/admin/key-password", { method: "GET" });
  return data.password;
}

export async function fetchAdminMessages(chatId?: string): Promise<AdminMessageData> {
  const query = chatId ? `?chatId=${encodeURIComponent(chatId)}` : "";
  return request<AdminMessageData>(`/api/admin/messages${query}`, { method: "GET" });
}

export async function sendTestPush(): Promise<number> {
  const data = await request<{ sent: number }>("/api/push/test", { method: "POST", body: "{}" });
  return data.sent;
}

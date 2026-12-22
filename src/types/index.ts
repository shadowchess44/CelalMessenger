// Uygulama genelinde kullanılan tipler.

export type UserRole = "user" | "admin";
export type UserStatus =
  | "online"
  | "away"
  | "busy"
  | "dnd"
  | "studying"
  | "sleeping"
  | "gaming"
  | "listening"
  | "offline";

export interface UserProfile {
  uid: string;
  username: string;
  usernameLower: string;
  email: string;
  avatarEmoji: string;
  avatarBg: string;
  bio: string;
  status: UserStatus;
  role: UserRole;
  accountVisibility: "private" | "public";
  hiddenChats?: Record<string, string>;
  createdAt: string;
  lastSeenAt: string;
}

export interface Friendship {
  id: string;
  users: [string, string];
  status: "pending" | "accepted";
  requestedBy: string;
  createdAt: string;
}

export type ChatType = "direct" | "group";

export interface Chat {
  id: string;
  type: ChatType;
  name: string | null;
  members: string[];
  createdBy: string;
  createdAt: string;
  lastMessageAt: string;
}

export interface StoredMessage {
  id: string;
  chatId: string;
  senderUid: string;
  ciphertext: string | null;
  iv: string | null;
  wrappedKeys: Record<string, string>;
  wrappedKeyForSchool: string | null;
  signature: string | null;
  timestamp: string;
  deleted: boolean;
}

export interface DecryptedMessage {
  id: string;
  senderUid: string;
  text: string | null;
  timestamp: string;
  deleted: boolean;
  failed: boolean;
  verified: boolean;
}

export interface GroupInvite {
  id: string;
  chatId: string;
  invitedUid: string;
  invitedBy: string;
  status: "pending" | "accepted";
  createdAt: string;
}

export interface Report {
  id: string;
  reporterUid: string;
  targetUid: string | null;
  chatId: string | null;
  reason: string;
  status: "open" | "reviewed" | "closed";
  createdAt: string;
}

export interface AuditLog {
  id: string;
  adminUid: string;
  action: "unlock" | "view_chat" | "view_stats" | "admin_claim" | "report_update" | "school_key";
  targetId: string | null;
  timestamp: string;
}

export interface PrivateKeyVault {
  salt: string;
  iv: string;
  ciphertext: string;
  iterations: number;
}

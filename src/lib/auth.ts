import {
  LEGACY_PBKDF2_ITERATIONS,
  PBKDF2_ITERATIONS,
  createIdentityVault,
  exportPrivateKey,
  exportPublicKey,
  exportSigningPrivateKey,
  exportSigningPublicKey,
  generateIdentityKeyPair,
  generateSigningKeyPair,
  hashPassword,
  openIdentityVault,
  randomBytes,
  toBase64,
} from "../crypto/keys";
import { normalizeUsername, validateEmail, validatePassword, validateUsername, AppError } from "./errors";
import {
  findUserByUsername,
  getSnapshot,
  getUser,
  hasAdmin,
  nowIso,
  requireSession,
  update,
  uuid,
  type StoredUser,
} from "./db";
import { loadVault, saveVault } from "./vaultStore";
import {
  adminSetupAvailable,
  blockedSeconds,
  clearFailures,
  recordFailure,
  verifyAdminSetupCode,
} from "./security";
import type { UserProfile } from "../types";

export interface AuthResult {
  profile: UserProfile;
  privateKey: CryptoKey | null;
  signingKey: CryptoKey | null;
}

function buildProfile(uid: string, email: string, username: string): UserProfile {
  return {
    uid,
    username,
    usernameLower: username,
    email,
    avatarEmoji: "🦊",
    avatarBg: "grad-1",
    bio: "",
    status: "online",
    role: "user",
    createdAt: nowIso(),
    lastSeenAt: nowIso(),
  };
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export async function registerUser(
  input: {
    email: string;
    username: string;
    password: string;
  },
  options?: { uid?: string },
): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const username = normalizeUsername(input.username);

  const emailError = validateEmail(email);
  if (emailError) throw new AppError(emailError);
  const usernameError = validateUsername(username);
  if (usernameError) throw new AppError(usernameError);
  const passwordError = validatePassword(input.password);
  if (passwordError) throw new AppError(passwordError);

  const data = getSnapshot();
  if (data.usernames[username]) throw new AppError("Bu kullanıcı adı alınmış.");
  if (Object.values(data.users).some((user) => user.profile.email === email)) {
    throw new AppError("Bu e-posta ile bir hesap var.");
  }

  // Kimlik anahtarları cihazda üretilir: biri şifreleme, biri imza için.
  const pair = await generateIdentityKeyPair();
  const signingPair = await generateSigningKeyPair();
  const publicKey = await exportPublicKey(pair);
  const signingPublicKey = await exportSigningPublicKey(signingPair);
  const vault = await createIdentityVault(
    { ecdh: await exportPrivateKey(pair), ecdsa: await exportSigningPrivateKey(signingPair) },
    input.password,
  );

  const passwordSalt = toBase64(randomBytes(16));
  const passwordHash = await hashPassword(input.password, passwordSalt, PBKDF2_ITERATIONS);

  // Bulut modunda kimlik Firebase'den gelir; yerel modda rastgele üretilir.
  const uid = options?.uid ?? uuid();
  const profile = buildProfile(uid, email, username);
  const record: StoredUser = {
    profile,
    publicKey,
    signingPublicKey,
    passwordHash,
    passwordSalt,
    passwordIterations: PBKDF2_ITERATIONS,
    keyVault: JSON.stringify(vault),
  };

  // Kasa önce yazılır: yazma başarısız olursa yarım kalmış yerel hesap oluşmaz.
  await saveVault(uid, vault);

  update((draft) => {
    draft.users[uid] = record;
    draft.usernames[username] = uid;
    draft.sessionUid = uid;
  });

  return { profile, privateKey: pair.privateKey, signingKey: signingPair.privateKey };
}

export async function loginUser(email: string, password: string): Promise<AuthResult> {
  const normalized = normalizeEmail(email);
  const lockKey = `login:${normalized}`;
  const wait = blockedSeconds(lockKey);
  if (wait > 0) throw new AppError(`Çok fazla hatalı deneme. ${wait} saniye sonra tekrar deneyin.`);

  const data = getSnapshot();
  const record = Object.values(data.users).find((user) => user.profile.email === normalized);
  if (!record) {
    recordFailure(lockKey);
    throw new AppError("E-posta veya şifre hatalı.");
  }

  const iterations = record.passwordIterations ?? LEGACY_PBKDF2_ITERATIONS;
  const hash = await hashPassword(password, record.passwordSalt, iterations);
  if (hash !== record.passwordHash) {
    recordFailure(lockKey);
    throw new AppError("E-posta veya şifre hatalı.");
  }
  clearFailures(lockKey);

  let keys: { privateKey: CryptoKey; signingKey: CryptoKey } | null = null;
  try {
    const vault = await loadVault(record.profile.uid);
    if (!vault) throw new Error("vault");
    keys = await openIdentityVault(vault, password);
  } catch {
    // Yönetici hesabı mesaj anahtarı olmadan da yönetim panelini açabilsin.
    if (record.profile.role !== "admin") {
      throw new AppError("Bu cihazda mesaj anahtarı yok. Bu hesap başka bir cihazda açılmış.");
    }
  }

  update((draft) => {
    draft.sessionUid = record.profile.uid;
    draft.users[record.profile.uid].profile.lastSeenAt = nowIso();
  });

  return {
    profile: record.profile,
    privateKey: keys?.privateKey ?? null,
    signingKey: keys?.signingKey ?? null,
  };
}

/** Sayfa yenilendiğinde oturumu geri yükler; özel anahtarlar kilitli kalır. */
export function restoreSession(): UserProfile | null {
  const data = getSnapshot();
  if (!data.sessionUid) return null;
  return data.users[data.sessionUid]?.profile ?? null;
}

/** Kilitli oturumda parola ile anahtarları açar. */
export async function unlockPrivateKey(
  uid: string,
  password: string,
): Promise<{ privateKey: CryptoKey; signingKey: CryptoKey }> {
  const session = requireSession();
  if (session !== uid) throw new AppError("Bu hesap için yetkiniz yok.");

  const record = getUser(uid);
  if (!record) throw new AppError("Hesap bulunamadı.");

  const vault = await loadVault(uid);
  if (!vault) throw new AppError("Bu cihazda anahtar bulunamadı.");
  try {
    const keys = await openIdentityVault(vault, password);
    // Parola kasayı açtığı için ayrıca özet denetimi gerekmez.
    return keys;
  } catch {
    recordFailure(`unlock:${uid}`);
    throw new AppError("Parola yanlış.");
  }
}

export function logoutUser(): void {
  update((draft) => {
    if (draft.sessionUid && draft.users[draft.sessionUid]) {
      draft.users[draft.sessionUid].profile.lastSeenAt = nowIso();
    }
    draft.sessionUid = null;
  });
}

export function updateProfile(
  uid: string,
  patch: Partial<Pick<UserProfile, "avatarEmoji" | "avatarBg" | "bio" | "status">>,
): void {
  if (requireSession() !== uid) throw new AppError("Sadece kendi profilinizi değiştirebilirsiniz.");
  update((draft) => {
    const user = draft.users[uid];
    if (!user) return;
    draft.users[uid] = { ...user, profile: { ...user.profile, ...patch } };
  });
}

/**
 * İlk yöneticiyi atar. Kurulum kodu, oturum sahibi ve parola birlikte gerekir.
 * Yönetici zaten varsa yeni atama yapılmaz.
 */
export async function claimAdmin(uid: string, password: string, setupCode: string): Promise<UserProfile> {
  if (!adminSetupAvailable()) {
    throw new AppError("Yönetici kurulum kodu tanımlı değil. Site ayarlarına ekleyin.");
  }
  if (requireSession() !== uid) throw new AppError("Bu hesap için yetkiniz yok.");
  if (hasAdmin()) throw new AppError("Yönetici zaten atanmış.");

  const lockKey = `admin:${uid}`;
  const wait = blockedSeconds(lockKey);
  if (wait > 0) throw new AppError(`Çok fazla hatalı deneme. ${wait} saniye bekleyin.`);

  const record = getUser(uid);
  if (!record) throw new AppError("Hesap bulunamadı.");

  const iterations = record.passwordIterations ?? LEGACY_PBKDF2_ITERATIONS;
  const hash = await hashPassword(password, record.passwordSalt, iterations);
  if (hash !== record.passwordHash) {
    recordFailure(lockKey);
    throw new AppError("Şifre yanlış.");
  }
  if (!verifyAdminSetupCode(setupCode)) {
    recordFailure(lockKey);
    throw new AppError("Kurulum kodu yanlış.");
  }
  clearFailures(lockKey);

  update((draft) => {
    const user = draft.users[uid];
    if (!user) return;
    draft.users[uid] = { ...user, profile: { ...user.profile, role: "admin" } };
    draft.auditLogs.unshift({
      id: uuid(),
      adminUid: uid,
      action: "admin_claim",
      targetId: uid,
      timestamp: nowIso(),
    });
  });

  return getUser(uid)!.profile;
}

export function findPublicKey(uid: string): JsonWebKey | null {
  return getSnapshot().users[uid]?.publicKey ?? null;
}

export function usernameAvailable(username: string): boolean {
  return !findUserByUsername(normalizeUsername(username));
}

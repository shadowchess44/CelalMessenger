import { create } from "zustand";
import { loginUser, logoutUser, registerUser, restoreSession, unlockPrivateKey } from "../lib/auth";
import {
  createIdentityVault,
  exportPrivateKey,
  exportPublicKey,
  exportSigningPrivateKey,
  exportSigningPublicKey,
  generateIdentityKeyPair,
  generateSigningKeyPair,
} from "../crypto/keys";
import { loadVault, saveVault } from "../lib/vaultStore";
import { useUiStore } from "./uiStore";
import { startPresence, stopPresence } from "../lib/presence";
import { AppError, toTurkishError } from "../lib/errors";
import { cloudEnabled } from "../lib/cloud/config";
import {
  clearCloudSession,
  firebaseDeleteAccount,
  firebaseEmailVerified,
  firebaseSendVerificationEmail,
  firebaseSignIn,
  firebaseSignUp,
  currentCloudUid,
  getIdToken,
} from "../lib/cloud/firebase";
import { cloudState } from "../lib/cloud/api";
import { update as updateLocalDb } from "../lib/db";
import { startCloudSync, stopCloudSync } from "../lib/cloud/sync";
import type { UserProfile } from "../types";

interface AuthState {
  status: "loading" | "ready";
  user: UserProfile | null;
  privateKey: CryptoKey | null;
  signingKey: CryptoKey | null;
  busy: boolean;
  error: string | null;
  emailVerified: boolean;
  verificationBusy: boolean;
  verificationNote: string | null;
  init: () => void;
  register: (input: { email: string; username: string; password: string }) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  unlock: (password: string) => Promise<{ ok: boolean; error?: string }>;
  lock: () => void;
  logout: () => void;
  setUser: (user: UserProfile) => void;
  clearError: () => void;
  sendVerificationEmail: () => Promise<void>;
  checkVerification: () => Promise<boolean>;
}

async function recoverSessionFromCloud(): Promise<UserProfile | null> {
  if (!cloudEnabled) return null;
  try {
    const uid = currentCloudUid();
    if (!uid) return null;
    const token = await getIdToken();
    if (!token) return null;
    const remote = await cloudState();
    const remoteUser = remote.users.find((item) => item.uid === uid);
    if (!remoteUser) return null;
    const profile: UserProfile = {
      uid: remoteUser.uid,
      username: remoteUser.username,
      usernameLower: remoteUser.usernameLower,
      email: remoteUser.email,
      avatarEmoji: remoteUser.avatarEmoji,
      avatarBg: remoteUser.avatarBg,
      bio: remoteUser.bio,
      status: remoteUser.status,
      role: remoteUser.role,
      accountVisibility: (remoteUser.accountVisibility as "private" | "public") ?? "private",
      createdAt: remoteUser.createdAt,
      lastSeenAt: remoteUser.lastSeenAt,
    };
    updateLocalDb((draft) => {
      const existing = draft.users[uid];
      draft.users[uid] = {
        profile,
        publicKey: remoteUser.publicKey ?? existing?.publicKey ?? ({ kty: "EC" } as JsonWebKey),
        signingPublicKey: remoteUser.signingPublicKey ?? existing?.signingPublicKey ?? null,
        passwordHash: existing?.passwordHash ?? "",
        passwordSalt: existing?.passwordSalt ?? "",
        passwordIterations: existing?.passwordIterations,
        keyVault: remoteUser.keyVault ?? existing?.keyVault ?? null,
      };
      draft.usernames[profile.usernameLower] = uid;
      draft.sessionUid = uid;
    });
    if (remoteUser.keyVault) {
      try {
        const { loadVault, saveVault } = await import("../lib/vaultStore");
        const existingVault = await loadVault(uid);
        if (!existingVault) await saveVault(uid, JSON.parse(remoteUser.keyVault as string));
      } catch {
      }
    }
    return profile;
  } catch {
    return null;
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: "loading",
  user: null,
  privateKey: null,
  signingKey: null,
  busy: false,
  error: null,
  emailVerified: true,
  verificationBusy: false,
  verificationNote: null,

  init: () => {
    void (async () => {
      let user = restoreSession();
      if (!user && cloudEnabled) {
        user = await recoverSessionFromCloud();
      }
      set({ user, status: "ready" });
      if (user) {
        startPresence();
        if (cloudEnabled) {
          void startCloudSync(user.uid);
          void get().checkVerification();
        }
      }
    })();
  },

  register: async (input) => {
    set({ busy: true, error: null });
    let cloudOpened = false;
    try {
      let uid: string | undefined;
      if (cloudEnabled) {
        const cloud = await firebaseSignUp(input.email.trim().toLowerCase(), input.password);
        uid = cloud.uid;
        cloudOpened = true;
      }
      const { profile, privateKey, signingKey } = await registerUser(input, { uid });
      set({
        user: profile,
        privateKey,
        signingKey,
        status: "ready",
        busy: false,
        emailVerified: !cloudEnabled,
      });
      startPresence();
      if (cloudEnabled) {
        void startCloudSync(profile.uid);
        try {
          await firebaseSendVerificationEmail();
          set({ verificationNote: "Doğrulama bağlantısı e-posta adresinize gönderildi." });
        } catch {
          set({ verificationNote: "Doğrulama e-postası gönderilemedi. Ayarlardan tekrar deneyin." });
        }
      }
    } catch (error) {
      if (cloudOpened) await firebaseDeleteAccount();
      else if (cloudEnabled) clearCloudSession();
      set({ busy: false, error: toTurkishError(error) });
      throw error;
    }
  },

  login: async (email, password) => {
    set({ busy: true, error: null });
    const normalized = email.trim().toLowerCase();
    try {
      const { profile, privateKey, signingKey } = await loginUser(normalized, password);
      set({ user: profile, privateKey, signingKey, status: "ready", busy: false });
      startPresence();
      if (cloudEnabled) {
        try {
          await firebaseSignIn(normalized, password);
          void startCloudSync(profile.uid);
          try {
            const remote = await cloudState();
            const remoteUser = remote.users.find((item) => item.uid === profile.uid);
            if (remoteUser && remoteUser.role === "admin" && profile.role !== "admin") {
              set((state) => ({
                user: state.user ? { ...state.user, role: "admin" } : state.user,
              }));
            }
          } catch {
          }
          const verified = await get().checkVerification();
          if (profile.role !== "admin" && (get().user?.role ?? profile.role) !== "admin" && !verified) {
            clearCloudSession();
            logoutUser();
            set({ user: null, privateKey: null, signingKey: null, busy: false, error: "E-posta doğrulanmadı. Doğrulama bağlantısına tıklayın." });
            throw new AppError("E-posta doğrulanmadı. Doğrulama bağlantısına tıklayın.");
          }
        } catch (cloudError) {
          if (cloudError instanceof AppError && cloudError.message.includes("doğrulanmadı")) throw cloudError;
        }
      }
    } catch (error) {
      if (cloudEnabled) {
        let cloudError: unknown = null;
        try {
          const cloud = await firebaseSignIn(normalized, password);
          const remote = await cloudState();
          const remoteUser = remote.users.find((item) => item.uid === cloud.uid);
          if (remoteUser) {
            const profile: UserProfile = {
              uid: remoteUser.uid,
              username: remoteUser.username,
              usernameLower: remoteUser.usernameLower,
              email: remoteUser.email,
              avatarEmoji: remoteUser.avatarEmoji,
              avatarBg: remoteUser.avatarBg,
              bio: remoteUser.bio,
              status: remoteUser.status,
              role: remoteUser.role,
              accountVisibility: (remoteUser.accountVisibility as "private" | "public") ?? "private",
              createdAt: remoteUser.createdAt,
              lastSeenAt: remoteUser.lastSeenAt,
            };
            const verified = await firebaseEmailVerified().catch(() => true);
            if (profile.role !== "admin" && !verified) {
              clearCloudSession();
              set({ busy: false, error: "E-posta doğrulanmadı. Doğrulama bağlantısına tıklayın." });
              throw new AppError("E-posta doğrulanmadı. Doğrulama bağlantısına tıklayın.");
            }
            updateLocalDb((draft) => {
              draft.users[profile.uid] = {
                profile,
                publicKey: remoteUser.publicKey ?? (draft.users[profile.uid]?.publicKey ?? { kty: "EC" }),
                signingPublicKey:
                  remoteUser.signingPublicKey ?? (draft.users[profile.uid]?.signingPublicKey ?? null),
                passwordHash: draft.users[profile.uid]?.passwordHash ?? "",
                passwordSalt: draft.users[profile.uid]?.passwordSalt ?? "",
                passwordIterations: draft.users[profile.uid]?.passwordIterations,
                keyVault: remoteUser.keyVault ?? draft.users[profile.uid]?.keyVault ?? null,
              };
              draft.usernames[profile.usernameLower] = profile.uid;
              draft.sessionUid = profile.uid;
            });
            set({
              user: profile,
              privateKey: null,
              signingKey: null,
              status: "ready",
              busy: false,
              emailVerified: profile.role === "admin" ? true : verified,
            });
            startPresence();
            void startCloudSync(profile.uid);
            void get().checkVerification();
            return;
          }
        } catch (caught) {
          cloudError = caught;
        }
        if (cloudError) {
          set({ busy: false, error: toTurkishError(cloudError) });
          throw cloudError;
        }
      }
      set({ busy: false, error: toTurkishError(error) });
      throw error;
    }
  },

  unlock: async (password) => {
    const user = get().user;
    if (!user) return { ok: false, error: "Oturum yok." };
    const vault = await loadVault(user.uid).catch(() => null);
    if (vault) {
      try {
        const { privateKey, signingKey } = await unlockPrivateKey(user.uid, password);
        set({ privateKey, signingKey, error: null });
        return { ok: true };
      } catch {
        return { ok: false, error: "Parola yanlış." };
      }
    }
    if (!cloudEnabled) {
      return { ok: false, error: "Bu cihazda anahtar bulunamadı." };
    }
    try {
      await firebaseSignIn(user.email, password);
      const remote = await cloudState();
      const remoteUser = remote.users.find((item) => item.uid === user.uid);
      if (remoteUser?.keyVault) {
        const restoredVault = JSON.parse(remoteUser.keyVault) as { salt: string; iv: string; ciphertext: string; iterations: number };
        await saveVault(user.uid, restoredVault);
        const keys = await unlockPrivateKey(user.uid, password);
        set({ privateKey: keys.privateKey, signingKey: keys.signingKey, error: null });
        updateLocalDb((draft) => {
          const record = draft.users[user.uid];
          if (record) record.keyVault = remoteUser.keyVault ?? record.keyVault;
          draft.sessionUid = user.uid;
        });
        return { ok: true };
      }
    } catch {
    }
    try {
      await firebaseSignIn(user.email, password);
    } catch {
      return { ok: false, error: "Parola yanlış." };
    }
    try {
      const pair = await generateIdentityKeyPair();
      const signingPair = await generateSigningKeyPair();
      const publicKey = await exportPublicKey(pair);
      const signingPublicKey = await exportSigningPublicKey(signingPair);
      const newVault = await createIdentityVault(
        { ecdh: await exportPrivateKey(pair), ecdsa: await exportSigningPrivateKey(signingPair) },
        password,
      );
      await saveVault(user.uid, newVault);
      updateLocalDb((draft) => {
        const record = draft.users[user.uid];
        if (record) {
          record.publicKey = publicKey;
          record.signingPublicKey = signingPublicKey;
          record.keyVault = JSON.stringify(newVault);
        } else {
          draft.users[user.uid] = {
            profile: user,
            publicKey,
            signingPublicKey,
            passwordHash: "",
            passwordSalt: "",
          };
        }
        draft.sessionUid = user.uid;
      });
      set({ privateKey: pair.privateKey, signingKey: signingPair.privateKey, error: null });
      useUiStore.getState().push({
        title: "Yeni anahtar oluşturuldu",
        message: "Bu cihaz için yeni mesaj anahtarı üretildi. Eski mesajlar bu cihazda okunamayabilir.",
      });
      void startCloudSync(user.uid);
      return { ok: true };
    } catch {
      return { ok: false, error: "Anahtar oluşturulamadı." };
    }
  },

  lock: () => set({ privateKey: null, signingKey: null }),

  logout: () => {
    stopPresence();
    stopCloudSync();
    clearCloudSession();
    logoutUser();
    set({
      user: null,
      privateKey: null,
      signingKey: null,
      emailVerified: true,
      verificationNote: null,
    });
  },

  setUser: (user) => set({ user }),
  clearError: () => set({ error: null }),

  sendVerificationEmail: async () => {
    if (!cloudEnabled) return;
    set({ verificationBusy: true, verificationNote: null });
    try {
      await firebaseSendVerificationEmail();
      set({ verificationBusy: false, verificationNote: "Doğrulama bağlantısı gönderildi." });
    } catch (error) {
      set({ verificationBusy: false, verificationNote: toTurkishError(error) });
    }
  },

  checkVerification: async () => {
    if (!cloudEnabled) {
      set({ emailVerified: true });
      return true;
    }
    try {
      const verified = await firebaseEmailVerified();
      set({ emailVerified: verified });
      return verified;
    } catch {
      return get().emailVerified;
    }
  },
}));

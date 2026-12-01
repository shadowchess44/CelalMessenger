import { create } from 'zustand';
import type { User } from 'firebase/auth';
import type { KeyPairSet, ConversationKeys } from './crypto';
import { getStoredPalette, type PaletteKey } from './theme';

/**
 * users/{uid} dokümanının istemcide okunan şekli.
 * Özel anahtar ASLA bu şemada yoktur — yalnızca public veriler.
 */
export interface UserProfile {
  displayName: string;
  displayNameLower: string;
  email: string;
  salt: string;
  publicKeyX25519: string;
  publicKeyEd25519: string;
  check: { ct: string; nonce: string };
}

interface CelalMesengerState {
  /** Firebase Auth kullanıcısı (null = giriş yok) */
  user: User | null;
  /** Seçili renk paleti ('auto' = sistem/Mantine varsayılanı) */
  palette: PaletteKey;
  /**
   * Şifreden türetilen deterministik keypair — SADECE bellekte (Zustand).
   * sessionStorage / localStorage'a ASLA yazılmaz.
   */
  keypair: KeyPairSet | null;
  /** onAuthStateChanged'in ilk yanıtı gelene kadar true */
  authLoading: boolean;
  /**
   * Sohbet bazlı oturum anahtarları cache'i (bellek, disk değil).
   * Sohbet açılırken BİR KEZ türetilir, convId ile saklanır.
   */
  conversationKeys: Record<string, ConversationKeys>;

  setUser: (user: User | null) => void;
  setPalette: (palette: PaletteKey) => void;
  setKeypair: (keypair: KeyPairSet | null) => void;
  setAuthLoading: (loading: boolean) => void;
  cacheConversationKeys: (convId: string, keys: ConversationKeys) => void;
  dropConversationKeys: (convId: string) => void;
  /** Şifre değiştirme sonrası tüm sohbet anahtarı cache'ini boşaltır. */
  clearConversationKeys: () => void;
  reset: () => void;
}

export const useStore = create<CelalMesengerState>((set) => ({
  user: null,
  palette: getStoredPalette(),
  keypair: null,
  authLoading: true,
  conversationKeys: {},

  setUser: (user) => set({ user }),
  setPalette: (palette) => set({ palette }),
  setKeypair: (keypair) => set({ keypair }),
  setAuthLoading: (authLoading) => set({ authLoading }),

  cacheConversationKeys: (convId, keys) =>
    set((state) => ({
      conversationKeys: { ...state.conversationKeys, [convId]: keys },
    })),

  dropConversationKeys: (convId) =>
    set((state) => {
      const next = { ...state.conversationKeys };
      delete next[convId];
      return { conversationKeys: next };
    }),

  clearConversationKeys: () => set({ conversationKeys: {} }),

  /** Çıkışta tüm bellek içi kripto materyalini ve oturumu temizler. */
  reset: () =>
    set({ user: null, keypair: null, authLoading: false, conversationKeys: {} }),
}));

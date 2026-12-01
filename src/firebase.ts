import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  setPersistence,
  type User,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

/**
 * import.meta.env'den zorunlu bir VITE_ değişkenini okur.
 * Eksikse anlaşılır bir Türkçe hata fırlatır (.env unutulmuşsa).
 */
function requireEnv(name: keyof ImportMetaEnv): string {
  const value = import.meta.env[name];
  if (!value) {
    throw new Error(
      `${name} tanımlı değil. Proje kök dizinindeki .env dosyasını .env.example'a göre doldur.`
    );
  }
  return value;
}

export const firebaseConfig = {
  apiKey: requireEnv('VITE_FIREBASE_API_KEY'),
  authDomain: requireEnv('VITE_FIREBASE_AUTH_DOMAIN'),
  projectId: requireEnv('VITE_FIREBASE_PROJECT_ID'),
  storageBucket: requireEnv('VITE_FIREBASE_STORAGE_BUCKET'),
  messagingSenderId: requireEnv('VITE_FIREBASE_MESSAGING_SENDER_ID'),
  appId: requireEnv('VITE_FIREBASE_APP_ID'),
};

export const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);

// Oturum kalıcılığı: IndexedDB (browserLocalPersistence).
// Sekme kapanıp açılsa bile kullanıcı oturumu hatırlanır (Re-auth akışı buna dayanır).
void setPersistence(auth, browserLocalPersistence).catch((err: unknown) => {
  console.error('Auth persistence ayarlanamadı:', err);
});

/** Firebase hata kodları → Türkçe mesajlar */
const FIREBASE_ERROR_TR: Record<string, string> = {
  'auth/email-already-in-use': 'Bu e-posta zaten kayıtlı',
  'auth/weak-password': 'Şifre en az 8 karakter olmalı',
  'auth/wrong-password': 'E-posta veya şifre hatalı',
  'auth/invalid-credential': 'E-posta veya şifre hatalı',
  'auth/user-not-found': 'E-posta veya şifre hatalı',
  'auth/invalid-email': 'Geçerli bir e-posta gir',
  'auth/too-many-requests': 'Çok fazla deneme, biraz bekle',
  'auth/network-request-failed': 'Bağlantı hatası, tekrar dene',
  'permission-denied': 'Yetki hatası',
  'unavailable': 'Bağlantı hatası, tekrar dene',
};

/**
 * Bilinmeyen bir yakalanan hatayı Türkçe ve kullanıcıya uygun bir mesaja çevirir.
 * Firebase hataları { code: string } taşır; bilinen kodlar map'ten çevrilir.
 */
export function getFirebaseErrorMessage(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && FIREBASE_ERROR_TR[code]) {
      return FIREBASE_ERROR_TR[code];
    }
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Beklenmeyen bir hata oluştu';
}

/** Gerekli olan tip içe aktarımı: onAuthStateChanged imzalarında kullanılır. */
export type AuthUser = User;

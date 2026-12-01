/**
 * CelalMesenger — E2EE anahtar rotasyonu (tek yardımcı, iki kullanım yeri).
 *
 * Kullanım 1: Ayarlar → Şifre değiştirme (kullanıcı eski şifresini biliyor).
 * Kullanım 2: Giriş kurtarma — Firebase şifre sıfırlama postasından sonra
 *   yeni şifreyle giriş yapan kullanıcının self-check'i EŞLEŞMEZ (anahtarlar
 *   eski şifreden türetilmişti). Bu durumda tek yol: yeni şifreyle YENİ
 *   keypair üretmek (geçmiş mesajlar kurtarılamaz — bilinçli E2EE kısıtı).
 *
 * Güvenlik kuralları (firestore.rules) bu dörtlü güncellemeye yalnızca
 * hepsinin BİRLİKTE değişmesi koşuluyla izin verir.
 */
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from './firebase';
import {
  bytesToBase64,
  createSelfCheck,
  deriveKeyPair,
  generateSalt,
  type KeyPairSet,
} from './crypto';

/**
 * Kullanıcının anahtar çiftini VERİLEN şifreyle yeniden üretir ve yazar.
 * Döndürdüğü keypair'i çağıran belleğe (Zustand) alır.
 */
export async function rotateKeysForPassword(
  user: User,
  newPassword: string
): Promise<KeyPairSet> {
  const snap = await getDoc(doc(db, 'users', user.uid));
  if (!snap.exists()) {
    throw new Error('Kullanıcı profili bulunamadı.');
  }
  const salt = generateSalt();
  const keypair = await deriveKeyPair(newPassword, salt);
  const check = await createSelfCheck(keypair);
  await updateDoc(doc(db, 'users', user.uid), {
    salt,
    publicKeyX25519: bytesToBase64(keypair.x25519.publicKey),
    publicKeyEd25519: bytesToBase64(keypair.ed25519.publicKey),
    check,
  });
  return keypair;
}

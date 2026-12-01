/**
 * CelalMesenger — TÜM şifreleme işlemlerinin TEK dosyası.
 *
 * Kurallar (istemci tarafı E2EE sözleşmesi):
 *  - Nonce SADECE sodium.randombytes_buf ile üretilir.
 *  - Private key ASLA localStorage / sessionStorage'a yazılmaz (yalnızca bellek / Zustand).
 *  - Şifre ASLA sunucuya gönderilmez (yalnızca Argon2id ile seed türetmede kullanılır).
 *  - Her kripto çağrısından önce await sodium.ready garanti edilir
 *    (uygulama açılışında main.tsx bir kez bekler; async fonksiyonlar ayrıca bekler).
 *
 * Katmanlar:
 *  - Şifre → Argon2id (crypto_pwhash) → 32 baytlık deterministik seed
 *  - Seed → X25519 keypair (crypto_kx_seed_keypair, şifreleme) + Ed25519 keypair (crypto_sign_seed_keypair, imzalama)
 *  - 1-1 sohbet → crypto_kx oturum anahtarları (client/server rolleriyle çift yönlü tx/rx)
 *  - Mesaj → XChaCha20-Poly1305 (crypto_aead_xchacha20poly1305_ietf)
 *  - Bütünlük → Ed25519 detached imza (nonce || ct üzerinden)
 *  - IndexedDB local geçmişi → x25519.privateKey'den türetilen ayrı bir local anahtar
 */
import sodium from 'libsodium-wrappers-sumo';

/** Self-check şifre çözme doğrulamasında kullanılan sabit düz metin. */
export const CHECK_PLAINTEXT = 'celalmesenger-check-v1';

/** Argon2id parametreleri: opslimit 3, memlimit 64 MB. */
const ARGON2_OPSLIMIT = 3;
const ARGON2_MEMLIMIT = 67108864;

/** Local geçmiş anahtarı türetmede kullanılan sabit etki alanı dizisi. */
const LOCAL_KEY_DOMAIN = 'CelalMesenger-local-v1';

/** X25519 (şifreleme) anahtar çifti. */
export interface X25519KeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

/** Ed25519 (imzalama) anahtar çifti. */
export interface Ed25519KeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

/** Şifre + salt'tan türetilen deterministik anahtar seti. */
export interface KeyPairSet {
  x25519: X25519KeyPair;
  ed25519: Ed25519KeyPair;
}

/** Bir sohbet için türetilen çift yönlü oturum anahtarları (her biri 32 bayt). */
export interface ConversationKeys {
  txKey: Uint8Array;
  rxKey: Uint8Array;
}

/** Kullanıcının crypto_kx rolü: conversations.members[0] = 'client', members[1] = 'server'. */
export type KxRole = 'client' | 'server';

/** users/{uid}.check alanına yazılan self-check blob'u. */
export interface SelfCheck {
  ct: string;
  nonce: string;
}

/** Şifrelenmiş mesaj parçası (base64). */
export interface EncryptedMessage {
  ct: string;
  nonce: string;
}

/**
 * libsodium'un farklı sürümleri kx oturum anahtarlarını
 * { sharedTx, sharedRx } ya da { tx, rx } olarak adlandırabilir.
 * Her iki adlandırmayı da kapsayan, `any` KULLANMADAN tanımlanmış iç tip.
 */
interface RawSessionKeys {
  sharedTx?: Uint8Array;
  sharedRx?: Uint8Array;
  tx?: Uint8Array;
  rx?: Uint8Array;
}

/* ------------------------------------------------------------------ */
/* Yardımcılar (bytesToBase64 / base64ToBytes / utf8 / hex)            */
/* ------------------------------------------------------------------ */

/** Uint8Array → base64 metni. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/** base64 metni → Uint8Array. Geçersiz girdide exception fırlatır. */
export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** UTF-8 metin → Uint8Array. */
export function utf8ToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** Uint8Array → UTF-8 metin. */
export function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** Uint8Array → hex (küçük harf, çift basamak). */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/** hex (32 karakter = 16 bayt) → Uint8Array. */
export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new Error('Geçersiz hex dizisi: uzunluk tek sayı.');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) {
      throw new Error('Geçersiz hex dizisi: hexadecimal olmayan karakter.');
    }
    out[i] = byte;
  }
  return out;
}

/** İki bayt dizisini birleştirir (a || b). */
export function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/* ------------------------------------------------------------------ */
/* Kurulum ve anahtar türetme                                          */
/* ------------------------------------------------------------------ */

/**
 * libsodium'u hazırlar (WASM derleme). Uygulama açılışında main.tsx
 * içinde BİR KEZ beklenir; tüm async kripto fonksiyonları ayrıca bekler.
 */
export async function initCrypto(): Promise<void> {
  await sodium.ready;
}

/**
 * Kayıtta bir kez üretilen 16 baytlık rastgele salt → hex (32 karakter).
 * Salt gizli değildir; Firestore'da users/{uid}.salt olarak saklanır.
 */
export function generateSalt(): string {
  return bytesToHex(sodium.randombytes_buf(16));
}

/**
 * Şifre + salt'tan DETERMİNİSTİK keypair türetir (aynı şifre + salt = aynı anahtarlar).
 *
 *  a) crypto_pwhash ile 32 baytlık seed (Argon2id, ALG_ARGON2ID13,
 *     memlimit = 67108864, opslimit = 3)
 *  b) crypto_kx_seed_keypair(seed) → X25519 keypair (şifreleme)
 *  c) crypto_sign_seed_keypair(seed) → Ed25519 keypair (imzalama)
 *
 * Şifre bu fonksiyondan ASLA dışarı çıkmaz ve sunucuya gönderilmez.
 */
export async function deriveKeyPair(
  password: string,
  salt: string
): Promise<KeyPairSet> {
  await sodium.ready;
  const saltBytes = hexToBytes(salt);
  if (saltBytes.length !== 16) {
    throw new Error('Salt 16 bayt (32 hex karakter) olmalı.');
  }
  const seed = sodium.crypto_pwhash(
    32,
    password,
    saltBytes,
    ARGON2_OPSLIMIT,
    ARGON2_MEMLIMIT,
    sodium.crypto_pwhash_ALG_ARGON2ID13
  );
  const x25519 = sodium.crypto_kx_seed_keypair(seed);
  const ed25519 = sodium.crypto_sign_seed_keypair(seed);
  return {
    x25519: {
      publicKey: x25519.publicKey,
      privateKey: x25519.privateKey,
    },
    ed25519: {
      publicKey: ed25519.publicKey,
      privateKey: ed25519.privateKey,
    },
  };
}

/**
 * 1-1 sohbete özel çift yönlü oturum anahtarlarını türetir.
 *
 * ROL KURALI (kritik): conversations.members[0] = sohbeti KURAN = 'client',
 * members[1] = 'server'. İki taraf farklı rol kullanır, böylece:
 *   client.txKey === server.rxKey  ve  client.rxKey === server.txKey
 * Sonuç her iki tarafta aynı gizli anahtar setidir.
 *
 * Sohbet açılırken BİR KEZ türetilir ve Zustand'da convId ile cache'lenir
 * (yalnızca bellek; diskte ASLA saklanmaz).
 */
export async function deriveConversationKeys(
  myKeyPair: X25519KeyPair,
  theirX25519Pub: Uint8Array,
  myRole: KxRole
): Promise<ConversationKeys> {
  await sodium.ready;
  const raw = (
    myRole === 'client'
      ? sodium.crypto_kx_client_session_keys(
          myKeyPair.publicKey,
          myKeyPair.privateKey,
          theirX25519Pub
        )
      : sodium.crypto_kx_server_session_keys(
          myKeyPair.publicKey,
          myKeyPair.privateKey,
          theirX25519Pub
        )
  ) as unknown as RawSessionKeys;
  const txKey = raw.sharedTx ?? raw.tx;
  const rxKey = raw.sharedRx ?? raw.rx;
  if (!txKey || !rxKey) {
    throw new Error('Oturum anahtarları türetilemedi.');
  }
  return { txKey, rxKey };
}

/* ------------------------------------------------------------------ */
/* Mesaj şifreleme (XChaCha20-Poly1305)                                */
/* ------------------------------------------------------------------ */

/**
 * Düz metni txKey ile şifreler:
 *  key = crypto_generichash(32, txKey)
 *  secretNonce = null, nonce = randombytes_buf(24)
 * Sonuç: { ct: base64, nonce: base64 } — Firestore'a bu haliyle yazılır.
 */
export async function encryptMessage(
  plaintext: string,
  txKey: Uint8Array
): Promise<EncryptedMessage> {
  await sodium.ready;
  const key = sodium.crypto_generichash(32, txKey, null);
  const nonce = sodium.randombytes_buf(
    sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES
  );
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    utf8ToBytes(plaintext),
    null,
    null,
    nonce,
    key
  );
  return { ct: bytesToBase64(ct), nonce: bytesToBase64(nonce) };
}

/**
 * Şifreli mesajı çözer. `key` HAM anahtar materyalidir:
 *  - KENDİ mesajımı çözerken txKey'den türetilen key,
 *  - karşı tarafın mesajını çözerken rxKey'den türetilen key kullanılır.
 * Herhangi bir hata durumunda (exception patlatmadan) null döndürür.
 */
export async function decryptMessage(
  ctB64: string,
  nonceB64: string,
  key: Uint8Array
): Promise<string | null> {
  await sodium.ready;
  try {
    const derived = sodium.crypto_generichash(32, key, null);
    const plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      base64ToBytes(ctB64),
      null,
      base64ToBytes(nonceB64),
      derived
    );
    return bytesToUtf8(plaintext);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* İmzalama (Ed25519, detached)                                        */
/* ------------------------------------------------------------------ */

/**
 * Veriyi Ed25519 özel anahtarıyla detached imzalar.
 * İMZALANAN VERİ: nonce baytları || ct baytları (çarıran birleştirir).
 */
export function signMessage(
  dataBytes: Uint8Array,
  ed25519Priv: Uint8Array
): Uint8Array {
  return sodium.crypto_sign_detached(dataBytes, ed25519Priv);
}

/**
 * İmzayı doğrular. libsodium.js sürümleri arasında davranış farkı vardır:
 * 0.8.x kurcalanmış imzada `false` döndürür (exception ATMAYABİLİR), eski
 * sürümler exception fırlatır. Her iki durumda da sonuç doğru boolean'dır.
 * Doğrulama decrypt'ten ÖNCE yapılır (mesaj kullanıcıya gösterilmeden).
 */
export function verifyMessage(
  dataBytes: Uint8Array,
  sig: Uint8Array,
  ed25519Pub: Uint8Array
): boolean {
  try {
    const result = sodium.crypto_sign_verify_detached(
      sig,
      dataBytes,
      ed25519Pub
    ) as unknown as boolean | number | undefined;
    if (result === undefined) return false; // tanımsız dönüş ASLA 'geçti' sayılmaz
    if (typeof result === 'number') return result === 0; // C kuralı: 0 = başarı
    return result === true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Self-check (re-auth şifre doğrulaması)                              */
/* ------------------------------------------------------------------ */

/**
 * CHECK_PLAINTEXT sabitini KENDİ public key'ine şifreler
 * (theirPub = kendi pub, myRole = 'client').
 * Kayıtta users/{uid}.check = { ct, nonce } olarak yazılır.
 */
export async function createSelfCheck(keypair: KeyPairSet): Promise<SelfCheck> {
  const keys = await deriveConversationKeys(
    keypair.x25519,
    keypair.x25519.publicKey,
    'client'
  );
  return encryptMessage(CHECK_PLAINTEXT, keys.txKey);
}

/**
 * Self-check blob'unu çözer ve sabitle karşılaştırır.
 * Yanlış şifre → yanlış keypair → decrypt null → false.
 * Re-auth'ta şifre doğrulaması için kullanılır.
 */
export async function verifySelfCheck(
  keypair: KeyPairSet,
  check: SelfCheck
): Promise<boolean> {
  const keys = await deriveConversationKeys(
    keypair.x25519,
    keypair.x25519.publicKey,
    'client'
  );
  const plaintext = await decryptMessage(check.ct, check.nonce, keys.txKey);
  return plaintext === CHECK_PLAINTEXT;
}

/* ------------------------------------------------------------------ */
/* Local geçmiş şifreleme anahtarı                                     */
/* ------------------------------------------------------------------ */

/**
 * IndexedDB'deki şifreli local geçmişi için ayrı bir anahtar türetir:
 *   crypto_generichash(32, x25519.privateKey || utf8("CelalMesenger-local-v1"))
 * Private key'in kendisi ASLA diske yazılmaz; yalnızca türetilen 32 baytlık
 * anahtar şifreleme amacıyla kullanılır (XChaCha, localStore.ts içinde).
 */
export async function getLocalEncryptionKey(
  keypair: KeyPairSet
): Promise<Uint8Array> {
  await sodium.ready;
  const material = concatBytes(
    keypair.x25519.privateKey,
    utf8ToBytes(LOCAL_KEY_DOMAIN)
  );
  return sodium.crypto_generichash(32, material, null);
}


/* ------------------------------------------------------------------ */
/* Güvenlik numarası (fingerprint) — MITM koruması                    */
/* ------------------------------------------------------------------ */

/**
 * İki tarafın X25519 public key'lerinden sohbete özel güvenlik numarası üretir.
 *   hash = crypto_generichash(32, min(pubA,pubB) || max(pubA,pubB))
 * Anahtarlar sıralandığı için iki tarafta DA BİREBİR AYNI sayı üretilir.
 * Çıktı: 5'erli gruplara ayrılmış 64 hex karakter (örn. "a1b2c c3d4e ...").
 *
 * Kullanım: iki taraf (farklı kanaldan — sesli arama, yüz yüze) bu numarayı
 * karşılaştırır. Eşleşiyorsa araya giren (MITM) yok demektir. Public key'ler
 * Firestore'dan geldiği için sunucu teorik olarak anahtar takası yapabilir;
 * bu karşılaştırma onu pratik olarak imkânsız kılar.
 */
export async function conversationFingerprint(
  pubA: Uint8Array,
  pubB: Uint8Array
): Promise<string> {
  await sodium.ready;
  const hexA = bytesToHex(pubA);
  const hexB = bytesToHex(pubB);
  const first = hexA <= hexB ? pubA : pubB;
  const second = hexA <= hexB ? pubB : pubA;
  const hash = sodium.crypto_generichash(32, concatBytes(first, second), null);
  return bytesToHex(hash).replace(/(.{5})/g, '$1 ').trim();
}

/* ------------------------------------------------------------------ */
/* Self-test bloğu                                                     */
/* ------------------------------------------------------------------ */

/**
 * Kripto katmanının bütünlüğünü doğrulayan konsol tabanlı self-test:
 *   1) encrypt→decrypt round-trip
 *   2) yanlış anahtar → null
 *   3) iki encrypt'te nonce farklı
 *   4) sign→verify
 *   5) kurcalanmış imza → false
 *   6) kurcalanmış ct → null
 * Login sayfasındaki gizli "Sistem testi" butonuyla tetiklenir.
 */
export async function runSelfTests(): Promise<{
  passed: number;
  failed: number;
}> {
  await initCrypto();
  let passed = 0;
  let failed = 0;
  const check = (name: string, ok: boolean): void => {
    if (ok) {
      passed++;
      console.log(`[CelalMesenger] ✓ ${name}`);
    } else {
      failed++;
      console.error(`[CelalMesenger] ✗ ${name}`);
    }
  };

  try {
    const salt = generateSalt();
    const keypair = await deriveKeyPair('test-sifre-1234', salt);
    const keys = await deriveConversationKeys(
      keypair.x25519,
      keypair.x25519.publicKey,
      'client'
    );

    // 1) encrypt → decrypt round-trip (kendi mesajım senaryosu: txKey ile)
    const plaintext = 'merhaba dünya 🌍';
    const e1 = await encryptMessage(plaintext, keys.txKey);
    const d1 = await decryptMessage(e1.ct, e1.nonce, keys.txKey);
    check('encrypt→decrypt round-trip', d1 === plaintext);

    // 2) yanlış anahtar → null (rxKey farklı bir anahtar)
    const d2 = await decryptMessage(e1.ct, e1.nonce, keys.rxKey);
    check('yanlış anahtar → null', d2 === null);

    // 3) iki encrypt'te nonce farklı
    const e2 = await encryptMessage(plaintext, keys.txKey);
    check('aynı mesajda iki nonce farklı', e1.nonce !== e2.nonce);

    // 4) sign → verify
    const data = utf8ToBytes('imza-testi-v1');
    const sig = signMessage(data, keypair.ed25519.privateKey);
    check(
      'sign→verify',
      verifyMessage(data, sig, keypair.ed25519.publicKey)
    );

    // 5) kurcalanmış imza → false
    const tamperedSig = new Uint8Array(sig);
    tamperedSig[0] ^= 0xff;
    check(
      'kurcalanmış imza → false',
      !verifyMessage(data, tamperedSig, keypair.ed25519.publicKey)
    );

    // 6) kurcalanmış ct → null
    const tamperedCt = base64ToBytes(e1.ct);
    tamperedCt[0] ^= 0xff;
    const d6 = await decryptMessage(
      bytesToBase64(tamperedCt),
      e1.nonce,
      keys.txKey
    );
    check('kurcalanmış ct → null', d6 === null);

    // Bonus: self-check turu (kayıt + re-auth akışı)
    const selfCheck = await createSelfCheck(keypair);
    const selfOk = await verifySelfCheck(keypair, selfCheck);
    check('self-check oluşturma + doğrulama', selfOk);
  } catch (err) {
    failed++;
    console.error('[CelalMesenger] ✗ self-test beklenmedik hata:', err);
  }

  console.log(
    `[CelalMesenger] Sistem testi tamamlandı: ${passed} başarılı, ${failed} başarısız`
  );
  return { passed, failed };
}

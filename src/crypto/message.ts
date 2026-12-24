import { ECDH_ALGORITHM, fromBase64, importIdentityPublicKey, toBase64, randomBytes } from "./keys";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface EncryptedText {
  ciphertext: string;
  iv: string;
}

export async function generateMessageKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
}

export async function exportMessageKey(key: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.exportKey("raw", key));
}

export async function importMessageKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw as BufferSource, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptText(text: string, key: CryptoKey): Promise<EncryptedText> {
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, encoder.encode(text));
  return { ciphertext: toBase64(ciphertext), iv: toBase64(iv) };
}

export async function decryptText(
  ciphertext: string,
  iv: string,
  key: CryptoKey,
): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv) as BufferSource },
    key,
    fromBase64(ciphertext) as BufferSource,
  );
  return decoder.decode(plain);
}

interface WrappedPayload {
  epk: JsonWebKey;
  iv: string;
  data: string;
}

/**
 * AES anahtarını alıcının açık anahtarıyla sarar.
 * Her sarma için geçici anahtar çifti üretilir; alıcı kendi özel anahtarıyla açar.
 */
export async function wrapKeyForRecipient(
  rawKey: Uint8Array,
  recipientPublicJwk: JsonWebKey,
): Promise<string> {
  const recipientKey = await importIdentityPublicKey(recipientPublicJwk);
  const ephemeral = await crypto.subtle.generateKey(ECDH_ALGORITHM, true, ["deriveBits"]);
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: recipientKey },
    ephemeral.privateKey,
    256,
  );
  const hkdfKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: new TextEncoder().encode("celalmessenger-wrap") },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, aesKey, rawKey as BufferSource);
  const payload: WrappedPayload = {
    epk: await crypto.subtle.exportKey("jwk", ephemeral.publicKey),
    iv: toBase64(iv),
    data: toBase64(data),
  };
  return JSON.stringify(payload);
}

/** Sarılmış AES anahtarını kendi özel anahtarıyla açar. */
export async function unwrapKeyWithPrivate(
  wrapped: string,
  privateKey: CryptoKey,
): Promise<Uint8Array> {
  const payload = JSON.parse(wrapped) as WrappedPayload;
  const ephemeralPublic = await importIdentityPublicKey(payload.epk);
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: ephemeralPublic },
    privateKey,
    256,
  );
  const hkdfKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: new TextEncoder().encode("celalmessenger-wrap") },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const raw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(payload.iv) as BufferSource },
    aesKey,
    fromBase64(payload.data) as BufferSource,
  );
  return new Uint8Array(raw);
}

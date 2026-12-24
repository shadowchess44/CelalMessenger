import type { PrivateKeyVault } from "../types";

export const ECDH_ALGORITHM: EcKeyGenParams = { name: "ECDH", namedCurve: "P-256" };
export const SIGNING_ALGORITHM: EcKeyGenParams = { name: "ECDSA", namedCurve: "P-256" };
export const SIGN_PARAMS: EcdsaParams = { name: "ECDSA", hash: "SHA-256" };
export const PBKDF2_ITERATIONS = 310_000;
export const LEGACY_PBKDF2_ITERATIONS = 150_000;

const encoder = new TextEncoder();

export function toBase64(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export async function generateIdentityKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(ECDH_ALGORITHM, true, ["deriveBits"]);
}

export async function exportPrivateKey(pair: CryptoKeyPair): Promise<JsonWebKey> {
  return crypto.subtle.exportKey("jwk", pair.privateKey);
}

export async function exportPublicKey(pair: CryptoKeyPair): Promise<JsonWebKey> {
  return crypto.subtle.exportKey("jwk", pair.publicKey);
}

export async function importIdentityPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, [
    "deriveBits",
  ]);
}

export async function importIdentityPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, []);
}

export async function generateSigningKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(SIGNING_ALGORITHM, true, ["sign", "verify"]);
}

export async function exportSigningPrivateKey(pair: CryptoKeyPair): Promise<JsonWebKey> {
  return crypto.subtle.exportKey("jwk", pair.privateKey);
}

export async function exportSigningPublicKey(pair: CryptoKeyPair): Promise<JsonWebKey> {
  return crypto.subtle.exportKey("jwk", pair.publicKey);
}

export async function importSigningPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, SIGNING_ALGORITHM, false, ["sign"]);
}

export async function importSigningPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, SIGNING_ALGORITHM, false, ["verify"]);
}

async function importPasswordKey(password: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
    "deriveKey",
  ]);
}

export async function deriveVaultKey(
  password: string,
  salt: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  const base = await importPasswordKey(password);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: fromBase64(salt) as BufferSource, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function hashPassword(
  password: string,
  salt: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<string> {
  const base = await importPasswordKey(password);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromBase64(salt) as BufferSource, iterations, hash: "SHA-256" },
    base,
    256,
  );
  return toBase64(bits);
}

export async function createKeyVault(
  privateJwk: JsonWebKey | IdentityVaultContent,
  password: string,
): Promise<PrivateKeyVault> {
  const salt = toBase64(randomBytes(16));
  const key = await deriveVaultKey(password, salt);
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    encoder.encode(JSON.stringify(privateJwk)),
  );
  return {
    salt,
    iv: toBase64(iv),
    ciphertext: toBase64(ciphertext),
    iterations: PBKDF2_ITERATIONS,
  };
}

export interface IdentityVaultContent {
  ecdh: JsonWebKey;
  ecdsa: JsonWebKey;
}

export async function createIdentityVault(
  content: IdentityVaultContent,
  password: string,
): Promise<PrivateKeyVault> {
  return createKeyVault(content, password);
}

export async function openIdentityVault(
  vault: PrivateKeyVault,
  password: string,
): Promise<{ privateKey: CryptoKey; signingKey: CryptoKey }> {
  const key = await deriveVaultKey(password, vault.salt, vault.iterations);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(vault.iv) as BufferSource },
    key,
    fromBase64(vault.ciphertext) as BufferSource,
  );
  const parsed = JSON.parse(new TextDecoder().decode(plain)) as Partial<IdentityVaultContent>;
  if (!parsed.ecdh || !parsed.ecdsa) throw new Error("Anahtar kasası eksik.");
  const privateKey = await importIdentityPrivateKey(parsed.ecdh);
  const signingKey = await importSigningPrivateKey(parsed.ecdsa);
  return { privateKey, signingKey };
}

export async function openKeyVault(vault: PrivateKeyVault, password: string): Promise<CryptoKey> {
  const key = await deriveVaultKey(password, vault.salt, vault.iterations);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(vault.iv) as BufferSource },
    key,
    fromBase64(vault.ciphertext) as BufferSource,
  );
  const jwk = JSON.parse(new TextDecoder().decode(plain)) as JsonWebKey;
  return importIdentityPrivateKey(jwk);
}

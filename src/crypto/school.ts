import {
  createKeyVault,
  deriveVaultKey,
  exportPrivateKey,
  exportPublicKey,
  fromBase64,
  generateIdentityKeyPair,
  toBase64,
} from "./keys";

export interface SchoolKeyFile {
  type: "celalmessenger-school-key";
  version: 1;
  createdAt: string;
  publicKey: JsonWebKey;
  salt: string;
  iv: string;
  ciphertext: string;
  iterations: number;
}

export async function createSchoolKey(
  password: string,
): Promise<{ publicKey: JsonWebKey; file: SchoolKeyFile }> {
  const pair = await generateIdentityKeyPair();
  const publicKey = await exportPublicKey(pair);
  const privateJwk = await exportPrivateKey(pair);
  const vault = await createKeyVault(privateJwk, password);
  const file: SchoolKeyFile = {
    type: "celalmessenger-school-key",
    version: 1,
    createdAt: new Date().toISOString(),
    publicKey,
    ...vault,
  };
  return { publicKey, file };
}

export async function openSchoolKeyFile(
  rawText: string,
  password: string,
): Promise<{ privateKey: CryptoKey; publicKey: JsonWebKey }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Anahtar dosyası okunamadı. Geçerli bir dosya seçin.");
  }
  const file = parsed as Partial<SchoolKeyFile>;
  if (file.type !== "celalmessenger-school-key" || !file.publicKey || !file.ciphertext) {
    throw new Error("Bu dosya bir okul anahtarı değil.");
  }

  const key = await deriveVaultKey(password, file.salt as string, file.iterations);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(file.iv as string) as BufferSource },
    key,
    fromBase64(file.ciphertext as string) as BufferSource,
  );
  const jwk = JSON.parse(new TextDecoder().decode(plain)) as JsonWebKey;
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  return { privateKey, publicKey: file.publicKey };
}

export function schoolKeyFileName(date: Date): string {
  const stamp = date.toISOString().slice(0, 10).replace(/-/g, "");
  return `celal-school-key-${stamp}.enc`;
}

export function downloadSchoolKey(file: SchoolKeyFile, fileName: string): void {
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export function keyPreview(publicKey: JsonWebKey): string {
  const x = publicKey.x ?? "";
  return toBase64(fromBase64(x)).slice(0, 12);
}

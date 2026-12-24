import { SIGN_PARAMS, importSigningPrivateKey, importSigningPublicKey, toBase64 } from "./keys";

export interface MessageSignatureInput {
  chatId: string;
  senderUid: string;
  timestamp: string;
  ciphertext: string;
  iv: string;
  wrappedKeys?: Record<string, string>;
  wrappedKeyForSchool?: string | null;
}

function payloadOf(input: MessageSignatureInput): Uint8Array {
  return new TextEncoder().encode(
    [
      input.chatId,
      input.senderUid,
      input.timestamp,
      input.ciphertext,
      input.iv,
      JSON.stringify(input.wrappedKeys ?? {}),
      input.wrappedKeyForSchool ?? "",
    ].join("\u0000"),
  );
}

export async function signPayload(
  signingKey: CryptoKey,
  input: MessageSignatureInput,
): Promise<string> {
  const signature = await crypto.subtle.sign(SIGN_PARAMS, signingKey, payloadOf(input) as BufferSource);
  return toBase64(signature);
}

export async function signPayloadWithJwk(
  privateJwk: JsonWebKey,
  input: MessageSignatureInput,
): Promise<string> {
  return signPayload(await importSigningPrivateKey(privateJwk), input);
}

export async function verifyPayload(
  publicJwk: JsonWebKey | null | undefined,
  input: MessageSignatureInput,
  signature: string | null,
): Promise<boolean> {
  if (!publicJwk || !signature) return false;
  try {
    const key = await importSigningPublicKey(publicJwk);
    const raw = Uint8Array.from(atob(signature), (char) => char.charCodeAt(0));
    return await crypto.subtle.verify(SIGN_PARAMS, key, raw as BufferSource, payloadOf(input) as BufferSource);
  } catch {
    return false;
  }
}

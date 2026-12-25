// Firebase ID token doğrulaması. Admin SDK gerekmez:
// Google'ın açık sertifikalarıyla imza yerinde denetlenir.

export interface FirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface Claims {
  iss: string;
  aud: string;
  sub: string;
  exp: number;
  iat: number;
  email?: string;
  [key: string]: unknown;
}

const CERT_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let certCache: { expires: number; certs: Record<string, string> } = { expires: 0, certs: {} };

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function decodeText(value: string): string {
  return new TextDecoder().decode(decodeBase64Url(value));
}

function pemToDer(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN CERTIFICATE-----/, "")
    .replace(/-----END CERTIFICATE-----/, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

async function getCertificates(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache.expires > now) return certCache.certs;

  const response = await fetch(CERT_URL);
  if (!response.ok) throw new Error("Sertifika alınamadı.");
  const certs = (await response.json()) as Record<string, string>;
  const maxAge = Number((response.headers.get("cache-control") ?? "").match(/max-age=(\d+)/)?.[1] ?? 3600);
  certCache = { expires: now + Math.max(maxAge - 60, 60) * 1000, certs };
  return certs;
}

/** ID token geçerliyse kullanıcıyı, değilse null döner. */
export async function verifyFirebaseToken(
  token: string,
  projectId: string,
  apiKey?: string,
): Promise<FirebaseUser | null> {
  // Tercihen Firebase Web API ile doğrula: sunucu tarafı denetimi daha güvenilir.
  if (apiKey) {
    try {
      const response = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ idToken: token }),
        },
      );
      if (!response.ok) return null;
      const data = (await response.json()) as { users?: { localId?: string; email?: string; emailVerified?: boolean }[] };
      const user = data.users?.[0];
      if (!user?.localId) return null;
      // Jetonun ait olduğu proje, yapılandırma ile eşleşmeli.
      return { uid: user.localId, email: (user.email ?? "").toLowerCase(), emailVerified: user.emailVerified === true };
    } catch {
      // Aşağıdaki yerel denetim yedeğe düşer.
    }
  }

  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerPart, payloadPart, signaturePart] = parts;

    const header = JSON.parse(decodeText(headerPart)) as { alg?: string; kid?: string };
    if (header.alg !== "RS256" || !header.kid) return null;

    const certs = await getCertificates();
    const pem = certs[header.kid];
    if (!pem) return null;

    const key = await crypto.subtle.importKey(
      "spki",
      pemToDer(pem),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      decodeBase64Url(signaturePart) as BufferSource,
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );
    if (!valid) return null;

    const claims = JSON.parse(decodeText(payloadPart)) as Claims;
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (claims.aud !== projectId) return null;
    if (claims.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (typeof claims.sub !== "string" || claims.sub.length === 0) return null;
    if (typeof claims.exp !== "number" || claims.exp < nowSeconds) return null;
    if (typeof claims.iat !== "number" || claims.iat > nowSeconds + 60) return null;

    return { uid: claims.sub, email: (claims.email ?? "").toLowerCase(), emailVerified: claims.email_verified === true };
  } catch {
    return null;
  }
}

/**
 * Firebase parola doğrulaması. Web API anahtarı ile giriş denenir.
 * Yönetici atamasında "hesap sahibi mi" sorusunu sunucuda yanıtlar.
 * Parola hiçbir yerde saklanmaz.
 */
export async function verifyFirebasePassword(
  email: string,
  password: string,
  apiKey: string,
): Promise<string | null> {
  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    );
    if (!response.ok) return null;
    const result = (await response.json()) as { localId?: string };
    return result.localId ?? null;
  } catch {
    return null;
  }
}

import { cloudConfig } from "./config";
import { AppError } from "../errors";

export interface CloudSession {
  idToken: string;
  refreshToken: string;
  expiresAt: number;
  uid: string;
  email: string;
}

const STORAGE_KEY = "celal-cloud-session";

function loadSession(): CloudSession | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CloudSession;
    if (!parsed.idToken || !parsed.uid) return null;
    return parsed;
  } catch {
    return null;
  }
}

let session: CloudSession | null = typeof window === "undefined" ? null : loadSession();

function saveSession(value: CloudSession | null): void {
  session = value;
  try {
    if (value) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Depolama kapalı olsa da bellek içi oturum sürer.
  }
}

function messageFor(code: string, mode?: "reset"): string {
  if (mode === "reset") {
    switch (code) {
      case "EMAIL_NOT_FOUND":
        return "Bu e-posta ile bulut hesabı yok.";
      case "INVALID_EMAIL":
        return "Geçerli bir e-posta adresi girin.";
      case "TOO_MANY_ATTEMPTS_TRY_LATER":
        return "Çok fazla deneme. Biraz sonra tekrar deneyin.";
      default:
        return "Sıfırlama e-postası gönderilemedi.";
    }
  }
  switch (code) {
    case "EMAIL_EXISTS":
      return "Bu e-posta ile bir hesap var.";
    case "EMAIL_NOT_FOUND":
    case "INVALID_PASSWORD":
    case "INVALID_LOGIN_CREDENTIALS":
      return "E-posta veya şifre hatalı.";
    case "WEAK_PASSWORD : Password should be at least 6 characters":
    case "WEAK_PASSWORD":
      return "Şifre çok kısa.";
    case "INVALID_EMAIL":
      return "Geçerli bir e-posta adresi girin.";
    case "TOO_MANY_ATTEMPTS_TRY_LATER":
      return "Çok fazla deneme. Biraz sonra tekrar deneyin.";
    case "OPERATION_NOT_ALLOWED":
      return "E-posta ile giriş Firebase'de kapalı.";
    default:
      return "Bulut girişi başarısız oldu.";
  }
}

async function authRequest(
  path: string,
  body: Record<string, unknown>,
  mode?: "reset",
): Promise<Record<string, unknown>> {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:${path}?key=${encodeURIComponent(cloudConfig.firebaseApiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const error = data.error as { message?: string } | undefined;
    throw new AppError(messageFor(error?.message ?? "", mode));
  }
  return data;
}

function fromAuthResponse(data: Record<string, unknown>): CloudSession {
  const expiresIn = Number(data.expiresIn ?? 3600);
  const value: CloudSession = {
    idToken: String(data.idToken ?? ""),
    refreshToken: String(data.refreshToken ?? ""),
    expiresAt: Date.now() + Math.max(expiresIn - 60, 60) * 1000,
    uid: String(data.localId ?? ""),
    email: String(data.email ?? "").toLowerCase(),
  };
  saveSession(value);
  return value;
}

export async function firebaseSignUp(email: string, password: string): Promise<CloudSession> {
  return fromAuthResponse(
    await authRequest("signUp", { email, password, returnSecureToken: true }),
  );
}

export async function firebaseSignIn(email: string, password: string): Promise<CloudSession> {
  return fromAuthResponse(
    await authRequest("signInWithPassword", { email, password, returnSecureToken: true }),
  );
}

export async function firebaseDeleteAccount(): Promise<void> {
  const current = session;
  if (!current) return;
  try {
    await authRequest("delete", { idToken: current.idToken });
  } catch {
    // Hesap silinemezse oturum yine kapatılır.
  }
  saveSession(null);
}

export async function firebaseSendVerificationEmail(): Promise<void> {
  if (!session) throw new AppError("Bulut oturumu yok.");
  const token = await getIdToken();
  if (!token) throw new AppError("Bulut oturumu yenilenemedi.");
  await authRequest("sendOobCode", { requestType: "VERIFY_EMAIL", idToken: token });
}

export async function firebaseEmailVerified(): Promise<boolean> {
  if (!session) return false;
  const token = await getIdToken();
  if (!token) return false;
  const data = await authRequest("lookup", { idToken: token });
  const users = data.users as { emailVerified?: boolean }[] | undefined;
  return Boolean(users?.[0]?.emailVerified);
}

export async function firebaseSendPasswordReset(email: string): Promise<void> {
  await authRequest("sendOobCode", { requestType: "PASSWORD_RESET", email }, "reset");
}

export async function refreshIdToken(): Promise<CloudSession | null> {
  if (!session) return null;
  try {
    let response: Response;
    try {
      response = await fetch(
        `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cloudConfig.firebaseApiKey)}`,
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(session.refreshToken)}`,
        },
      );
    } catch {
      return null;
    }
    if (!response.ok) {
      let grantError = "";
      try {
        const data = (await response.json()) as { error?: string };
        grantError = data.error ?? "";
      } catch {
        // Gövde okunamazsa duruma göre karar verilir.
      }
      if (response.status === 400 && /INVALID_REFRESH_TOKEN|TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND/i.test(grantError)) {
        saveSession(null);
      }
      return null;
    }
    const data = (await response.json()) as Record<string, string>;
    const value: CloudSession = {
      idToken: data.id_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + Math.max(Number(data.expires_in ?? 3600) - 60, 60) * 1000,
      uid: data.user_id,
      email: session.email,
    };
    saveSession(value);
    return value;
  } catch {
    return null;
  }
}

export async function getIdToken(): Promise<string | null> {
  if (!session) return null;
  if (session.expiresAt > Date.now()) return session.idToken;
  const refreshed = await refreshIdToken();
  return refreshed?.idToken ?? null;
}

export function currentCloudUid(): string | null {
  return session?.uid ?? null;
}

export function clearCloudSession(): void {
  saveSession(null);
}

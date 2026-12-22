export class AppError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppError";
  }
}

export function toTurkishError(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof Error) {
    if (error.name === "OperationError") return "Parola yanlış veya anahtar bozuk.";
    if (error.message) return error.message;
  }
  return "Bir hata oluştu. Lütfen tekrar deneyin.";
}

export function validateUsername(value: string): string | null {
  if (!/^[a-z0-9_]{3,20}$/.test(value)) {
    return "Kullanıcı adı 3-20 karakter olmalı. Sadece küçük harf, rakam ve _ kullanın.";
  }
  return null;
}

const ALLOWED_EMAIL_PROVIDERS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "ymail.com",
  "rocketmail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "zoho.com",
  "zohomail.com",
  "gmx.com",
  "gmx.net",
  "web.de",
  "yandex.com",
  "yandex.ru",
  "mail.ru",
  "inbox.ru",
  "list.ru",
  "bk.ru",
  "qq.com",
  "163.com",
  "126.com",
  "sina.com",
]);

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "10minutemail.com",
  "tempmail.com",
  "throwaway.email",
  "trashmail.com",
  "fakeinbox.com",
  "sharklasers.com",
  "yopmail.com",
  "getnada.com",
  "maildrop.cc",
  "dispostable.com",
  "temp-mail.org",
  "mohmal.com",
  "burnermail.io",
]);

export function validateEmail(value: string): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return "Geçerli bir e-posta adresi girin.";
  }
  const domain = value.split("@")[1]?.toLowerCase() ?? "";
  if (!domain) return "Geçerli bir e-posta adresi girin.";
  if (domain.endsWith(".edu") || domain.endsWith(".ac") || domain.includes(".edu.")) {
    return "Okul (.edu) e-posta adresleri kabul edilmiyor.";
  }
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return "Geçici e-posta adresleri kabul edilmiyor.";
  }
  if (!ALLOWED_EMAIL_PROVIDERS.has(domain)) {
    return "Bilinen bir e-posta sağlayıcısı kullanın (Gmail, Yahoo, Outlook, Proton vb.).";
  }
  return null;
}

const WEAK_PASSWORDS = new Set([
  "12345678910",
  "1234567890",
  "password12",
  "parola1234",
  "qwertyuiop",
  "okul123456",
]);

export function validatePassword(value: string): string | null {
  if (value.length < 10) return "Şifre en az 10 karakter olmalı.";
  if (value.length > 128) return "Şifre en fazla 128 karakter olabilir.";
  if (WEAK_PASSWORDS.has(value.toLowerCase())) return "Bu şifre çok yaygın. Başka bir şifre seçin.";
  if (/^(.)\1+$/.test(value)) return "Şifre tek karakterden oluşamaz.";
  return null;
}

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

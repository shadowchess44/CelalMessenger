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

export function validateEmail(value: string): string | null {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? null : "Geçerli bir e-posta adresi girin.";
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

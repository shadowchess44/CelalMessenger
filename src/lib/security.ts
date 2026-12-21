const ADMIN_SETUP_CODE = ((import.meta.env.VITE_ADMIN_SETUP_CODE as string | undefined) ?? "").trim();

export function adminSetupAvailable(): boolean {
  return ADMIN_SETUP_CODE.length >= 8;
}

function timingSafeEqualText(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0;
}

export function verifyAdminSetupCode(input: string): boolean {
  if (!adminSetupAvailable()) return false;
  return timingSafeEqualText(input.trim(), ADMIN_SETUP_CODE);
}

const failures = new Map<string, { count: number; blockedUntil: number }>();
const MAX_FAILURES = 5;
const BLOCK_MS = 30_000;

export function blockedSeconds(key: string): number {
  const entry = failures.get(key);
  if (!entry) return 0;
  const remaining = entry.blockedUntil - Date.now();
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

export function recordFailure(key: string): void {
  const entry = failures.get(key) ?? { count: 0, blockedUntil: 0 };
  const count = entry.count + 1;
  failures.set(key, {
    count: count >= MAX_FAILURES ? 0 : count,
    blockedUntil: count >= MAX_FAILURES ? Date.now() + BLOCK_MS : 0,
  });
}

export function clearFailures(key: string): void {
  failures.delete(key);
}

export function safeInternalPath(path: unknown): string {
  if (typeof path !== "string") return "/";
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return "/";
  return path;
}

export const MESSAGE_MAX_LENGTH = 4000;
export const BIO_MAX_LENGTH = 100;
export const GROUP_NAME_MAX_LENGTH = 40;
export const GROUP_MAX_MEMBERS = 100;
export const REPORT_REASON_MAX_LENGTH = 500;

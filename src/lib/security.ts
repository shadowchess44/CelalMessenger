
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

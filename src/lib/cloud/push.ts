import { cloudConfig } from "./config";
import { subscribePush, unsubscribePush } from "./api";

function urlBase64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window &&
    Boolean(cloudConfig.vapidPublicKey)
  );
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  const created = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  return created;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const worker = await registration();
  return worker.pushManager.getSubscription();
}

export async function refreshPushSubscription(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  try {
    const worker = await registration();
    const current = await worker.pushManager.getSubscription();
    const subscription =
      current ??
      (await worker.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToBytes(cloudConfig.vapidPublicKey) as BufferSource,
      }));
    await subscribePush(subscription);
    return true;
  } catch {
    return false;
  }
}

export async function pushActiveOnThisDevice(): Promise<boolean> {
  if (!pushSupported()) return false;
  try {
    return Boolean(await currentSubscription());
  } catch {
    return false;
  }
}

export async function enablePush(): Promise<boolean> {
  if (!pushSupported()) return false;
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return false;
  return refreshPushSubscription();
}

export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  const worker = await navigator.serviceWorker.getRegistration("/");
  const subscription = await worker?.pushManager.getSubscription();
  if (!subscription) return;
  await unsubscribePush(subscription.endpoint).catch(() => undefined);
  await subscription.unsubscribe().catch(() => undefined);
}

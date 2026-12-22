export function soundEnabled(): boolean {
  return window.localStorage.getItem("celal-sound") !== "off";
}

export function setSoundEnabled(enabled: boolean): void {
  window.localStorage.setItem("celal-sound", enabled ? "on" : "off");
}

export function playNotificationSound(): void {
  if (!soundEnabled()) return;
  try {
    const AudioCtx = window.AudioContext;
    const ctx = new AudioCtx();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(880, ctx.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start();
    oscillator.stop(ctx.currentTime + 0.24);
  } catch {
    // Ses desteklenmiyorsa sessizce devam et.
  }
}

export async function requestBrowserNotifications(): Promise<boolean> {
  if (!("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  const result = await Notification.requestPermission();
  return result === "granted";
}

export function showBrowserNotification(title: string, body: string): void {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (!document.hidden) return;
  new Notification(title, { body, icon: `${import.meta.env.BASE_URL ?? "/"}icon-192.png` });
}

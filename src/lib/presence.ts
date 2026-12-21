import { getSnapshot, update } from "./db";

let started = false;
let heartbeat: number | null = null;

function stamp(): string {
  return new Date().toISOString();
}

function setOwn(status: string, lastSeenAt: string): void {
  const uid = getSnapshot().sessionUid;
  if (!uid) return;
  const record = getSnapshot().users[uid];
  if (!record) return;
  update((draft) => {
    const user = draft.users[uid];
    if (!user) return;
    user.profile = { ...user.profile, status: status as (typeof user.profile.status), lastSeenAt };
  });
}

function onVisibility(): void {
  const uid = getSnapshot().sessionUid;
  if (!uid) return;
  if (document.visibilityState === "visible") {
    setOwn("online", stamp());
  } else {
    setOwn("offline", stamp());
  }
}

function onPageHide(): void {
  setOwn("offline", stamp());
}

export function startPresence(): void {
  if (started) return;
  const uid = getSnapshot().sessionUid;
  if (!uid) return;
  started = true;
  setOwn("online", stamp());

  heartbeat = window.setInterval(() => {
    if (document.visibilityState !== "visible") return;
    const uid2 = getSnapshot().sessionUid;
    if (!uid2) return;
    setOwn("online", stamp());
  }, 300000);

  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("beforeunload", onPageHide);
}

export function stopPresence(): void {
  if (!started) return;
  started = false;
  if (heartbeat !== null) window.clearInterval(heartbeat);
  heartbeat = null;
  document.removeEventListener("visibilitychange", onVisibility);
  window.removeEventListener("pagehide", onPageHide);
  window.removeEventListener("beforeunload", onPageHide);
  setOwn("offline", stamp());
}

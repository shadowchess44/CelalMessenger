import { useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";
import { Toasts } from "../ui/Toasts";
import { VerifyEmailBanner } from "../auth/VerifyEmailBanner";
import { Icon, type IconName } from "../ui/Icon";
import { useDb } from "../../hooks/useDb";
import { useAuthStore } from "../../store/authStore";
import { useUiStore } from "../../store/uiStore";
import { getChat, getProfile } from "../../lib/db";
import { playNotificationSound, showBrowserNotification } from "../../lib/notify";

const MOBILE_ITEMS: { to: string; label: string; icon: IconName; end: boolean }[] = [
  { to: "/", label: "Sohbet", icon: "chat", end: true },
  { to: "/profil", label: "Profil", icon: "user", end: false },
  { to: "/ayarlar", label: "Ayarlar", icon: "settings", end: false },
];

// Anahtarlar kullanılmadığında bellekten düşer: 15 dakika işlem yoksa kilitlenir.
const IDLE_LIMIT_MS = 15 * 60 * 1000;

export function AppShell() {
  const location = useLocation();
  const db = useDb();
  const user = useAuthStore((state) => state.user);
  const lock = useAuthStore((state) => state.lock);
  const pushToast = useUiStore((state) => state.push);
  const seen = useRef<Set<string> | null>(null);

  // Yeni mesaj bildirimi.
  useEffect(() => {
    if (!user) return;
    const all = Object.values(db.messages).flat();
    if (!seen.current) {
      seen.current = new Set(all.map((message) => message.id));
      return;
    }
    const activeChatId = location.pathname.startsWith("/sohbet/")
      ? location.pathname.split("/")[2]
      : null;

    all.forEach((message) => {
      if (seen.current?.has(message.id)) return;
      seen.current?.add(message.id);
      if (message.senderUid === user.uid) return;
      const chat = getChat(message.chatId);
      if (!chat || !chat.members.includes(user.uid)) return;
      if (message.chatId === activeChatId && !document.hidden) return;
      const sender = getProfile(message.senderUid)?.username ?? "Bir kullanıcı";
      pushToast({ title: sender, message: "Yeni mesaj" });
      playNotificationSound();
      showBrowserNotification(sender, "Yeni mesaj");
    });
  }, [db, user, location.pathname, pushToast]);

  useEffect(() => {
    seen.current = null;
  }, [user?.uid]);

  // Hareketsizlikte anahtarları kilitle.
  useEffect(() => {
    if (!user) return;
    let timer = window.setTimeout(() => lock(), IDLE_LIMIT_MS);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => lock(), IDLE_LIMIT_MS);
    };
    const events: (keyof WindowEventMap)[] = ["pointerdown", "keydown", "scroll"];
    events.forEach((name) => window.addEventListener(name, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, reset));
    };
  }, [user, lock]);

  const inChat = location.pathname.startsWith("/sohbet/");

  return (
    <div className="flex h-full bg-canvas">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sohbet ekranında başlık gizlenir; yerini sohbetin kendi başlığı alır. */}
        {!inChat && <Header />}
        <VerifyEmailBanner />
        <main
          className={[
            "flex-1 overflow-y-auto",
            // Sohbet ekranında alt menü gizlenir; diğer ekranlarda içerik alt menünün altında kalmaz.
            inChat ? "pb-0" : "pb-[84px] md:pb-0",
          ].join(" ")}
        >
          <Outlet />
        </main>
        {!inChat && (
          <nav
            aria-label="Alt menü"
            className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-3 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
          >
            {MOBILE_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  [
                    "flex min-h-[56px] flex-col items-center justify-center gap-1 border-t-2 pt-1 text-[13px] transition-colors",
                    isActive
                      ? "-mt-[2px] border-primary font-semibold text-primary"
                      : "border-transparent text-muted",
                  ].join(" ")
                }
              >
                <Icon name={item.icon} size={22} />
                {item.label}
              </NavLink>
            ))}
          </nav>
        )}
      </div>
      <Toasts />
    </div>
  );
}

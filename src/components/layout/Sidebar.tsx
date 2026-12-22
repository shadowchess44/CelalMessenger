import { NavLink } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { useDb } from "../../hooks/useDb";
import { Icon, type IconName } from "../ui/Icon";
import { Avatar } from "../ui/Avatar";
import { Logo } from "../ui/Logo";
import { unreadTotal } from "../../lib/db";

const NAV_ITEMS: { to: string; label: string; icon: IconName; end: boolean }[] = [
  { to: "/", label: "Sohbetler", icon: "chat", end: true },
  { to: "/profil", label: "Profil", icon: "user", end: false },
  { to: "/ayarlar", label: "Ayarlar", icon: "settings", end: false },
];

export function Sidebar() {
  const user = useAuthStore((state) => state.user);
  const db = useDb();
  if (!user) return null;
  const unread = unreadTotal(db, user.uid);

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-surface md:flex">
      <div className="flex h-14 items-center justify-between gap-2 border-b border-line px-4">
        <p className="flex items-center gap-2 font-display text-lg font-semibold leading-none tracking-tight">
          <Logo size={32} />
          CelalMessenger
        </p>
      </div>

      <nav aria-label="Ana menü" className="flex flex-col">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              [
                "flex min-h-11 items-center gap-3 border-l-[3px] px-4 py-2 text-[15px] transition-colors",
                isActive
                  ? "border-primary bg-surface2 font-semibold text-ink"
                  : "border-transparent text-muted hover:bg-surface2 hover:text-ink",
              ].join(" ")
            }
          >
            <Icon name={item.icon} size={20} />
            <span className="flex-1">{item.label}</span>
            {item.to === "/" && unread > 0 && (
              <span className="min-w-6 bg-primary px-1.5 text-center font-mono text-xs font-semibold leading-5 text-onprimary">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="mt-auto border-t border-line p-3">
        <NavLink
          to="/profil"
          className="flex min-h-11 items-center gap-2.5 px-1 py-1 hover:bg-surface2"
        >
          <Avatar emoji={user.avatarEmoji} bg={user.avatarBg} size="sm" />
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-[15px] font-medium">{user.username}</span>
            <span className="block truncate text-[13px] text-muted">
              {user.role === "admin" ? "Yönetici" : "Öğrenci"}
            </span>
          </span>
        </NavLink>
      </div>
    </aside>
  );
}

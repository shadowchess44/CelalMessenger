import { Link, useLocation } from "react-router-dom";
import { Avatar } from "../ui/Avatar";
import { Icon } from "../ui/Icon";
import { Logo } from "../ui/Logo";
import { useAuthStore } from "../../store/authStore";

function pageTitle(pathname: string): string {
  if (pathname === "/") return "Sohbetler";
  if (pathname.startsWith("/sohbet/")) return "Sohbet";
  if (pathname.startsWith("/profil")) return "Profil";
  if (pathname.startsWith("/ayarlar")) return "Ayarlar";
  return "CelalMessenger";
}

export function Header({ className = "flex" }: { className?: string }) {
  const location = useLocation();
  const user = useAuthStore((state) => state.user);
  const lock = useAuthStore((state) => state.lock);
  const hasKeys = useAuthStore((state) => Boolean(state.privateKey));
  if (!user) return null;

  return (
    <header
      className={[
        className,
        "h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-2 md:px-5",
      ].join(" ")}
    >
      <div className="flex min-w-0 items-center gap-2.5 pl-2">
        <Logo size={28} className="shrink-0" />
        <h1 className="truncate font-display text-lg font-semibold leading-none tracking-tight">
          {pageTitle(location.pathname)}
        </h1>
      </div>

      <div className="flex items-center gap-1">
        {hasKeys && (
          <button
            type="button"
            onClick={lock}
            className="icon-btn"
            title="Mesaj anahtarlarını kilitle"
            aria-label="Mesaj anahtarlarını kilitle"
          >
            <Icon name="lock" size={20} />
          </button>
        )}
        <Link
          to="/profil"
          className="flex min-h-11 items-center gap-2 px-1.5 hover:bg-surface2"
          aria-label={`Profil: ${user.username}`}
        >
          <Avatar emoji={user.avatarEmoji} bg={user.avatarBg} size="sm" />
          <span className="hidden max-w-28 truncate text-sm font-medium text-muted sm:block">
            @{user.username}
          </span>
        </Link>
      </div>
    </header>
  );
}

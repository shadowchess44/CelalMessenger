import { useState } from "react";
import { useAuthStore } from "../../store/authStore";
import { Icon } from "../ui/Icon";

/** E-posta doğrulanmadıysa üstte hatırlatma şeridi. */
export function VerifyEmailBanner() {
  const user = useAuthStore((state) => state.user);
  const verified = useAuthStore((state) => state.emailVerified);
  const busy = useAuthStore((state) => state.verificationBusy);
  const note = useAuthStore((state) => state.verificationNote);
  const sendEmail = useAuthStore((state) => state.sendVerificationEmail);
  const check = useAuthStore((state) => state.checkVerification);
  const [localNote, setLocalNote] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);

  if (!user || verified || closed) return null;

  const shown = localNote ?? note;

  return (
    <aside
      aria-label="E-posta doğrulama hatırlatması"
      className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-line border-l-4 border-l-primary bg-surface2 px-4 py-3 md:px-6"
    >
      <Icon name="alert" size={18} className="mt-0.5 shrink-0 text-primary" />
      <div className="min-w-[12rem] flex-1">
        <p className="text-[15px] font-semibold text-ink">E-posta adresiniz doğrulanmadı</p>
        <p className="mt-0.5 text-sm text-muted">
          {shown ?? "Gelen kutunuzdaki bağlantıya dokunun. Bağlantı gelmezse tekrar gönderin."}
        </p>
      </div>
      <div className="flex w-full flex-wrap items-center gap-1 sm:w-auto">
        <button
          type="button"
          onClick={() => void sendEmail()}
          disabled={busy}
          className="btn-outline px-3 text-sm"
        >
          {busy ? "Gönderiliyor…" : "Tekrar gönder"}
        </button>
        <button
          type="button"
          onClick={async () => {
            const ok = await check();
            setLocalNote(ok ? null : "Henüz doğrulanmadı. Bağlantıya dokunduktan sonra tekrar deneyin.");
          }}
          className="btn-primary px-3 text-sm"
        >
          Doğruladım
        </button>
        <button
          type="button"
          onClick={() => setClosed(true)}
          aria-label="Doğrulama şeridini kapat"
          className="icon-btn"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
    </aside>
  );
}

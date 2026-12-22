import { type FormEvent, useEffect, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { safeInternalPath } from "../lib/security";
import { cloudEnabled } from "../lib/cloud/config";
import { firebaseSendPasswordReset } from "../lib/cloud/firebase";
import { toTurkishError, validateEmail } from "../lib/errors";
import { Logo } from "../components/ui/Logo";

export function LoginPage() {
  const login = useAuthStore((state) => state.login);
  const busy = useAuthStore((state) => state.busy);
  const error = useAuthStore((state) => state.error);
  const clearError = useAuthStore((state) => state.clearError);
  const user = useAuthStore((state) => state.user);
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNote, setResetNote] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  useEffect(() => clearError(), [clearError]);

  if (user) {
    const from = safeInternalPath((location.state as { from?: string } | null)?.from);
    return <Navigate to={from} replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await login(email, password);
    } catch {
    }
  }

  async function handleReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResetError(null);
    setResetNote(null);
    const emailError = validateEmail(resetEmail.trim().toLowerCase());
    if (emailError) {
      setResetError(emailError);
      return;
    }
    if (!cloudEnabled) {
      setResetError("Bu kurulumda bulut girişi kapalı. Şifre sıfırlama e-postası gönderilemez.");
      return;
    }
    setResetBusy(true);
    try {
      await firebaseSendPasswordReset(resetEmail.trim().toLowerCase());
      setResetNote("Sıfırlama bağlantısı e-posta adresinize gönderildi. Gelen kutunuzu denetleyin.");
    } catch (caught) {
      setResetError(toTurkishError(caught));
    } finally {
      setResetBusy(false);
    }
  }

  return (
    <div className="flex min-h-full flex-col bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <p className="flex items-center gap-2 font-display text-lg font-semibold leading-none tracking-tight">
            <Logo size={32} />
            CelalMessenger
          </p>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
        <p className="t-meta">{resetOpen ? "Hesap" : "Giriş"}</p>
        <h1 className="t-display mt-2">{resetOpen ? "Şifre sıfırlama" : "Giriş yap"}</h1>
        <p className="mt-2 text-[15px] text-muted">
          {resetOpen ? "E-posta adresinizi girin." : "Okul hesabınızla giriş yapın."}
        </p>
        <hr className="my-6 border-line" />

        {resetOpen ? (
          <form onSubmit={handleReset} className="space-y-5" noValidate>
            <div>
              <label htmlFor="reset-email" className="label mb-1.5 block">
                E-posta
              </label>
              <input
                id="reset-email"
                type="email"
                autoComplete="email"
                className="field"
                placeholder="ornek@okul.edu.tr"
                value={resetEmail}
                onChange={(event) => setResetEmail(event.target.value)}
                required
              />
            </div>

            {resetError && (
              <p
                role="alert"
                className="border-l-4 border-danger bg-surface px-3 py-2 text-sm text-danger"
              >
                {resetError}
              </p>
            )}
            {resetNote && (
              <p
                role="status"
                className="border-l-4 border-primary bg-surface px-3 py-2 text-sm text-ink"
              >
                {resetNote}
              </p>
            )}

            <button type="submit" disabled={resetBusy} className="btn-primary w-full">
              {resetBusy ? "Gönderiliyor…" : "Sıfırlama bağlantısı gönder"}
            </button>

            <p className="t-small">
              Sıfırlama yalnızca giriş şifresini yeniler; bu cihazdaki mesajlar eski şifreyle açılır.
            </p>

            <button
              type="button"
              onClick={() => {
                setResetOpen(false);
                setResetError(null);
                setResetNote(null);
              }}
              className="btn-ghost w-full"
            >
              Girişe dön
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            <div>
              <label htmlFor="email" className="label mb-1.5 block">
                E-posta
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                className="field"
                placeholder="ornek@okul.edu.tr"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="password" className="label">
                  Şifre
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setResetOpen(true);
                    setResetEmail(email);
                    setResetError(null);
                    setResetNote(null);
                  }}
                  className="min-h-11 px-1 text-sm font-medium text-primary underline underline-offset-4 hover:text-primary-hover"
                >
                  Şifremi unuttum
                </button>
              </div>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                className="field"
                placeholder="••••••••••"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>

            {error && (
              <p
                role="alert"
                className="border-l-4 border-danger bg-surface px-3 py-2 text-sm text-danger"
              >
                {error}
              </p>
            )}

            <button type="submit" disabled={busy} className="btn-primary w-full">
              {busy ? "Giriş yapılıyor…" : "Giriş yap"}
            </button>
          </form>
        )}


        <p className="mt-6 border-t border-line pt-4 text-[15px] text-muted">
          Hesabınız yok mu?{" "}
          <Link to="/kayit" className="font-semibold text-primary underline underline-offset-4">
            Kayıt olun
          </Link>
        </p>
      </main>
    </div>
  );
}

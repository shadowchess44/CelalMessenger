import { type FormEvent, useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { Icon } from "../components/ui/Icon";
import { Logo } from "../components/ui/Logo";
import { normalizeUsername, validateUsername } from "../lib/errors";

export function RegisterPage() {
  const register = useAuthStore((state) => state.register);
  const busy = useAuthStore((state) => state.busy);
  const error = useAuthStore((state) => state.error);
  const clearError = useAuthStore((state) => state.clearError);
  const user = useAuthStore((state) => state.user);

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => clearError(), [clearError]);
  if (user) return <Navigate to="/" replace />;

  const usernameError = username.length > 0 ? validateUsername(normalizeUsername(username)) : null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);
    if (usernameError) return;
    if (password !== confirm) {
      setLocalError("Şifreler eşleşmiyor.");
      return;
    }
    try {
      await register({ email, username: normalizeUsername(username), password });
    } catch {
    }
  }

  const shownError = localError ?? error;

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
        <p className="t-meta">Yeni hesap</p>
        <h1 className="t-display mt-2">Kayıt ol</h1>
        <hr className="my-6 border-line" />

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
            <label htmlFor="username" className="label mb-1.5 block">
              Kullanıcı adı
            </label>
            <input
              id="username"
              type="text"
              autoComplete="username"
              className="field"
              placeholder="celal_2026"
              value={username}
              onChange={(event) => setUsername(normalizeUsername(event.target.value))}
              maxLength={20}
              aria-describedby={usernameError ? "username-hint" : undefined}
              aria-invalid={usernameError ? true : undefined}
              required
            />
            {usernameError && (
              <p id="username-hint" className="mt-1.5 text-sm text-danger">
                {usernameError}
              </p>
            )}
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="password" className="label mb-1.5 block">
                Şifre
              </label>
              <input
                id="password"
                type="password"
                autoComplete="new-password"
                className="field"
                placeholder="En az 10 karakter"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor="confirm" className="label mb-1.5 block">
                Şifre tekrar
              </label>
              <input
                id="confirm"
                type="password"
                autoComplete="new-password"
                className="field"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                required
              />
            </div>
          </div>

          {shownError && (
            <p
              role="alert"
              className="border-l-4 border-danger bg-surface px-3 py-2 text-sm text-danger"
            >
              {shownError}
            </p>
          )}

          <button type="submit" disabled={busy} className="btn-primary w-full">
            {busy ? "Kayıt yapılıyor…" : "Kayıt ol"}
          </button>
        </form>

        <div className="mt-5 flex items-start gap-2 border border-line bg-surface p-3 text-sm text-muted">
          <Icon name="lock" size={18} className="mt-0.5 shrink-0 text-primary" />
          <span>Şifrenizi unutursanız bu cihazdaki mesajlar açılamaz.</span>
        </div>

        <p className="mt-6 border-t border-line pt-4 text-[15px] text-muted">
          Hesabınız var mı?{" "}
          <Link to="/giris" className="font-semibold text-primary underline underline-offset-4">
            Giriş yapın
          </Link>
        </p>
      </main>
    </div>
  );
}

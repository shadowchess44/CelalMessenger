import { type FormEvent, useState } from "react";
import { useAuthStore } from "../../store/authStore";
import { Icon } from "../ui/Icon";

// Oturum açık ama anahtarlar kilitliyse parola ile açar.
export function UnlockGate() {
  const unlock = useAuthStore((state) => state.unlock);
  const logout = useAuthStore((state) => state.logout);
  const user = useAuthStore((state) => state.user);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await unlock(password);
    if (!result.ok) setError(result.error ?? "Parola yanlış.");
    else setPassword("");
    setBusy(false);
  }

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-10">
      <form onSubmit={submit} className="w-full max-w-sm">
        <span className="flex h-11 w-11 items-center justify-center border border-line bg-surface2 text-primary">
          <Icon name="lock" size={20} />
        </span>
        <h2 className="t-title mt-4">Mesajlar kilitli</h2>
        <p className="mt-1 text-[15px] text-muted">
          {user ? `@${user.username}` : "Hesabınız"} için anahtarı açmak üzere şifrenizi girin. Bu cihazda anahtar yoksa şifrenizle yeni anahtar oluşturulur.
        </p>
        <label htmlFor="unlock-password" className="label mb-1.5 mt-5 block">
          Şifre
        </label>
        <input
          id="unlock-password"
          type="password"
          autoComplete="current-password"
          className="field"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        {error && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className="btn-primary mt-4 w-full">
          {busy ? "Açılıyor…" : "Kilidi aç"}
        </button>
        <button type="button" onClick={logout} className="btn-ghost mt-1 w-full">
          Başka hesap ile giriş yap
        </button>
      </form>
    </div>
  );
}

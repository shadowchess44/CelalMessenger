import { type FormEvent, useState } from "react";
import { PageTransition } from "../components/ui/PageTransition";
import { Avatar } from "../components/ui/Avatar";
import { useAuthStore } from "../store/authStore";
import { useUiStore } from "../store/uiStore";
import { updateProfile } from "../lib/auth";
import { cloudEnabled } from "../lib/cloud/config";
import { flushCloudSync } from "../lib/cloud/sync";
import { AVATAR_EMOJIS, AVATAR_GRADIENTS } from "../lib/avatars";
import { BIO_MAX_LENGTH } from "../lib/security";
import { toTurkishError } from "../lib/errors";

export function ProfilePage() {
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const pushToast = useUiStore((state) => state.push);
  const [emoji, setEmoji] = useState(user?.avatarEmoji ?? "🦊");
  const [bg, setBg] = useState(user?.avatarBg ?? "grad-1");
  const [bio, setBio] = useState(user?.bio ?? "");
  const [visibility, setVisibility] = useState<"private" | "public">(
    user?.accountVisibility ?? "private",
  );
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;
  const me = user;

  async function save() {
    const patch = {
      avatarEmoji: emoji,
      avatarBg: bg,
      bio: bio.slice(0, BIO_MAX_LENGTH),
      accountVisibility: visibility,
    };
    try {
      updateProfile(me.uid, patch);
      setUser({ ...me, ...patch });
      setError(null);
      if (cloudEnabled) {
        try {
          await flushCloudSync();
        } catch (syncErr) {
          setError(toTurkishError(syncErr));
          return;
        }
      }
      pushToast({ title: "Profil kaydedildi" });
    } catch (err) {
      setError(toTurkishError(err));
    }
  }

  return (
    <PageTransition>
      <div className="mx-auto max-w-2xl px-4 py-5 md:px-6 md:py-8">
        <section className="card flex items-center gap-4 border-l-4 border-l-primary p-4">
          <Avatar emoji={emoji} bg={bg} size="lg" />
          <div className="min-w-0">
            <p className="truncate font-display text-xl font-semibold leading-tight">
              @{user.username}
            </p>
            <p className="truncate text-sm text-muted">{user.email}</p>
            <p className="mt-1.5 text-sm text-muted">
              {user.role === "admin" ? "Yönetici" : "Öğrenci"}
            </p>
          </div>
        </section>

        <section className="card mt-4 space-y-5 p-4">
          <div>
            <p className="section-title">Simge</p>
            <div className="mt-3 grid grid-cols-6 gap-1.5 sm:grid-cols-8 md:grid-cols-12">
              {AVATAR_EMOJIS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setEmoji(item)}
                  aria-label={`Simge ${item}`}
                  aria-pressed={emoji === item}
                  className={[
                    "flex h-11 w-11 items-center justify-center border text-xl transition-colors",
                    emoji === item
                      ? "border-primary bg-primary/10"
                      : "border-line bg-surface hover:bg-surface2",
                  ].join(" ")}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="section-title">Arka plan</p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {AVATAR_GRADIENTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  aria-label={`Arka plan ${item.label}`}
                  aria-pressed={bg === item.id}
                  onClick={() => setBg(item.id)}
                  className={[
                    "flex min-h-11 items-center gap-2 border p-2 text-left transition-colors",
                    bg === item.id
                      ? "border-primary bg-primary/5"
                      : "border-line bg-surface hover:bg-surface2",
                  ].join(" ")}
                >
                  <span
                    className="h-8 w-8 shrink-0 border border-line"
                    style={{ background: item.css }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 truncate text-sm font-medium">{item.label}</span>
                  {bg === item.id && (
                    <span className="ml-auto shrink-0 text-primary" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="card mt-4 space-y-5 p-4">
          <div>
            <label htmlFor="bio" className="label mb-1.5 block">
              Biyografi
            </label>
            <input
              id="bio"
              className="field"
              maxLength={BIO_MAX_LENGTH}
              value={bio}
              placeholder="Kısa bir not"
              onChange={(event) => setBio(event.target.value)}
            />
          </div>
          <div>
            <p className="label mb-1.5 block">Hesap görünürlüğü</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setVisibility("private")}
                className={[
                  "btn-outline flex-1 text-sm",
                  visibility === "private" ? "border-primary text-primary" : "",
                ].join(" ")}
              >
                Gizli
              </button>
              <button
                type="button"
                onClick={() => setVisibility("public")}
                className={[
                  "btn-outline flex-1 text-sm",
                  visibility === "public" ? "border-primary text-primary" : "",
                ].join(" ")}
              >
                Açık
              </button>
            </div>
            <p className="mt-1 text-xs text-muted">
              {visibility === "private"
                ? "Gizli hesapta yalnızca arkadaşlar mesaj yazabilir."
                : "Açık hesapta herkes size mesaj gönderebilir."}
            </p>
          </div>
          {error && (
            <p role="alert" className="border-l-4 border-danger bg-surface2 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          <button type="button" onClick={save} className="btn-primary w-full">
            Kaydet
          </button>
        </section>
      </div>
    </PageTransition>
  );
}

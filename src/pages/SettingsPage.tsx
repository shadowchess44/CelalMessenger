import { useEffect, useState } from "react";
import { PageTransition } from "../components/ui/PageTransition";
import { ThemePicker } from "../components/settings/ThemePicker";
import { Icon } from "../components/ui/Icon";
import { Logo } from "../components/ui/Logo";
import { useAuthStore } from "../store/authStore";
import { useUiStore } from "../store/uiStore";
import { requestBrowserNotifications, setSoundEnabled, soundEnabled } from "../lib/notify";
import { toTurkishError } from "../lib/errors";
import { cloudEnabled } from "../lib/cloud/config";
import {
  disablePush,
  enablePush,
  pushActiveOnThisDevice,
  pushSupported,
} from "../lib/cloud/push";

export function SettingsPage() {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const lock = useAuthStore((state) => state.lock);
  const pushToast = useUiStore((state) => state.push);
  const [sound, setSound] = useState(soundEnabled());
  const [notifyState, setNotifyState] = useState(
    "Notification" in window ? Notification.permission : "unsupported",
  );
  const [pushOn, setPushOn] = useState(false);
  const cloudPush = cloudEnabled && pushSupported();
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [installed, setInstalled] = useState(false);
  const [standalone, setStandalone] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(display-mode: standalone)");
    const updateStandalone = () =>
      setStandalone(mq.matches || (navigator as any).standalone === true);
    updateStandalone();
    mq.addEventListener?.("change", updateStandalone);
    function handler(event: Event) {
      event.preventDefault();
      setInstallPrompt(event);
    }
    window.addEventListener("beforeinstallprompt", handler);
    window.addEventListener("appinstalled", () => {
      setInstalled(true);
      setInstallPrompt(null);
    });
    return () => {
      mq.removeEventListener?.("change", updateStandalone);
      window.removeEventListener("beforeinstallprompt", handler);
    };
  }, []);

  useEffect(() => {
    if (!cloudPush) return;
    let cancelled = false;
    void pushActiveOnThisDevice().then((active) => {
      if (!cancelled) setPushOn(active);
    });
    return () => {
      cancelled = true;
    };
  }, [cloudPush]);

  if (!user) return null;

  async function enableNotifications() {
    const ok = await requestBrowserNotifications();
    setNotifyState(ok ? "granted" : "denied");
    if (ok) pushToast({ title: "Bildirimler açıldı" });
  }

  async function togglePush() {
    try {
      if (pushOn) {
        await disablePush();
        setPushOn(false);
        pushToast({ title: "Bu cihazda arka plan bildirimi kapandı" });
        return;
      }
      const ok = await enablePush();
      setPushOn(ok);
      pushToast({
        title: ok ? "Bu cihazda bildirim açıldı" : "Bildirim izni verilmedi",
      });
    } catch (error) {
      pushToast({ title: "Bildirim ayarlanamadı", message: toTurkishError(error) });
    }
  }

  return (
    <PageTransition>
      <div className="mx-auto max-w-2xl px-4 py-5 md:px-6 md:py-8">
        <div className="mb-5 flex items-center gap-3">
          <Logo size={44} />
          <div className="min-w-0">
            <p className="font-display text-lg font-semibold leading-tight">CelalMessenger</p>
            <p className="truncate text-sm text-muted">@{user.username}</p>
          </div>
        </div>
        <section className="card p-4">
          <p className="section-title">Tema</p>
          <div className="mt-3">
            <ThemePicker />
          </div>
        </section>

        <p className="t-meta mb-2 mt-6">Uygulama</p>
        <section className="card divide-y divide-line">
          <div className="flex items-center justify-between gap-4 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <Logo size={40} className="shrink-0" />
              <div>
                <p className="text-[15px] font-medium">Uygulamayı yükle</p>
                <p className="text-sm text-muted">
                  Tarayıcıdan bağımsız, tam ekran uygulama olarak çalıştır.
                </p>
              </div>
            </div>
            {installed || standalone ? (
              <span className="shrink-0 text-sm font-medium text-primary">Zaten yüklü</span>
            ) : installPrompt ? (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await installPrompt.prompt();
                    const choice = await installPrompt.userChoice;
                    if (choice?.outcome === "accepted") setInstalled(true);
                    setInstallPrompt(null);
                  } catch {
                    pushToast({ title: "Yükleme başlatılamadı" });
                  }
                }}
                className="btn-primary shrink-0 px-3 text-sm"
              >
                Yükle
              </button>
            ) : (
              <div className="shrink-0 max-w-[60%] text-right text-xs text-muted">
                {/iPad|iPhone|iPod/.test(navigator.userAgent) &&
                !(window as any).MSStream ? (
                  <>
                    Safari'de Paylaş düğmesine, ardından "Ana Ekrana Ekle"ye
                    dokunun.
                  </>
                ) : /Android/.test(navigator.userAgent) ? (
                  <>
                    Tarayıcı menüsünden "Uygulamayı yükle" veya "Ana ekrana
                    ekle" seçeneğini kullanın.
                  </>
                ) : (
                  <>Bu tarayıcı yükleme desteklemiyor. Chrome veya Safari kullanın.</>
                )}
              </div>
            )}
          </div>
        </section>

        <p className="t-meta mb-2 mt-6">Bildirimler</p>
        <section className="card divide-y divide-line">
          <div className="flex items-center justify-between gap-4 p-4">
            <div>
              <p className="text-[15px] font-medium">Bildirim sesi</p>
              <p className="text-sm text-muted">Yeni mesajda kısa ses çal.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSoundEnabled(!sound);
                setSound(!sound);
              }}
              role="switch"
              aria-checked={sound}
              aria-label="Bildirim sesi"
              className="flex h-11 w-14 shrink-0 items-center justify-center"
            >
              <span
                className={[
                  "relative block h-6 w-11 border transition-colors",
                  sound ? "border-primary bg-primary" : "border-line bg-surface2",
                ].join(" ")}
                style={{ borderRadius: "999px" }}
              >
                <span
                  className={[
                    "absolute top-0.5 h-[18px] w-[18px] rounded-full transition-all",
                    sound ? "left-[20px] bg-onprimary" : "left-0.5 bg-muted",
                  ].join(" ")}
                />
              </span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 p-4">
            <div>
              <p className="text-[15px] font-medium">Tarayıcı bildirimi</p>
              <p className="text-sm text-muted">Sekme açıkken bildirim göster.</p>
            </div>
            {notifyState === "granted" ? (
              <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-primary">
                <Icon name="check" size={16} />
                Açık
              </span>
            ) : notifyState === "denied" ? (
              <span className="shrink-0 text-sm text-danger">
                İzin reddedildi — tarayıcı ayarlarından açıp "Yeniden dene"ye basın.
              </span>
            ) : notifyState === "unsupported" ? (
              <span className="shrink-0 text-sm text-muted">Desteklenmiyor</span>
            ) : (
              <button
                type="button"
                onClick={() => void enableNotifications()}
                className="btn-outline shrink-0 px-3 text-sm"
              >
                Aç
              </button>
            )}
            {notifyState === "denied" && (
              <button
                type="button"
                onClick={() => void enableNotifications()}
                className="btn-outline shrink-0 px-3 text-sm"
              >
                Yeniden dene
              </button>
            )}
          </div>

          {cloudPush && (
            <div className="flex items-start justify-between gap-4 p-4">
              <div>
                <p className="text-[15px] font-medium">Arka plan bildirimi</p>
                <p className="text-sm text-muted">
                  Sekme kapalıyken de bildirim gelir. Her cihazda ayrı açılır.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void togglePush()}
                className="btn-outline shrink-0 px-3 text-sm"
              >
                {pushOn ? "Kapat" : "Aç"}
              </button>
            </div>
          )}
        </section>

        <p className="t-meta mb-2 mt-6">Güvenlik</p>
        <section className="card divide-y divide-line">
          <div className="flex items-center justify-between gap-4 p-4">
            <div>
              <p className="text-[15px] font-medium">Mesaj anahtarları</p>
              <p className="text-sm text-muted">Anahtarları bellekte tut, kilitle.</p>
            </div>
            <button type="button" onClick={lock} className="btn-outline shrink-0 px-3 text-sm">
              <Icon name="lock" size={16} />
              Kilitle
            </button>
          </div>
          <div className="flex items-center justify-between gap-4 p-4">
            <span className="shrink-0 text-[15px]">Kullanıcı adı</span>
            <span className="min-w-0 truncate font-mono text-sm text-muted">@{user.username}</span>
          </div>
          <div className="flex items-center justify-between gap-4 p-4">
            <span className="shrink-0 text-[15px]">E-posta</span>
            <span className="min-w-0 truncate font-mono text-sm text-muted">{user.email}</span>
          </div>
        </section>

        <button
          type="button"
          onClick={logout}
          className="btn-outline mt-6 w-full border-danger/50 text-danger hover:bg-danger/10"
        >
          <Icon name="logout" size={18} />
          Çıkış yap
        </button>
      </div>
    </PageTransition>
  );
}

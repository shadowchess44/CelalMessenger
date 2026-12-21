import { useEffect, useState } from "react";
import { Icon } from "./Icon";

const SESSION_KEY = "celal-blocker-warning-dismissed";

function storageAvailable(): boolean {
  try {
    const key = "__celal_storage_test__";
    window.localStorage.setItem(key, "1");
    const ok = window.localStorage.getItem(key) === "1";
    window.localStorage.removeItem(key);
    return ok;
  } catch {
    return false;
  }
}

function cookiesAvailable(): boolean {
  try {
    document.cookie = "__celal_cookie_test__=1; SameSite=Lax; Path=/";
    const ok = document.cookie.includes("__celal_cookie_test__");
    document.cookie = "__celal_cookie_test__=; expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/";
    return ok;
  } catch {
    return false;
  }
}

async function detectBrave(): Promise<boolean> {
  try {
    return Boolean(await (navigator as { brave?: { isBrave?: () => Promise<boolean> } }).brave?.isBrave?.());
  } catch {
    return false;
  }
}

async function detectBaitHidden(): Promise<boolean> {
  try {
    const bait = document.createElement("div");
    bait.className = "adsbox ad-banner adsbygoogle";
    bait.style.cssText = "position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;";
    bait.textContent = "ads";
    document.body.appendChild(bait);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const style = window.getComputedStyle(bait);
    const hidden =
      style.display === "none" ||
      style.visibility === "hidden" ||
      bait.offsetHeight === 0 ||
      bait.offsetWidth === 0;
    document.body.removeChild(bait);
    return hidden;
  } catch {
    return false;
  }
}

export function BlockerWarning() {
  const [show, setShow] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (sessionStorage.getItem(SESSION_KEY) === "1") return;
      } catch {
        // Depolama kapalıysa uyarı her açılışta gösterilir.
      }

      const brave = await detectBrave();
      const storageBlocked = !storageAvailable();
      const cookieBlocked = !cookiesAvailable();
      const baitHidden = await detectBaitHidden();

      // Brave'de Shields varsayılan olarak açık gelir ve siteyi bozabilir;
      // depolama/çerez engeli veya reklam engelleyici de tespit edilirse uyar.
      const shouldWarn = brave || storageBlocked || cookieBlocked || baitHidden;
      if (!cancelled && shouldWarn) setShow(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function dismiss() {
    setDismissed(true);
    setShow(false);
    try {
      sessionStorage.setItem(SESSION_KEY, "1");
    } catch {
      // Depolama kapalıysa oturum içi kapatma yeterli.
    }
  }

  if (!show || dismissed) return null;

  return (
    <aside
      role="alert"
      aria-live="assertive"
      className="fixed inset-x-0 top-0 z-[100] border-b-4 border-danger bg-surface px-4 py-3 shadow-md"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-start gap-x-3 gap-y-2">
        <Icon name="alert" size={18} className="mt-0.5 shrink-0 text-danger" />
        <div className="min-w-[12rem] flex-1">
          <p className="text-[15px] font-semibold text-ink">
            Tarayıcı koruması siteyi bozabilir
          </p>
          <p className="mt-0.5 text-sm text-muted">
            Brave Shields veya reklam engelleyici çerezleri, depolamayı veya ağ isteklerini engelliyor olabilir.
            Adres çubuğunun sağındaki aslan ikonundan Shields ayarını &quot;Down&quot; yapın ya da eklentiyi kapatın,
            ardından sayfayı yenileyin.
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Uyarıyı kapat"
          className="icon-btn shrink-0"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
    </aside>
  );
}

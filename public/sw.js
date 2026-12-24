/* CelalMessenger servis çalışanı: bildirim gösterir, çevrimdışı yedek sağlar. */

const CACHE_VERSION = "celal-v6";
// GitHub Pages proje adresi /depo-adi/ gibi bir alt yolda çalışabilir. Kapsam bu alt yolu temsil eder.
const BASE = self.registration.scope;
const SHELL = [BASE, `${BASE}index.html`, `${BASE}favicon.svg`, `${BASE}icon-192.png`, `${BASE}icon-512.png`];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(SHELL)).catch(() => undefined),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Sayfa gezintileri: önce ağ, başarısızsa önbellekteki kabuk.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy)).catch(() => undefined);
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          const shell = await caches.match(BASE) || await caches.match(`${BASE}index.html`);
          if (shell) return shell;
          return new Response(
            "<!doctype html><html lang=\"tr\"><head><meta charset=\"utf-8\"><title>CelalMessenger</title></head><body style=\"font-family:sans-serif;padding:2rem;text-align:center\"><h1>Bağlantı kurulamadı</h1><p>İnternet bağlantınızı kontrol edip yeniden deneyin.</p><button onclick=\"location.reload()\">Yeniden dene</button></body></html>",
            { status: 503, headers: { "content-type": "text/html; charset=utf-8" } },
          );
        }),
    );
    return;
  }

  // Statik varlıklar: önce önbellek, sonra ağ.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => new Response("", { status: 504 }));
    }),
  );
});

self.addEventListener("push", (event) => {
  let data = { title: "CelalMessenger", body: "Yeni bir mesajınız var.", url: BASE };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    // Gövde okunamazsa varsayılan metin kullanılır.
  }
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const focused = clients.some((client) => client.focused);
      const pushUrl = data.url && data.url !== "/" ? data.url : BASE;
      for (const client of clients) {
        client.postMessage({ type: "celal-push", url: pushUrl });
      }
      if (!focused) {
        await self.registration.showNotification(data.title, {
          body: data.body,
          icon: `${BASE}icon-192.png`,
          badge: `${BASE}icon-192.png`,
          data: { url: data.url && data.url !== "/" ? data.url : BASE },
        });
      }
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let target = (event.notification.data && event.notification.data.url) || BASE;
  const basePath = new URL(BASE).pathname.replace(/\/$/, "");
  if (typeof target === "string" && target.startsWith("/") && !target.startsWith(basePath)) {
    target = basePath + (target === "/" ? "/" : target);
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ("focus" in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});

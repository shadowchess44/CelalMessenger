/**
 * CelalMesenger — Çevrimdışı Önbellek & Bildirim Service Worker'ı
 * Harici Firebase CDN veya VAPID key gerektirmez.
 */
const CACHE_NAME = 'celalmesenger-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : 'Yeni şifreli mesajın var' };
  }
  const title = data.title || 'CelalMesenger';
  const options = {
    body: data.body || 'Yeni şifreli mesajın var',
    icon: './icon.svg',
    badge: './icon.svg',
    tag: data.convId || 'celalmesenger',
    data: data,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const convId = event.notification.data && event.notification.data.convId;
  const targetHash = convId ? '#/chat/' + convId : '#/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          client.navigate(targetHash);
          return client.focus();
        }
      }
      return self.clients.openWindow('./' + targetHash);
    })
  );
});

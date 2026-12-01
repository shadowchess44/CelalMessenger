/**
 * CelalMesenger — VAPID Key İstemeyen Anlık Bildirim Katmanı + Cloudflare Worker Desteği.
 *
 * 1) Ön Plan / Sekme Arka Planda (Tarayıcı/PWA/Electron):
 *    Tarayıcının yerleşik Notification API'si ve Service Worker showNotification()
 *    kullanılır. Ekstra Firebase VAPID Key veya Blaze planı GEREKTİRMEZ.
 * 2) Arka Plan / Uygulama Kapalıyken (Cloudflare Workers):
 *    Mesaj gönderildiğinde istemci, şifresiz metin OLMADAN yalnızca { convId, toUid, fromUid }
 *    bilgisini ücretsiz Cloudflare Worker uç noktasına (VITE_WORKER_PUSH_URL) iletir.
 *    Worker, Firestore REST API üzerinden hedef kullanıcının aboneliklerini okuyup
 *    bildirim tetikler. Worker URL tanımlı değilse uygulama sessizce yerel bildirimle devam eder.
 */
import type { User } from 'firebase/auth';
import { auth } from './firebase';

const WORKER_URL = import.meta.env.VITE_WORKER_PUSH_URL?.trim() || '';

/** Tarayıcı bildirim izni ister (VAPID key gerektirmez). */
export async function initPush(_user: User): Promise<void> {
  try {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'default') {
      await Notification.requestPermission();
    }
    if ('serviceWorker' in navigator) {
      await navigator.serviceWorker.register('./sw.js').catch(() => undefined);
    }
  } catch (err) {
    console.warn('Bildirim izni başlatılamadı (yoksayıldı):', err);
  }
}

/**
 * Mesaj gönderildiğinde Cloudflare Worker'a şifresiz içerik OLMADAN bildirim sinyali atar.
 * VITE_WORKER_PUSH_URL tanımlı değilse hata vermez, sessizce çıkar.
 */
export async function triggerWorkerPush(
  convId: string,
  toUid: string,
  fromUid: string
): Promise<void> {
  if (!WORKER_URL) return;
  try {
    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    await fetch(`${WORKER_URL.replace(/\/$/, '')}/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({ convId, toUid, fromUid }),
    });
  } catch {
    // Worker erişilemezse mesajlaşmayı asla kesme
  }
}

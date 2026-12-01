# CelalMesenger (v1.1 — Çoklu Platform & Cloudflare Workers Sürümü)

Sunucunun bile okuyamadığı uçtan uca şifreli (E2EE) 1-1 mesajlaşma uygulaması.

## Yapılan Düzeltmeler & Yenilikler
- **Derleme Hatası Çözüldü:** `ChatList.tsx` içindeki eksik `IconMoon` import hatası giderildi.
- **VAPID Key Zorunluluğu Kaldırıldı:** `src/push.ts` ve `public/sw.js` yeniden yazıldı; hiçbir VAPID anahtarı veya Firebase Blaze planı istemeden çalışır.
- **Cloudflare Workers Altyapısı Eklendi:** Firebase Cloud Functions (`functions/`) kaldırıldı, yerine ücretsiz `cloudflare-worker/` eklendi.
- **Firestore Okuma/Yazma Sadeleştirildi:** Mesaj gönderiminde `lastTs` ve `lastRead` tek yazma işleminde birleştirildi; okundu güncellemeleri optimize edildi.
- **Tüm Platformlar Aktif:**
  - **GitHub Pages** (`HashRouter` + `base: './'` + otomatik GitHub Actions)
  - **Android APK** (Capacitor + tek komut/Actions)
  - **Windows `.exe` / macOS `.dmg` / Linux `.AppImage`** (Electron + `electron-builder` + otomatik GitHub Actions)

## Hızlı Kurulum

```bash
npm install
cp .env.example .env   # Firebase bilgilerini yapıştır
npm run dev            # Yerel geliştirme sunucusu
npm run build          # Hata kontrolü ve üretim derlemesi
```

Detaylı kurulum ve tüm platformların derleme adımları için `docs/DAGITIM.md` dosyasına bak.

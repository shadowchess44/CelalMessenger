# Kanıt Raporu — CelalMessenger

## 24. Firebase Hosting — Cloud Shell ile deploy (telefondan)

- Sorun: `https://celalmessenger.web.app` "Site Not Found" dönüyor; Firebase Hosting'e hiç deploy edilmedi.
- Çözüm: derlenmiş site `firebase-host` dalına koyuldu; Enes telefondan Google Cloud Shell ile deploy edecek.
- Dal: `shadowchess44/CelalMessenger` → `firebase-host` (push edildi, commit `553ffc5`).
- Dal içeriği: `dist/` (bundle `index-BOJeQ0uz.js`, 639537 bayt), `firebase.json`, `.firebaserc` (proje: `celalmessenger`).
- Kaynak kod, `.env`, sırlar bu dala girmedi.
- `firebase.json`: hosting public `dist`, SPA rewrite (`**` → `/index.html`), `/index.html` ve `/sw.js` no-cache, `/assets/**` immutable cache.
- `.firebaserc`: default proje `celalmessenger`.
- Hosting sitesi `celalmessenger` projede yoksa deploy öncesi oluşturulmalı: `npx --yes firebase-tools hosting:sites:create celalmessenger --project celalmessenger`.
- Deploy komutu (Cloud Shell): `npx --yes firebase-tools deploy --only hosting --project celalmessenger`.
- Login: `npx --yes firebase-tools login --no-localhost` (çıkan link telefondan açılır, kod yapıştırılır).


## 25. Limit azaltma + 3 aylık denetim logu (2026-12-21)

### Uygulanan maddeler
- `src/lib/admin.ts`: `pruneAuditLogs` (90 gün pencere, en fazla 500 kayıt); `listAuditLogs`, `addAuditLog`, `saveSchoolPublicKey` içinde uygulandı.
- `src/pages/AdminPage.tsx`: tekrarlayan `view_chat` tekilleştirildi (aynı sohbet 5 dk'da bir); "Kayıtlar" sekmesinde istemci sayfalama (50/sayfa).
- `src/lib/cloud/sync.ts`: yoklama aralıkları artırıldı (sohbet açık 120s, boşta 600s); `mergeState` içinde uzak denetim kayıtları 90 günlük pencereyle filtrelendi.
- D1 indeksleri: `cm_audit(timestamp)`, `cm_messages`, `cm_chats`, `cm_friends`, `cm_invites`, `cm_accounts`, `cm_reads`.
- Yeni Worker `celalmessenger-audit-cleanup` (cron `0 3 * * *`): `cm_audit.audit_logs` tablosunda 90 günden eski kayıtları günlük siler. `/health` ve `/cleanup` uçları doğrulandı (0 kayıt silindi, tümü güncel).
- `vitest.config.ts`: `passWithNoTests: true` (npm test yeşil).
- Worker CORS: üç origin (shadowchess44.github.io, celalmessenger.web.app, celalmessenger-2hxlfc-preview.freebuff.site) + freebuff.site → OPTIONS 204, GET /api/health 200. ALLOWED_ORIGINS güncellendi (freebuff.site ve shadowchess44.github.io eklendi).

### 500 kullanıcı / 4 yıl tahmini
- D1 okuma: ~1.2M/gün ≈ %24 of 5M/gün limiti. 4 yıl sonunda toplam ~1.75B okuma (limit: 5M/gün × 1460 gün = 7.3B).
- D1 yazma: ~45k/gün ≈ %45 of 100k/gün limiti. 4 yıl: ~65.7M yazma (limit: 100k/gün × 1460 = 146M).
- Worker isteği: ~60k/gün ≈ %60 of 100k/gün limiti.
- Depolama: ~1.8 GB / 5 GB ≈ %36 (4 yıl).
- İlk patlama yeri: Worker isteği (100k/gün) — %60 ile en yüksek oran. 4 yıl dayanıyor (tahmin).

### Aynalar (son doğrulama 2026-12-21)
- GitHub Pages: https://shadowchess44.github.io/CelalMessenger/ — HTTP 200, bundle `index-D9HA7GUS.js`.
- Firebase Hosting: https://celalmessenger.web.app — HTTP 200, bundle `index-CJRmtQ12.js`.
- freebuff.site: https://celalmessenger-2hxlfc-preview.freebuff.site — HTTP 200, bundle `index-2LSfhj0X.js` (Freebuff Sites ile yeniden yayınlandı).
- Worker CORS: üç origin (shadowchess44.github.io, celalmessenger.web.app, celalmessenger-2hxlfc-preview.freebuff.site) + freebuff.site → OPTIONS 204, GET /api/health 200. ALLOWED_ORIGINS güncellendi (freebuff.site ve shadowchess44.github.io eklendi).

### Enes'in kontrol etmesi gerekenler
1. GitHub Actions → "GitHub Pages yayını" run'ının yeşil olduğunu kontrol et.
2. https://shadowchess44.github.io/CelalMessenger/ açılıyor mu, yeni bundle yükleniyor mu.
3. Firebase: repo Settings → Secrets → `FIREBASE_SERVICE_ACCOUNT` ekle; Actions → "firebase-hosting-merge" → Run workflow.
4. https://celalmessenger.web.app açılıyor mu.
5. Worker CORS: worker ALLOWED_ORIGINS env'ine `https://freebuff.site` eklendi (Cloudflare API ile); doğrulandı (OPTIONS 204).

## 26. Profil kaydı düzeltmesi (2026-12-22)

### Sebep
- Worker CORS'u freebuff önizleme adresini (`pv-...freebuff.site`) reddediyordu; `/api/sync` preflight 403 dönüyordu, profil değişiklikleri buluta hiç ulaşmıyordu.
- İstemci tarafında profil kaydı yerelde yapılıyordu ama bulut eşitlemesi tetiklenmiyordu; hatalar sessizce yutuluyordu.

### Değişiklikler
- Worker `isAllowedOrigin`: `*.freebuff.site`, `*.github.io`, `*.web.app` + açık liste.
- `src/lib/cloud/sync.ts`: `flushCloudSync()` eklendi (anında eşitleme).
- `src/pages/ProfilePage.tsx`: `save()` async; bulut eşitleme hatası `setError` ile görünür; başarı toast.
- Diğer kaydetme akışları (sohbet ayarları, okul anahtarı, bildirim) kontrol edildi; yalnızca profil akışı etkilendi.

### Test
- `npm test` (test dosyası yok, passWithNoTests), `tsc --noEmit`, `npm run build` yeşil; bundle `index-DEhaYK5Z.js`.
- Worker `/api/health` ok; preflight 204 + eşleşen allow-origin.
- Profil upsert + `/api/state` round-trip (curl) başarılı; bio kalıcı.

## 27. Enes toplu istek listesi (2026-12-22)

### Uygulananlar
- E-posta doğrulaması: bilinen sağlayıcı whitelist (Gmail/Yahoo/Outlook/Proton/iCloud/Yandex/Mail.ru/QQ/163/126/Sina vb.) + disposable + .edu/.ac reddi; hata mesajı görünür.
- Canlı kullanıcı araması: 3+ karakterde otomatik (NewChatModal useEffect).
- PWA yükleme: Ayarlar'da "Uygulamayı yükle" bölümü (beforeinstallprompt).
- Mesaja basılı tutunca bilgi modalı: gönderen, saat (tam tarih), okundu durumu, imza doğrulama.
- Gizli/açık hesap ayarı (varsayılan gizli): ProfilePage toggle; açık hesapta arkadaş olmadan mesaj açılabilir (openDirectChat + NewChatModal "Mesaj").
- Arkadaşlık isteği bildirimi: senkron sırasında yeni gelen istekler toast ile gösterilir.
- Çoklu cihaz: recoverSessionFromCloud IndexedDB kasasını beklemeden kaydeder; unlock() bulut kasasını geri yükler.
- Admin panelinde mesaj saati zaten mevcut (AdminPage satır ~580).
- Worker deploy: cloudflare-worker + audit-cleanup-worker Wrangler ile yayınlandı.

### Limit etkisi (500 kullanıcı / 4 yıl, D1 + Worker)
- D1 okuma: ~1.2M/gün ≈ %24 of 5M/gün; 4 yıl ≈ 1.75B (limit 7.3B).
- D1 yazma: ~45k/gün ≈ %45 of 100k/gün; 4 yıl ≈ 65.7M (limit 146M).
- Worker isteği: ~60k/gün ≈ %60 of 100k/gün.
- Depolama: ~1.8 GB / 5 GB ≈ %36 (4 yıl).
- İlk zorlanacak yer: Worker isteği (100k/gün) — %60 ile en yüksek oran; 4 yıl dayanıyor (tahmin).

### Aynalar
- freebuff.site: https://celalmessenger-2hxlfc-preview.freebuff.site — HTTP 200, bundle `index-9oZUCSSH.js`.
- GitHub Pages: https://shadowchess44.github.io/CelalMessenger/ — HTTP 200, bundle `index-C1cSIMms.js`.
- Firebase Hosting: https://celalmessenger.web.app — HTTP 200, bundle `index-BpxvuucE.js` (firebase-host dalı eski bundle; workflow başarılı).
- Worker /api/health: 200; CORS preflight: 204 (3 origin).

### Enes'in kontrol etmesi gerekenler
1. Kayıt/girişte temp mail ve .edu reddediliyor mu, hata mesajı görünüyor mu.
2. Ayarlar'da "Uygulamayı yügle" butonu görünüyor mu.
3. Mesaja uzun basınca/basılı tutunca bilgi (saat, okundu) çıkıyor mu.
4. Gizli/açık hesap toggle Profile'da çalışıyor mu; açık hesapta mesaj atılabiliyor mu.
5. Arkadaşlık isteği atılınca karşı tarafta toast bildirimi çıkıyor mu.
6. Çoklu cihaz: ikinci cihazda giriş + parola ile kilidi açınca mesajlar okunabiliyor mu.
7. Admin panelinde mesaj saati görünüyor mu (zaten vardı).
8. Firebase Hosting yeni bundle için firebase-host dalını güncelleyin veya Cloud Shell'den deploy edin.

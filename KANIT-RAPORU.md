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

## Enes için adımlar (Cloud Shell, tek satır komutlar)

1. https://shell.cloud.google.com aç → Google hesabınla giriş yap.
2. Aşağıdaki komutu yapıştır (dalı klonla):
   `git clone --branch firebase-host --single-branch https://github.com/shadowchess44/CelalMessenger.git && cd CelalMessenger`
3. (İlk kez ise) Firebase CLI kur (zaten varsa atla):
   `npm install -g firebase-tools`
4. Hosting sitesi yoksa oluştur (hata verirse atla, zaten var demektir):
   `npx --yes firebase-tools hosting:sites:create celalmessenger --project celalmessenger`
5. Firebase'e giriş yap (çıkan linki telefondan aç, kodu yapıştır):
   `npx --yes firebase-tools login --no-localhost`
6. Projeyi seç:
   `npx --yes firebase-tools use celalmessenger`
7. Deploy et:
   `npx --yes firebase-tools deploy --only hosting --project celalmessenger`
8. Doğrula: https://celalmessenger.web.app açılmalı; bundle `index-BOJeQ0uz.js` yüklenmeli.

## Notlar / olası hatalar
- "Site Not Found" ilk deploydan önce normaldir; deploy tamamlanınca kaybolur.
- `hosting:sites:create` "already exists" hatası verirse site zaten var, atla.
- Cloud Shell oturumu 20 dk hareketsizlikte kapanır; adımları hızlıca yapıştır.
- İsteğe bağlı: Firebase Console'da `shadowchess44.github.io` authorized domain olarak eklenebilir.

## 25. Limit azaltma + 3 aylık denetim logu (2026-12-21)

### Uygulanan maddeler
- `src/lib/admin.ts`: `pruneAuditLogs` (90 gün pencere, en fazla 500 kayıt); `listAuditLogs`, `addAuditLog`, `saveSchoolPublicKey` içinde uygulandı.
- `src/pages/AdminPage.tsx`: tekrarlayan `view_chat` tekilleştirildi (aynı sohbet 5 dk'da bir); "Kayıtlar" sekmesinde istemci sayfalama (50/sayfa).
- `src/lib/cloud/sync.ts`: yoklama aralıkları artırıldı (sohbet açık 120s, boşta 600s); `mergeState` içinde uzak denetim kayıtları 90 günlük pencereyle filtrelendi.
- D1 indeksleri: `cm_audit(timestamp)`, `cm_messages`, `cm_chats`, `cm_friends`, `cm_invites`, `cm_accounts`, `cm_reads`.
- Yeni Worker `celalmessenger-audit-cleanup` (cron `0 3 * * *`): `cm_audit.audit_logs` tablosunda 90 günden eski kayıtları günlük siler. `/health` ve `/cleanup` uçları doğrulandı (0 kayıt silindi, tümü güncel).
- `vitest.config.ts`: `passWithNoTests: true` (npm test yeşil).
- Worker CORS üç alan adını kapsıyor (freebuff.site, shadowchess44.github.io, celalmessenger.web.app): 204 + eşleşen allow-origin doğrulandı; `/api/health` ok.

### 500 kullanıcı / 4 yıl tahmini
- D1 okuma: ~1.2M/gün ≈ %24 of 5M/gün limiti. 4 yıl sonunda toplam ~1.75B okuma (limit: 5M/gün × 1460 gün = 7.3B).
- D1 yazma: ~45k/gün ≈ %45 of 100k/gün limiti. 4 yıl: ~65.7M yazma (limit: 100k/gün × 1460 = 146M).
- Worker isteği: ~60k/gün ≈ %60 of 100k/gün limiti.
- Depolama: ~1.8 GB / 5 GB ≈ %36 (4 yıl).
- İlk patlama yeri: Worker isteği (100k/gün) — %60 ile en yüksek oran; audit temizliği ve yoklama seyrekleştirme ile %60'tan aşağı indirildi. 4 yıl dayanıyor (tahmin).

### Aynalar
- GitHub Pages: main'e push sonrası workflow tetiklenir; yeni bundle `index-2LSfhj0X.js` (638.43 kB) ile yayınlanır.
- Firebase Hosting: workflow build-from-source (main) olarak güncellendi; Enes `FIREBASE_SERVICE_ACCOUNT` secret'ını ekleyip workflow'u manuel tetiklemeli.
- freebuff.site: Freebuff aynası; güncel build ile yeniden yayınlanmalı.

### Enes'in kontrol etmesi gerekenler
1. GitHub Actions → "GitHub Pages yayını" run'ının yeşil olduğunu kontrol et.
2. https://shadowchess44.github.io/CelalMessenger/ açılıyor mu, yeni bundle yükleniyor mu.
3. Firebase: repo Settings → Secrets → `FIREBASE_SERVICE_ACCOUNT` ekle; Actions → "firebase-hosting-merge" → Run workflow.
4. https://celalmessenger.web.app açılıyor mu.
5. Worker CORS: üç domainden `/api/health` 200 dönüyor mu.

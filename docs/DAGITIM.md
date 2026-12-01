# Kurulum ve Çoklu Platform Dağıtım Rehberi

## 1. Firebase & Firestore Kurulumu (Ücretsiz Spark Planı)
1. Firebase Console'da proje oluştur, **Authentication** (E-posta/Şifre) ve **Firestore Database**'i etkinleştir.
2. `.env.example` dosyasını `.env` olarak kopyala ve Firebase Web SDK bilgilerini gir (`VITE_FIREBASE_VAPID_KEY` artık yok, istemez).
3. Firestore güvenlik kurallarını yayınla:
   ```bash
   npm run deploy:rules
   ```

## 2. Ücretsiz Cloudflare Workers Kurulumu (Cloud Functions Yerine)
```bash
cd cloudflare-worker
npm install
npx wrangler login
npx wrangler deploy
```
Çıktıda verilen `https://celalmesenger-push.<kullanici>.workers.dev` adresini `.env` dosyasında `VITE_WORKER_PUSH_URL=` karşısına yaz. (Yazmazsan bile uygulama yerel bildirimlerle hatasız çalışır.)

## 3. GitHub Pages Açma (Otomatik)
1. Projeyi GitHub'a yükle.
2. Repo → **Settings → Secrets and variables → Actions** kısmına `.env` içindeki `VITE_FIREBASE_*` değişkenlerini ekle.
3. Repo → **Settings → Pages → Source** bölümünden **GitHub Actions** seç.
4. `main` dalına her push yaptığında `.github/workflows/deploy-pages.yml` otomatik derleyip yayına alır. (`HashRouter` kullanıldığı için alt klasörlerde 404 vermez.)

## 4. Android APK Oluşturma
Bilgisayarında Android Studio / JDK 17 varsa:
```bash
npm run android:init
npm run android:apk
```
Çıktı: `android/app/build/outputs/apk/debug/app-debug.apk`

## 5. Windows (.exe), macOS (.dmg) ve Linux (.AppImage) Oluşturma
Yerelde kendi işletim sistemin için:
- **Windows:** `npm run desktop:win` → `release/` içinde `.exe`
- **macOS:** `npm run desktop:mac` → `release/` içinde `.dmg`
- **Linux:** `npm run desktop:linux` → `release/` içinde `.AppImage`

**Tek Tıkla Bulutta Hepsini Birden Üretmek İçin:**
GitHub Repo → **Actions → "Coklu Platform Derleme (APK, EXE, DMG, AppImage)" → Run workflow** butonuna bas. 5-8 dakika içinde APK, EXE, DMG ve AppImage dosyalarını **Artifacts** bölümünden doğrudan indirebilirsin.

/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ADMIN_SETUP_CODE?: string;
  readonly VITE_CLOUD_API_URL?: string;
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_VAPID_PUBLIC_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

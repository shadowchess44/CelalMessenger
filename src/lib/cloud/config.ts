const env = import.meta.env;

export const cloudConfig = {
  apiUrl: (env.VITE_CLOUD_API_URL ?? "").replace(/\/+$/, ""),
  firebaseApiKey: env.VITE_FIREBASE_API_KEY ?? "",
  firebaseProjectId: env.VITE_FIREBASE_PROJECT_ID ?? "",
  vapidPublicKey: env.VITE_VAPID_PUBLIC_KEY ?? "",
};

export const cloudEnabled = Boolean(
  cloudConfig.apiUrl && cloudConfig.firebaseApiKey && cloudConfig.firebaseProjectId,
);

import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Vite yapılandırması Node ortamında çalışır; tip tanımı burada yeterli.
declare const process: { env: Record<string, string | undefined> };

// Üretimde sıkı CSP, geliştirmede Vite'ın ihtiyaç duyduğu ek izinler.
function csp(): Plugin {
  return {
    name: "celal-csp",
    transformIndexHtml(html, ctx) {
      const dev = Boolean(ctx.server);
      const script = dev ? "'self' 'unsafe-inline'" : "'self'";
      // Bulut modu: Firebase kimlik uçları ve kendi Worker adresi.
      const cloudHosts = [
        "https://identitytoolkit.googleapis.com",
        "https://securetoken.googleapis.com",
        process.env.VITE_CLOUD_API_URL ?? "",
      ]
        .filter(Boolean)
        .join(" ");
      const connect = `${dev ? "'self' ws: wss:" : "'self'"} ${cloudHosts}`.trim();
      const policy = [
        "default-src 'self'",
        `script-src ${script}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        `connect-src ${connect}`,
        "media-src 'self' blob:",
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        // frame-ancestors yalnızca HTTP başlığıyla çalışır; sunucuda X-Frame-Options eklenmeli.
      ].join("; ");
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: policy },
          injectTo: "head-prepend",
        },
      ];
    },
  };
}

export default defineConfig({
  // GitHub Pages proje adresi /depo-adi/ biçimindedir. VITE_BASE_PATH ile ayarlanır; yerel geliştirme ve Freebuff aynası için varsayılan '/'.
  base: process.env.VITE_BASE_PATH || "/",
  plugins: [react(), csp()],
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
    // Önizleme alan adı süreç ortamından gelir; depoya yazılmaz.
    allowedHosts: (process.env.VITE_ALLOWED_HOSTS ?? "")
      .split(",")
      .map((host: string) => host.trim())
      .filter(Boolean),
  },
});

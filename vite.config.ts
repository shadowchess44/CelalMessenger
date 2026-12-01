import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  optimizeDeps: {
    esbuildOptions: { target: 'es2022' },
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
    sourcemap: false,
    target: 'es2022',
    outDir: 'dist',
  },
});

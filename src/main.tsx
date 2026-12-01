import React, { useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { localStorageColorSchemeManager, MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import App from './App';
import { initCrypto } from './crypto';
import { useStore } from './store';
import {
  applyPaletteCss,
  buildTheme,
  storePalette,
  type PaletteKey,
} from './theme';
import './index.css';

// Tüm saat metinleri Türkçe locale ile formatlanır (HH:mm).
dayjs.locale('tr');

/** Palet değişimini uygular: CSS değişkenlerini enjekte eder + kalıcı kaydeder. */
function PaletteBridge({ palette }: { palette: PaletteKey }) {
  useEffect(() => {
    applyPaletteCss(palette);
    storePalette(palette);
  }, [palette]);
  return null;
}

/**
 * Uygulama açılışı: ÖNCE libsodium hazır olur (await sodium.ready bir kez),
 * sonra React render edilir. Böylece her kripto çağrısı hazır ortamda çalışır.
 */
async function bootstrap(): Promise<void> {
  await initCrypto();

  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error('#root elementi bulunamadı.');
  }

  function Root(): React.JSX.Element {
    const palette = useStore((s) => s.palette);
    return (
      <React.StrictMode>
        <MantineProvider
          defaultColorScheme="auto"
          colorSchemeManager={localStorageColorSchemeManager({ key: 'celal-theme' })}
          theme={buildTheme(palette)}
        >
          <PaletteBridge palette={palette} />
          <App />
        </MantineProvider>
      </React.StrictMode>
    );
  }

  ReactDOM.createRoot(rootElement).render(<Root />);
}

void bootstrap().catch((err: unknown) => {
  console.error('CelalMesenger başlatılamadı:', err);
  document.body.innerHTML =
    '<p style="color:#fa5252;font-family:sans-serif;padding:2rem;">' +
    'CelalMesenger başlatılamadı. Konsolu (F12) kontrol et.</p>';
});

/**
 * CelalMesenger — renk paleti sistemi.
 *
 * 4 seçenek: "Otomatik" (Mantine varsayılanı, sistem temasını izler),
 * "Koyu", "Açık" ve "Doğa" marka paletleri.
 *
 * Uygulama iki kanaldan yapılır:
 *  1) Mantine tema: accent renkten türetilen `brand` renk skalası
 *     (primaryColor='brand') — tüm buton/ rozet/ vurgu renkleri otomatik uyumlu.
 *  2) CSS değişkenleri enjeksiyonu: body/varsayılan yüzey/kenarlık/yazı
 *     renkleri :root[data-mantine-color-scheme] düzeyinde geçersiz kılınır,
 *     böylece seçilen palet açık/koyu anahtarından BAĞIMSIZ uygulanır.
 *
 * Seçim localStorage'da ('celal-theme-palette') tutulur ve Zustand'a yansıtılır.
 */
import type { MantineThemeOverride } from '@mantine/core';

export type PaletteKey = 'auto' | 'dark' | 'light' | 'nature';

export const PALETTE_STORAGE_KEY = 'celal-theme-palette';

export interface PaletteDef {
  label: string;
  body: string;
  surface: string;
  hover: string;
  border: string;
  text: string;
  accent: string;
}

/** Marka paletleri (belirlenen hex kodları). */
export const PALETTES: Record<Exclude<PaletteKey, 'auto'>, PaletteDef> = {
  dark: {
    label: 'Koyu',
    body: '#0B132B',
    surface: '#1C2541',
    hover: '#263156',
    border: '#3A506B',
    text: '#E8ECF5',
    accent: '#5BC0BE',
  },
  light: {
    label: 'Açık',
    body: '#EEF2F9',
    surface: '#FFFFFF',
    hover: '#E4EAF6',
    border: '#C3D3D9',
    text: '#12203A',
    accent: '#2F39A9',
  },
  nature: {
    label: 'Doğa',
    body: '#28301C',
    surface: '#323D25',
    hover: '#3E4A2C',
    border: '#9A7E3B',
    text: '#EEF0DF',
    accent: '#D2CF9A',
  },
};

/* ---------- hex yardımcıları ---------- */

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number): string =>
    Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** İki hex rengi w ağırlığıyla karıştırır (w=0 → a, w=1 → b). */
function mix(a: string, b: string, w: number): string {
  const [ra, ga, ba] = hexToRgb(a);
  const [rb, gb, bb] = hexToRgb(b);
  return rgbToHex(ra + (rb - ra) * w, ga + (gb - ga) * w, ba + (bb - ba) * w);
}

/** Accent renkten Mantine'in beklediği 10 kademeli brand skalası üretir. */
export function brandShades(accent: string): string[] {
  const shades: string[] = [];
  for (let i = 0; i < 10; i++) {
    if (i < 7) {
      shades.push(mix('#ffffff', accent, (i + 1) / 7));
    } else if (i === 7) {
      shades.push(accent);
    } else {
      shades.push(mix(accent, '#000000', i === 8 ? 0.25 : 0.45));
    }
  }
  return shades;
}

/** Palete göre Mantine tema geçersiz kılması. */
export function buildTheme(palette: PaletteKey): MantineThemeOverride {
  if (palette === 'auto') {
    return {};
  }
  const p = PALETTES[palette];
  return {
    primaryColor: 'brand',
    colors: { brand: brandShades(p.accent) },
    defaultRadius: 'md',
  };
}

const STYLE_ID = 'celal-palette-vars';

/** Paleti CSS değişkenleri olarak enjekte eder; 'auto' ise temizler. */
export function applyPaletteCss(palette: PaletteKey): void {
  let el = document.getElementById(STYLE_ID);
  if (palette === 'auto') {
    el?.remove();
    return;
  }
  const p = PALETTES[palette];
  if (!el) {
    el = document.createElement('style');
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  // Hem dark hem light şema seçicisine uygula → palet şema anahtarından bağımsız.
  el.textContent = `
:root[data-mantine-color-scheme="dark"],
:root[data-mantine-color-scheme="light"] {
  --mantine-color-body: ${p.body};
  --mantine-color-default: ${p.surface};
  --mantine-color-default-hover: ${p.hover};
  --mantine-color-default-border: ${p.border};
  --mantine-color-default-color: ${p.text};
}
`.trim();
}

/** localStorage'dan palet seçimini okur (bozuk değerde 'auto'). */
export function getStoredPalette(): PaletteKey {
  try {
    const v = localStorage.getItem(PALETTE_STORAGE_KEY);
    if (v === 'dark' || v === 'light' || v === 'nature' || v === 'auto') {
      return v;
    }
  } catch {
    /* yok say */
  }
  return 'auto';
}

/** Palet seçimini kalıcı olarak kaydeder. */
export function storePalette(palette: PaletteKey): void {
  try {
    localStorage.setItem(PALETTE_STORAGE_KEY, palette);
  } catch {
    /* yok say */
  }
}

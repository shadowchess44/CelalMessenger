// 7 tema. Renklerin gerçek kaynağı index.css içindeki CSS değişkenleridir.
// Buradaki swatch değerleri yalnızca seçicideki küçük önizleme içindir.

export type ThemeId =
  | "light"
  | "dark"
  | "nature"
  | "gold"
  | "emerald"
  | "copper"
  | "neon";

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  swatch: { bg: string; surface: string; primary: string; text: string };
}

export const THEMES: ThemeDefinition[] = [
  {
    id: "light",
    label: "Kâğıt",
    swatch: { bg: "#f0ebe1", surface: "#fbf8f1", primary: "#0d6b5c", text: "#1a1814" },
  },
  {
    id: "dark",
    label: "Gece",
    swatch: { bg: "#121311", surface: "#1a1b17", primary: "#5eb8a2", text: "#ece8dc" },
  },
  {
    id: "nature",
    label: "Doğa",
    swatch: { bg: "#111813", surface: "#18221a", primary: "#8fbc5a", text: "#e4eade" },
  },
  {
    id: "gold",
    label: "Altın",
    swatch: { bg: "#110f0b", surface: "#191612", primary: "#d6b260", text: "#f0eadb" },
  },
  {
    id: "emerald",
    label: "Zümrüt",
    swatch: { bg: "#0a1412", surface: "#0f1d1a", primary: "#2dbe96", text: "#dbeae5" },
  },
  {
    id: "copper",
    label: "Bakır",
    swatch: { bg: "#140f0c", surface: "#1c1612", primary: "#d68a62", text: "#eee2da" },
  },
  {
    id: "neon",
    label: "Neon",
    swatch: { bg: "#0b0d0d", surface: "#121514", primary: "#c4e248", text: "#e8ece2" },
  },
];

export const THEME_IDS = THEMES.map((t) => t.id);

export function isThemeId(value: string | null): value is ThemeId {
  return value !== null && THEME_IDS.includes(value as ThemeId);
}

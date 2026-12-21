export const AVATAR_EMOJIS = [
  "😀", "😎", "🤓", "🥳", "🤠", "🫡", "🧑‍🎓", "🧑‍🏫",
  "🦊", "🐺", "🐻", "🐼", "🐨", "🦁", "🐯", "🐸",
  "🐵", "🐧", "🦉", "🦅", "🦄", "🐙", "🦋", "🐢",
  "🐲", "🦖", "🐳", "🦈", "🌟", "⚡", "🔥", "❄️",
  "🌙", "☀️", "🌈", "🍀", "🌻", "🍁", "🎯", "🎨",
  "🎮", "🎧", "🎸", "📚", "🔬", "🚀", "🏀", "⚽",
];

export interface AvatarGradient {
  id: string;
  label: string;
  css: string;
}

export const AVATAR_GRADIENTS: AvatarGradient[] = [
  { id: "grad-1", label: "Petrol", css: "linear-gradient(135deg,#0d6b5c,#2a8f7d)" },
  { id: "grad-2", label: "Deniz", css: "linear-gradient(135deg,#1f5c8b,#4a8bb8)" },
  { id: "grad-3", label: "Kiremit", css: "linear-gradient(135deg,#b0602c,#d08a54)" },
  { id: "grad-4", label: "Orman", css: "linear-gradient(135deg,#3f6b3a,#6f9857)" },
  { id: "grad-5", label: "Hardal", css: "linear-gradient(135deg,#b08a2e,#d6b45e)" },
  { id: "grad-6", label: "Zümrüt", css: "linear-gradient(135deg,#0f7a63,#3fa88e)" },
  { id: "grad-7", label: "Bakır", css: "linear-gradient(135deg,#9c5a38,#c07a55)" },
  { id: "grad-8", label: "Gece", css: "linear-gradient(135deg,#23262b,#4b515a)" },
  { id: "grad-9", label: "Gül kurusu", css: "linear-gradient(135deg,#9c4a5c,#c27a88)" },
  { id: "grad-10", label: "Antrasit", css: "linear-gradient(135deg,#2d3033,#5d6266)" },
  { id: "grad-11", label: "Lavanta", css: "linear-gradient(135deg,#5d5680,#8c85ab)" },
  { id: "grad-12", label: "Mercan", css: "linear-gradient(135deg,#b85c4a,#d68a76)" },
  { id: "grad-13", label: "Çivit", css: "linear-gradient(135deg,#2a4a7a,#4f74a8)" },
  { id: "grad-14", label: "Adaçayı", css: "linear-gradient(135deg,#5a7d6b,#8dab99)" },
  { id: "grad-15", label: "Menekşe", css: "linear-gradient(135deg,#5a3f7a,#8a6ba8)" },
  { id: "grad-16", label: "Tuğla", css: "linear-gradient(135deg,#8f3a30,#b85a4c)" },
  { id: "grad-17", label: "Bal", css: "linear-gradient(135deg,#b88a2a,#d6b25a)" },
  { id: "grad-18", label: "Gökyüzü", css: "linear-gradient(135deg,#4a86a8,#7fb3cc)" },
  { id: "grad-19", label: "Kiraz", css: "linear-gradient(135deg,#7a2a3a,#a84a5a)" },
  { id: "grad-20", label: "Zeytin", css: "linear-gradient(135deg,#5e6b3a,#8a965e)" },
  { id: "grad-21", label: "Şeftali", css: "linear-gradient(135deg,#c47850,#dc9e7a)" },
  { id: "grad-22", label: "Grafit", css: "linear-gradient(135deg,#26282a,#55595c)" },
  { id: "grad-23", label: "Buz", css: "linear-gradient(135deg,#6b8a9c,#a3bcc9)" },
  { id: "grad-24", label: "Safir", css: "linear-gradient(135deg,#26305e,#4a5a94)" },
];

export function gradientFor(id: string): string {
  return AVATAR_GRADIENTS.find((item) => item.id === id)?.css ?? AVATAR_GRADIENTS[0].css;
}

export interface StatusMeta {
  label: string;
  hint: string;
  dot: string;
}

export const STATUS_META: Record<string, StatusMeta> = {
  online: { label: "Çevrimiçi", hint: "Mesaj gelir", dot: "bg-success" },
  away: { label: "Uzakta", hint: "Kısa süre yok", dot: "bg-accent" },
  busy: { label: "Meşgul", hint: "Rahatsız etmeyin", dot: "bg-danger" },
  dnd: { label: "Rahatsız etme", hint: "Bildirimleri kapat", dot: "bg-danger" },
  studying: { label: "Ders çalışıyor", hint: "Sınav dönemi", dot: "bg-primary" },
  sleeping: { label: "Uyuyor", hint: "Sonra yazar", dot: "bg-muted" },
  gaming: { label: "Oyunda", hint: "Müsait değil", dot: "bg-accent" },
  listening: { label: "Müzik dinliyor", hint: "Kulaklıkta", dot: "bg-accent" },
  offline: { label: "Çevrimdışı", hint: "Bildirim yok", dot: "bg-muted" },
};

export const STATUS_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(STATUS_META).map(([id, meta]) => [id, meta.label]),
);

export function statusMeta(id: string | undefined): StatusMeta {
  return (id && STATUS_META[id]) || STATUS_META.offline;
}

/** Son görülme zamanına göre bayat oturumları çevrimdışı say. */
export function effectiveStatus(status: string | undefined, lastSeenAt: string | undefined): string {
  const base = status || "offline";
  if (base === "offline") return "offline";
  if (!lastSeenAt) return base;
  const age = Date.now() - new Date(lastSeenAt).getTime();
  if (!Number.isFinite(age) || age > 7 * 60 * 1000) return "offline";
  return base;
}

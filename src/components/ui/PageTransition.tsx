import type { ReactNode } from "react";

// Sayfa sarmalayıcısı. Süs animasyonu yok; yalnızca tek bir kök öğe sağlar.
export function PageTransition({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}

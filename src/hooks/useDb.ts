import { useSyncExternalStore } from "react";
import { getSnapshot, subscribe, type Data } from "../lib/db";

// Veri katmanına abone olur; her değişiklikte yeni anlık görüntü döner.
export function useDb(): Data {
  return useSyncExternalStore(subscribe, getSnapshot);
}

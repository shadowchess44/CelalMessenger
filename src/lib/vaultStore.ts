import type { PrivateKeyVault } from "../types";

const DB_NAME = "celalmessenger";
const STORE = "vaults";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB açılamadı."));
  });
}

export async function saveVault(uid: string, vault: PrivateKeyVault): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(vault, uid);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Anahtar kaydedilemedi."));
  });
  db.close();
}

export async function loadVault(uid: string): Promise<PrivateKeyVault | null> {
  const db = await openDb();
  const result = await new Promise<PrivateKeyVault | null>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(uid);
    request.onsuccess = () => resolve((request.result as PrivateKeyVault | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("Anahtar okunamadı."));
  });
  db.close();
  return result;
}

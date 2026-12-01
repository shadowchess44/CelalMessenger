/**
 * CelalMesenger — IndexedDB'deki şifreli local geçmiş.
 *
 * - idb kütüphanesi, db adı "celalmesenger", store "messages".
 * - Out-of-line key: `${convId}_${msgId}` (ts DEĞİL — ts pending'de null olur).
 * - value: { convId, msgId, from, tsMillis, blob }.
 *   blob = getLocalEncryptionKey(keypair) ile XChaCha'ya şifrelenmiş
 *   JSON { plaintext, from, ts, ct } — random nonce'lu, { n, c } base64 alanları.
 *
 * Anahtar her çağrıda yeniden türetilmez: keypair referansı değişmedikçe
 * modül seviyesinde bellek içinde cache'lenir (diske yazılmaz).
 */
import { openDB, type IDBPDatabase } from 'idb';
import type { KeyPairSet } from './crypto';
import {
  encryptMessage,
  decryptMessage,
  getLocalEncryptionKey,
} from './crypto';

const DB_NAME = 'celalmesenger';
const STORE_NAME = 'messages';
const DB_VERSION = 1;

/** Local geçmişte saklanan bir kaydın şifre çözülmüş görünümü. */
export interface LocalMessage {
  msgId: string;
  convId: string;
  from: string;
  tsMillis: number;
  plaintext: string;
  /** Dedup anahtarı için orijinal ciphertext (base64). */
  ct: string;
}

/** Blob içine şifrelenip yazılan JSON yükü. */
interface BlobPayload {
  plaintext: string;
  from: string;
  ts: number;
  ct: string;
}

/** IndexedDB'de duran kayıt (blob şifreli). */
interface StoredRecord {
  convId: string;
  msgId: string;
  from: string;
  tsMillis: number;
  blob: { n: string; c: string };
}

/** Açık veritabanı promise'i (singleton). */
let dbPromise: Promise<IDBPDatabase> | null = null;

/** Local şifreleme anahtarı cache'i ve hangi keypair'den türetildiği. */
let cachedKey: Uint8Array | null = null;
let cachedKeySource: KeyPairSet | null = null;

/** Veritabanını (lazy) açar; ilk açılışta store'u oluşturur. */
function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      },
    });
  }
  return dbPromise;
}

/** Local şifreleme anahtarını (cache'li) döndürür. */
async function getLocalKey(keypair: KeyPairSet): Promise<Uint8Array> {
  if (cachedKey && cachedKeySource === keypair) {
    return cachedKey;
  }
  cachedKey = await getLocalEncryptionKey(keypair);
  cachedKeySource = keypair;
  return cachedKey;
}

/** Out-of-line kayıt anahtarı: ts DEĞİL, convId + msgId. */
function recordKey(convId: string, msgId: string): string {
  return `${convId}_${msgId}`;
}

/**
 * Onaylanmış bir mesajı local geçmişe ŞİFRELİ yazar.
 * plaintext null ise (çözülemeyen mesaj) boş metin yazılır; dedup ct üzerinden çalışır.
 */
export async function saveLocalMessage(
  keypair: KeyPairSet,
  convId: string,
  msgId: string,
  from: string,
  tsMillis: number,
  plaintext: string,
  ct: string
): Promise<void> {
  const dbp = await getDb();
  const key = await getLocalKey(keypair);
  const payload: BlobPayload = { plaintext, from, ts: tsMillis, ct };
  const encrypted = await encryptMessage(JSON.stringify(payload), key);
  const record: StoredRecord = {
    convId,
    msgId,
    from,
    tsMillis,
    blob: { n: encrypted.nonce, c: encrypted.ct },
  };
  await dbp.put(STORE_NAME, record, recordKey(convId, msgId));
}

/**
 * Bir sohbetin local geçmişini okur ve şifresini çözer.
 * Bozuk/çözülemeyen kayıtlar sessizce atlanır (uygulamayı kilitlemez).
 */
export async function loadLocalMessages(
  keypair: KeyPairSet,
  convId: string
): Promise<LocalMessage[]> {
  const dbp = await getDb();
  const key = await getLocalKey(keypair);
  const out: LocalMessage[] = [];

  const tx = dbp.transaction(STORE_NAME);
  let cursor = await tx.store.openCursor();
  while (cursor) {
    const record = cursor.value as StoredRecord;
    if (record && record.convId === convId) {
      const json = await decryptMessage(record.blob.c, record.blob.n, key);
      if (json) {
        try {
          const payload = JSON.parse(json) as BlobPayload;
          out.push({
            msgId: record.msgId,
            convId,
            from: payload.from,
            tsMillis: payload.ts,
            plaintext: payload.plaintext,
            ct: payload.ct,
          });
        } catch {
          // Bozuk JSON: kaydı atla.
        }
      }
    }
    cursor = await cursor.continue();
  }
  return out;
}

/**
 * Bir sohbetin TÜM local kayıtlarını siler ("sadece bu cihazdan sil" akışı
 * ve karşı taraf sohbeti sildiğinde çağrılır). Şifreleme anahtarı gerekmez.
 */
export async function deleteLocalConversation(convId: string): Promise<void> {
  const dbp = await getDb();
  const tx = dbp.transaction(STORE_NAME, 'readwrite');
  const prefix = `${convId}_`;
  const keysToDelete: IDBValidKey[] = [];

  let cursor = await tx.store.openCursor();
  while (cursor) {
    if (String(cursor.key).startsWith(prefix)) {
      keysToDelete.push(cursor.key);
    }
    cursor = await cursor.continue();
  }
  for (const k of keysToDelete) {
    await tx.store.delete(k);
  }
  await tx.done;
}

/**
 * TÜM local geçmişi siler (IndexedDB veritabanını komple kaldırır).
 * Şifre değiştirme akışında eski anahtarla şifrelenmiş kayıtlar yeni anahtarla
 * çözülemez hâle geleceği için bu cihazdaki geçmişi temizlemek gerekir.
 */
export async function wipeLocalDatabase(): Promise<void> {
  if (dbPromise) {
    const dbp = await dbPromise.catch(() => null);
    if (dbp) dbp.close();
    dbPromise = null;
  }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve(); // başka sekme açıksa sessizce geç
  });
}

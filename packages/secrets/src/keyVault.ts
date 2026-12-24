// Master-key vault (D16). The AES master key is a NON-EXTRACTABLE WebCrypto
// CryptoKey persisted in IndexedDB via structured clone. Key bytes never exist
// in JS memory or in localStorage, so copying storage cannot exfiltrate them.
// Limit: same-origin script can still call decrypt() through the key handle.

const DB_NAME = "lh_secrets_keys";
const DB_STORE = "keys";
const MASTER_ID = "master";

export const LEGACY_MASTER_KEY_STORAGE = "lh_master_key";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
  });
}

function openDb(): Promise<IDBDatabase> {
  const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!idb) {
    return Promise.reject(new Error("IndexedDB unavailable: cannot keep a non-extractable master key"));
  }
  return new Promise((resolve, reject) => {
    const open = idb.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(DB_STORE)) open.result.createObjectStore(DB_STORE);
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error("IndexedDB open failed"));
  });
}

export async function readStoredMasterKey(): Promise<CryptoKey | null> {
  const db = await openDb();
  try {
    const found = await req(db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(MASTER_ID));
    return (found as CryptoKey | undefined) ?? null;
  } finally {
    db.close();
  }
}

/** Insert only if absent; returns the winning key (safe against two tabs racing). */
export async function putMasterKeyIfAbsent(key: CryptoKey): Promise<CryptoKey> {
  const db = await openDb();
  try {
    try {
      await req(db.transaction(DB_STORE, "readwrite").objectStore(DB_STORE).add(key, MASTER_ID));
      return key;
    } catch {
      const existing = await req(db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(MASTER_ID));
      if (existing) return existing as CryptoKey;
      throw new Error("Failed to persist master key");
    }
  } finally {
    db.close();
  }
}

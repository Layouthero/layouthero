// D28: cross-tab hand-over of image bytes for structural clipboard paste.
//
// The OS clipboard JSON carries no asset bytes (ED01/ED02 format, unchanged). Bytes of the LAST
// copy are kept in a small same-origin IndexedDB store keyed by sha256 so another tab of this
// app can paste an image layer. It is a clipboard scratch area, not project storage: each copy
// replaces the previous content, entries expire, and nothing here touches the project or the
// .lhproj format. Bytes are always re-hashed by the caller before they are stored in a project.
import { MAX_ASSET_BYTES } from "@layouthero/core";

export const CLIPBOARD_SHARE_DB = "layouthero-clipboard-share";
const STORE = "assets";
/** One copy may share at most this many bytes in total (each asset is also capped by MAX_ASSET_BYTES). */
export const CLIPBOARD_SHARE_TOTAL_LIMIT = 32 * 1024 * 1024;
/** Shared bytes older than this are ignored on paste. */
export const CLIPBOARD_SHARE_TTL_MS = 24 * 60 * 60 * 1000;

interface ShareRecord {
  sha256: string;
  /** "ok" carries bytes; "too-large" is a marker so paste can explain why bytes are missing. */
  state: "ok" | "too-large";
  mime_type: string;
  byte_size: number;
  bytes?: Uint8Array;
  saved_at: number;
}

export type SharedAssetLookup =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: "missing" | "too-large" | "unavailable" };

export interface ShareAssetInput {
  sha256: string;
  mime_type: string;
  bytes: Uint8Array;
}

export interface ShareResult {
  shared: string[];
  tooLarge: string[];
  /** False when IndexedDB is missing or failed; the same-tab session clipboard still works. */
  available: boolean;
}

let factoryOverride: IDBFactory | null | undefined;
let nowOverride: (() => number) | null = null;

/** Test hook: inject a fake IndexedDB (null = unavailable) and clock. */
export function setClipboardShareEnvForTests(env: { indexedDB?: IDBFactory | null; now?: (() => number) | null } | null): void {
  factoryOverride = env === null ? undefined : env.indexedDB;
  nowOverride = env?.now ?? null;
}

function getFactory(): IDBFactory | null {
  if (factoryOverride !== undefined) return factoryOverride;
  if (typeof indexedDB === "undefined") return null;
  return indexedDB;
}

function now(): number {
  return nowOverride ? nowOverride() : Date.now();
}

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(CLIPBOARD_SHARE_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "sha256" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb open failed"));
    request.onblocked = () => reject(new Error("indexeddb blocked"));
  });
}

function wrap<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb request failed"));
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("indexeddb transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("indexeddb transaction aborted"));
  });
}

/**
 * Replace the shared area with the bytes of the copy just made. Assets over MAX_ASSET_BYTES, or
 * beyond the per-copy total, are recorded as "too-large" markers and reported back.
 */
export async function shareClipboardAssets(assets: readonly ShareAssetInput[]): Promise<ShareResult> {
  const factory = getFactory();
  if (!factory) return { shared: [], tooLarge: [], available: false };
  const records: ShareRecord[] = [];
  const shared: string[] = [];
  const tooLarge: string[] = [];
  let total = 0;
  for (const asset of assets) {
    const size = asset.bytes.byteLength;
    if (size > MAX_ASSET_BYTES || total + size > CLIPBOARD_SHARE_TOTAL_LIMIT) {
      tooLarge.push(asset.sha256);
      records.push({ sha256: asset.sha256, state: "too-large", mime_type: asset.mime_type, byte_size: size, saved_at: now() });
      continue;
    }
    total += size;
    shared.push(asset.sha256);
    records.push({
      sha256: asset.sha256,
      state: "ok",
      mime_type: asset.mime_type,
      byte_size: size,
      bytes: new Uint8Array(asset.bytes),
      saved_at: now(),
    });
  }
  try {
    const db = await openDb(factory);
    try {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const existing = (await wrap(store.getAll())) as ShareRecord[];
      for (const row of existing) store.delete(row.sha256);
      for (const record of records) store.put(record);
      await finished(tx);
    } finally {
      db.close();
    }
    return { shared, tooLarge, available: true };
  } catch {
    return { shared: [], tooLarge: [], available: false };
  }
}

/** Bytes shared by another tab for `sha256`, or the reason there are none. */
export async function loadSharedAsset(sha256: string): Promise<SharedAssetLookup> {
  const factory = getFactory();
  if (!factory) return { ok: false, reason: "unavailable" };
  try {
    const db = await openDb(factory);
    try {
      const tx = db.transaction(STORE, "readonly");
      const row = (await wrap(tx.objectStore(STORE).get(sha256))) as ShareRecord | undefined;
      if (!row) return { ok: false, reason: "missing" };
      if (now() - row.saved_at > CLIPBOARD_SHARE_TTL_MS) return { ok: false, reason: "missing" };
      if (row.state === "too-large") return { ok: false, reason: "too-large" };
      if (!row.bytes) return { ok: false, reason: "missing" };
      return { ok: true, bytes: new Uint8Array(row.bytes) };
    } finally {
      db.close();
    }
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

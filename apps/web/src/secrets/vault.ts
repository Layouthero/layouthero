// D16: passphrase-protected secret vault (API keys for AI profiles).
//
// Design (owner approved):
//  - AES-GCM, 256-bit key, a fresh random 96-bit IV per record.
//  - The key is derived from the user's passphrase with PBKDF2-SHA256, 600 000 iterations and a
//    random 16-byte salt stored with the vault. The passphrase is never stored or logged.
//  - The derived CryptoKey is non-extractable and lives in memory only. Locking (manual, 15 min
//    of inactivity, page hide) drops it. There is no recovery: a forgotten passphrase means the
//    vault is deleted and the keys are entered again.
//  - Records live in their own IndexedDB database. Only ciphertext, IV, id and label are persisted.
//  - Errors never carry a passphrase, a secret value or key material.
//
// Nothing here touches the project / .lhproj format.
import type { LocaleId } from "../i18n/format.ts";

export const VAULT_DB_NAME = "layouthero-secret-vault";
export const VAULT_DB_VERSION = 1;
export const VAULT_META_STORE = "meta";
export const VAULT_SECRETS_STORE = "secrets";
const META_ID = "vault";

/** Key-derivation and cipher parameters, asserted by tests. */
export const VAULT_PARAMS = {
  kdf: "PBKDF2",
  hash: "SHA-256",
  iterations: 600_000,
  saltBytes: 16,
  cipher: "AES-GCM",
  keyBits: 256,
  ivBytes: 12,
} as const;

/** Inactivity before the vault locks itself. */
export const VAULT_AUTO_LOCK_MS = 15 * 60 * 1000;
/** Minimum passphrase length (characters). A hint, not a strength metric. */
export const VAULT_MIN_PASSPHRASE_LENGTH = 12;
export const VAULT_MAX_SECRETS = 100;
export const VAULT_MAX_LABEL_LENGTH = 80;
export const VAULT_MAX_VALUE_LENGTH = 4096;
/** The word the user must type to delete the vault, in the language the vault screen is shown in. */
export const VAULT_DELETE_CONFIRMATION: Record<LocaleId, string> = { en: "DELETE", pl: "USUŃ" };

const VERIFIER_PLAINTEXT = "layouthero-vault-verifier-v1";

export type VaultErrorCode =
  | "LOCKED"
  | "ABSENT"
  | "ALREADY_EXISTS"
  | "WRONG_PASSPHRASE"
  | "PASSPHRASE_TOO_SHORT"
  | "PASSPHRASE_MISMATCH"
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "TAMPERED"
  | "LIMIT"
  | "CONFIRMATION"
  | "STORAGE";

/** Messages are fixed strings: they never include user input, a passphrase or a value. */
export class VaultError extends Error {
  readonly code: VaultErrorCode;
  constructor(code: VaultErrorCode) {
    super(`vault: ${code}`);
    this.name = "VaultError";
    this.code = code;
  }
}

export type VaultState = "absent" | "locked" | "unlocked";

export interface VaultSecretInfo {
  id: string;
  label: string;
  updatedAt: string;
}

interface MetaRecord {
  id: typeof META_ID;
  schema: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  /** base64 */
  salt: string;
  verifierIv: string;
  verifier: string;
  createdAt: string;
}

interface SecretRecord {
  id: string;
  label: string;
  /** base64 */
  iv: string;
  ciphertext: string;
  createdAt: string;
  updatedAt: string;
}

function bytes(input: Uint8Array): BufferSource {
  return input as unknown as BufferSource;
}

function toBase64(input: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < input.length; index += 1) binary += String.fromCharCode(input[index]!);
  return btoa(binary);
}

function fromBase64(input: string): Uint8Array {
  const binary = atob(input);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function aad(id: string): BufferSource {
  return bytes(encoder.encode(`lh-vault:1:${id}`));
}

function req<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("indexeddb transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("indexeddb transaction aborted"));
  });
}

let factoryOverride: IDBFactory | null | undefined;
let iterationsOverride: number | null = null;

/** Tests inject an IndexedDB factory (or `null` = unavailable); `undefined` restores the global. */
export function setVaultEnvForTests(env: { indexedDB?: IDBFactory | null; iterations?: number } | null): void {
  factoryOverride = env === null ? undefined : env.indexedDB;
  iterationsOverride = env?.iterations ?? null;
}

function getFactory(): IDBFactory {
  if (factoryOverride !== undefined) {
    if (factoryOverride === null) throw new VaultError("STORAGE");
    return factoryOverride;
  }
  const global = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!global) throw new VaultError("STORAGE");
  return global;
}

function openDb(): Promise<IDBDatabase> {
  const factory = getFactory();
  return new Promise((resolve, reject) => {
    const request = factory.open(VAULT_DB_NAME, VAULT_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(VAULT_META_STORE)) db.createObjectStore(VAULT_META_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(VAULT_SECRETS_STORE)) db.createObjectStore(VAULT_SECRETS_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb open failed"));
    request.onblocked = () => reject(new Error("indexeddb blocked"));
  });
}

async function withDb<T>(run: (db: IDBDatabase) => Promise<T>): Promise<T> {
  let db: IDBDatabase;
  try {
    db = await openDb();
  } catch (cause) {
    if (cause instanceof VaultError) throw cause;
    throw new VaultError("STORAGE");
  }
  try {
    return await run(db);
  } catch (cause) {
    if (cause instanceof VaultError) throw cause;
    throw new VaultError("STORAGE");
  } finally {
    db.close();
  }
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", bytes(encoder.encode(passphrase.normalize("NFKC"))), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: VAULT_PARAMS.hash, salt: bytes(salt), iterations },
    base,
    { name: VAULT_PARAMS.cipher, length: VAULT_PARAMS.keyBits },
    false, // non-extractable
    ["encrypt", "decrypt"],
  );
}

async function seal(key: CryptoKey, id: string, plain: string): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(VAULT_PARAMS.ivBytes));
  const out = await crypto.subtle.encrypt(
    { name: VAULT_PARAMS.cipher, iv: bytes(iv), additionalData: aad(id) },
    key,
    bytes(encoder.encode(plain)),
  );
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(out)) };
}

async function open(key: CryptoKey, id: string, iv: string, ciphertext: string): Promise<string> {
  const out = await crypto.subtle.decrypt(
    { name: VAULT_PARAMS.cipher, iv: bytes(fromBase64(iv)), additionalData: aad(id) },
    key,
    bytes(fromBase64(ciphertext)),
  );
  return decoder.decode(out);
}

function newId(): string {
  return `sec-${crypto.randomUUID()}`;
}

function validatePassphrase(passphrase: string): void {
  if (typeof passphrase !== "string" || passphrase.length < VAULT_MIN_PASSPHRASE_LENGTH) {
    throw new VaultError("PASSPHRASE_TOO_SHORT");
  }
}

function validateLabel(label: string): string {
  const trimmed = typeof label === "string" ? label.trim() : "";
  if (!trimmed || trimmed.length > VAULT_MAX_LABEL_LENGTH) throw new VaultError("INVALID_INPUT");
  return trimmed;
}

function validateValue(value: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > VAULT_MAX_VALUE_LENGTH) {
    throw new VaultError("INVALID_INPUT");
  }
  return value.trim();
}

type Listener = () => void;

export interface SecretVaultOptions {
  autoLockMs?: number;
}

/**
 * One vault per browser profile. State is `absent` (no meta record), `locked` (meta, no key in
 * memory) or `unlocked`. Every operation that needs the key counts as activity for the idle timer.
 */
export class SecretVault {
  private key: CryptoKey | null = null;
  private state: VaultState = "absent";
  private initialised = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly autoLockMs: number;

  constructor(options: SecretVaultOptions = {}) {
    this.autoLockMs = options.autoLockMs ?? VAULT_AUTO_LOCK_MS;
  }

  /** Cheap synchronous state; call `refresh()` once to learn whether the vault exists. */
  getState(): VaultState {
    return this.state;
  }

  isInitialised(): boolean {
    return this.initialised;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private version = 0;

  /** Changes on every state or content change (a snapshot for `useSyncExternalStore`). */
  getVersion(): number {
    return this.version;
  }

  private emit(): void {
    this.version += 1;
    for (const listener of [...this.listeners]) listener();
  }

  private setState(next: VaultState): void {
    const changed = this.state !== next;
    this.state = next;
    if (changed) this.emit();
  }

  /** Read persisted state: `absent` or `locked` (an unlocked vault stays unlocked). */
  async refresh(): Promise<VaultState> {
    const meta = await this.readMeta();
    this.initialised = true;
    if (!meta) {
      this.dropKey();
      this.setState("absent");
    } else if (this.state === "absent" || !this.key) {
      this.setState("locked");
    }
    this.emit();
    return this.state;
  }

  private async readMeta(): Promise<MetaRecord | null> {
    return withDb(async (db) => {
      const tx = db.transaction(VAULT_META_STORE, "readonly");
      const found = (await req(tx.objectStore(VAULT_META_STORE).get(META_ID))) as MetaRecord | undefined;
      return found ?? null;
    });
  }

  private requireKey(): CryptoKey {
    if (!this.key || this.state !== "unlocked") throw new VaultError("LOCKED");
    this.touch();
    return this.key;
  }

  /** Reset the inactivity timer. A no-op while locked. */
  touch(): void {
    if (this.state !== "unlocked") return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.lock(), this.autoLockMs);
  }

  private dropKey(): void {
    this.key = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.detachActivity();
  }

  // Real user activity (pointer / keyboard) keeps the vault open; hiding or closing the page locks it.
  private readonly onActivity = (): void => this.touch();
  private readonly onPageHide = (): void => this.lock();
  private activityAttached = false;

  private attachActivity(): void {
    if (this.activityAttached || typeof window === "undefined") return;
    this.activityAttached = true;
    window.addEventListener("pointerdown", this.onActivity, true);
    window.addEventListener("keydown", this.onActivity, true);
    window.addEventListener("pagehide", this.onPageHide);
  }

  private detachActivity(): void {
    if (!this.activityAttached || typeof window === "undefined") return;
    this.activityAttached = false;
    window.removeEventListener("pointerdown", this.onActivity, true);
    window.removeEventListener("keydown", this.onActivity, true);
    window.removeEventListener("pagehide", this.onPageHide);
  }

  /** Drop the key from memory. The persisted vault is untouched. */
  lock(): void {
    this.dropKey();
    if (this.state === "unlocked") this.setState("locked");
  }

  private unlockWith(key: CryptoKey): void {
    this.key = key;
    this.state = "unlocked";
    this.attachActivity();
    this.touch();
    this.emit();
  }

  async create(passphrase: string, confirmation: string): Promise<void> {
    validatePassphrase(passphrase);
    if (passphrase !== confirmation) throw new VaultError("PASSPHRASE_MISMATCH");
    if (await this.readMeta()) throw new VaultError("ALREADY_EXISTS");
    const iterations = iterationsOverride ?? VAULT_PARAMS.iterations;
    const salt = crypto.getRandomValues(new Uint8Array(VAULT_PARAMS.saltBytes));
    const key = await deriveKey(passphrase, salt, iterations);
    const verifier = await seal(key, "verifier", VERIFIER_PLAINTEXT);
    const meta: MetaRecord = {
      id: META_ID,
      schema: 1,
      kdf: "PBKDF2-SHA256",
      iterations,
      salt: toBase64(salt),
      verifierIv: verifier.iv,
      verifier: verifier.ciphertext,
      createdAt: new Date().toISOString(),
    };
    await withDb(async (db) => {
      const tx = db.transaction(VAULT_META_STORE, "readwrite");
      const done = txDone(tx);
      tx.objectStore(VAULT_META_STORE).put(meta);
      await done;
    });
    this.initialised = true;
    this.unlockWith(key);
  }

  /** Derive the key for `passphrase` and check it against the stored verifier. */
  private async deriveVerified(passphrase: string, meta: MetaRecord): Promise<CryptoKey> {
    if (typeof passphrase !== "string" || passphrase.length === 0) throw new VaultError("WRONG_PASSPHRASE");
    const key = await deriveKey(passphrase, fromBase64(meta.salt), meta.iterations);
    try {
      const plain = await open(key, "verifier", meta.verifierIv, meta.verifier);
      if (plain !== VERIFIER_PLAINTEXT) throw new Error("verifier mismatch");
    } catch {
      throw new VaultError("WRONG_PASSPHRASE");
    }
    return key;
  }

  async unlock(passphrase: string): Promise<void> {
    const meta = await this.readMeta();
    if (!meta) {
      this.setState("absent");
      throw new VaultError("ABSENT");
    }
    const key = await this.deriveVerified(passphrase, meta);
    this.unlockWith(key);
  }

  async list(): Promise<VaultSecretInfo[]> {
    this.requireKey();
    const rows = await this.readAll();
    return rows
      .map((row) => ({ id: row.id, label: row.label, updatedAt: row.updatedAt }))
      .sort((a, b) => a.label.localeCompare(b.label, "pl") || a.id.localeCompare(b.id));
  }

  private async readAll(): Promise<SecretRecord[]> {
    return withDb(async (db) => {
      const tx = db.transaction(VAULT_SECRETS_STORE, "readonly");
      return (await req(tx.objectStore(VAULT_SECRETS_STORE).getAll())) as SecretRecord[];
    });
  }

  private async readOne(id: string): Promise<SecretRecord | undefined> {
    return withDb(async (db) => {
      const tx = db.transaction(VAULT_SECRETS_STORE, "readonly");
      return (await req(tx.objectStore(VAULT_SECRETS_STORE).get(id))) as SecretRecord | undefined;
    });
  }

  private async writeRecord(record: SecretRecord): Promise<void> {
    await withDb(async (db) => {
      const tx = db.transaction(VAULT_SECRETS_STORE, "readwrite");
      const done = txDone(tx);
      tx.objectStore(VAULT_SECRETS_STORE).put(record);
      await done;
    });
  }

  /** Add a secret; returns its id (a reference that is safe to store elsewhere). */
  async add(label: string, value: string): Promise<string> {
    const key = this.requireKey();
    const cleanLabel = validateLabel(label);
    const cleanValue = validateValue(value);
    if ((await this.readAll()).length >= VAULT_MAX_SECRETS) throw new VaultError("LIMIT");
    const id = newId();
    const sealed = await seal(key, id, cleanValue);
    const now = new Date().toISOString();
    await this.writeRecord({ id, label: cleanLabel, ...sealed, createdAt: now, updatedAt: now });
    this.emit();
    return id;
  }

  /** Replace the value (and optionally the label) of an existing secret under a fresh IV. */
  async replace(id: string, value: string, label?: string): Promise<void> {
    const key = this.requireKey();
    const cleanValue = validateValue(value);
    const existing = await this.readOne(id);
    if (!existing) throw new VaultError("NOT_FOUND");
    const cleanLabel = label === undefined ? existing.label : validateLabel(label);
    const sealed = await seal(key, id, cleanValue);
    await this.writeRecord({ ...existing, label: cleanLabel, ...sealed, updatedAt: new Date().toISOString() });
    this.emit();
  }

  async remove(id: string): Promise<void> {
    this.requireKey();
    await withDb(async (db) => {
      const tx = db.transaction(VAULT_SECRETS_STORE, "readwrite");
      const done = txDone(tx);
      tx.objectStore(VAULT_SECRETS_STORE).delete(id);
      await done;
    });
    this.emit();
  }

  /**
   * Decrypt one secret. Callers use the value immediately (e.g. a request header) and never keep it.
   * A modified ciphertext, IV or id fails authentication and throws `TAMPERED`.
   */
  async reveal(id: string): Promise<string> {
    const key = this.requireKey();
    const record = await this.readOne(id);
    if (!record) throw new VaultError("NOT_FOUND");
    try {
      return await open(key, record.id, record.iv, record.ciphertext);
    } catch {
      throw new VaultError("TAMPERED");
    }
  }

  async has(id: string): Promise<boolean> {
    this.requireKey();
    return (await this.readOne(id)) !== undefined;
  }

  /** Re-encrypt every record under a key from a new passphrase and a new salt, in one transaction. */
  async changePassphrase(current: string, next: string, confirmation: string): Promise<void> {
    validatePassphrase(next);
    if (next !== confirmation) throw new VaultError("PASSPHRASE_MISMATCH");
    this.requireKey();
    const meta = await this.readMeta();
    if (!meta) throw new VaultError("ABSENT");
    const oldKey = await this.deriveVerified(current, meta);
    const rows = await this.readAll();
    const plains: { row: SecretRecord; plain: string }[] = [];
    for (const row of rows) {
      try {
        plains.push({ row, plain: await open(oldKey, row.id, row.iv, row.ciphertext) });
      } catch {
        throw new VaultError("TAMPERED");
      }
    }
    const iterations = iterationsOverride ?? VAULT_PARAMS.iterations;
    const salt = crypto.getRandomValues(new Uint8Array(VAULT_PARAMS.saltBytes));
    const newKey = await deriveKey(next, salt, iterations);
    const verifier = await seal(newKey, "verifier", VERIFIER_PLAINTEXT);
    const updatedAt = new Date().toISOString();
    const resealed: SecretRecord[] = [];
    for (const { row, plain } of plains) {
      resealed.push({ ...row, ...(await seal(newKey, row.id, plain)), updatedAt });
    }
    const nextMeta: MetaRecord = {
      ...meta,
      iterations,
      salt: toBase64(salt),
      verifierIv: verifier.iv,
      verifier: verifier.ciphertext,
    };
    // Meta and all records commit together: a failure leaves the old vault fully readable.
    await withDb(async (db) => {
      const tx = db.transaction([VAULT_META_STORE, VAULT_SECRETS_STORE], "readwrite");
      const done = txDone(tx);
      tx.objectStore(VAULT_META_STORE).put(nextMeta);
      const store = tx.objectStore(VAULT_SECRETS_STORE);
      for (const row of resealed) store.put(row);
      await done;
    });
    this.unlockWith(newKey);
  }

  /** Delete every secret and the vault itself. `locale` is the language whose word the screen asked for. */
  async destroy(confirmation: string, locale: LocaleId): Promise<void> {
    if (confirmation.trim() !== VAULT_DELETE_CONFIRMATION[locale]) throw new VaultError("CONFIRMATION");
    await withDb(async (db) => {
      const tx = db.transaction([VAULT_META_STORE, VAULT_SECRETS_STORE], "readwrite");
      const done = txDone(tx);
      const secrets = tx.objectStore(VAULT_SECRETS_STORE);
      const rows = (await req(secrets.getAll())) as SecretRecord[];
      for (const row of rows) secrets.delete(row.id);
      tx.objectStore(VAULT_META_STORE).delete(META_ID);
      await done;
    });
    this.dropKey();
    this.initialised = true;
    this.setState("absent");
    this.emit();
  }
}

let shared: SecretVault | null = null;

export function getSecretVault(): SecretVault {
  if (!shared) shared = new SecretVault();
  return shared;
}

/** Tests swap or clear the shared vault between cases. */
export function resetSecretVaultForTests(next: SecretVault | null = null): void {
  shared?.lock();
  shared = next;
}

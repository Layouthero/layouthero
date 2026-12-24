// Encrypted secret store — M3-02.
// Uses Web Crypto API (AES-GCM) for encryption at rest.
// Secrets are never stored plaintext and never logged.

import {
  type SecretDraft,
  type SecretEntry,
  type SecretResult,
  type SecretStore,
  type SecretError,
  type SecretErrorCode,
  type SecretScope,
} from "./types";
import { LEGACY_MASTER_KEY_STORAGE, putMasterKeyIfAbsent, readStoredMasterKey } from "./keyVault";

const STORAGE_PREFIX = "lh_secret:";
const ALGORITHM = "AES-GCM";
const KEY_BITS = 256;

function error(code: SecretErrorCode, message: string, details?: Record<string, unknown>): SecretError {
  return { code, message, details };
}

function base64Encode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64Decode(input: string): Uint8Array {
  const binary = atob(input);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toBufferSource(bytes: Uint8Array): BufferSource {
  return bytes as unknown as BufferSource;
}

function getStorageKey(id: string): string {
  return `${STORAGE_PREFIX}${id}`;
}

async function aesDecrypt(key: CryptoKey, entry: SecretEntry): Promise<Uint8Array> {
  const plain = await crypto.subtle.decrypt(
    { name: ALGORITHM, iv: toBufferSource(base64Decode(entry.iv)) },
    key,
    toBufferSource(base64Decode(entry.encryptedValue)),
  );
  return new Uint8Array(plain as ArrayBuffer);
}

async function aesEncrypt(
  key: CryptoKey,
  plain: Uint8Array,
): Promise<{ encrypted: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv: toBufferSource(iv) },
    key,
    toBufferSource(plain),
  );
  return {
    encrypted: base64Encode(new Uint8Array(out as ArrayBuffer)),
    iv: base64Encode(iv),
  };
}

// One-time migration (D16): the legacy base64 key sat next to the ciphertext.
// Import it non-extractable, re-encrypt every entry under the new
// non-extractable key, then delete the legacy key. Idempotent: an entry that
// already decrypts with the new key is skipped, so a crash mid-way resumes.
// The legacy key is only removed when every entry is on the new key.
async function migrateLegacyMasterKey(newKey: CryptoKey): Promise<void> {
  const legacyB64 = localStorage.getItem(LEGACY_MASTER_KEY_STORAGE);
  if (!legacyB64) return;
  let legacyKey: CryptoKey;
  try {
    legacyKey = await crypto.subtle.importKey(
      "raw",
      toBufferSource(base64Decode(legacyB64)),
      { name: ALGORITHM },
      false,
      ["decrypt"],
    );
  } catch {
    return; // unusable legacy key: keep it, do not destroy anything
  }
  let allMigrated = true;
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(STORAGE_PREFIX)) keys.push(k);
  }
  for (const k of keys) {
    const raw = localStorage.getItem(k);
    if (!raw) continue;
    let entry: SecretEntry;
    try {
      entry = JSON.parse(raw) as SecretEntry;
    } catch {
      allMigrated = false;
      continue;
    }
    try {
      await aesDecrypt(newKey, entry);
      continue; // already migrated
    } catch {
      // fall through: still under the legacy key
    }
    try {
      const plain = await aesDecrypt(legacyKey, entry);
      const re = await aesEncrypt(newKey, plain);
      entry.encryptedValue = re.encrypted;
      entry.iv = re.iv;
      localStorage.setItem(k, JSON.stringify(entry));
    } catch {
      allMigrated = false;
    }
  }
  if (allMigrated) localStorage.removeItem(LEGACY_MASTER_KEY_STORAGE);
}

async function getOrCreateMasterKey(): Promise<CryptoKey> {
  let key = await readStoredMasterKey();
  if (!key) {
    const fresh = await crypto.subtle.generateKey(
      { name: ALGORITHM, length: KEY_BITS },
      false, // non-extractable
      ["encrypt", "decrypt"],
    );
    key = await putMasterKeyIfAbsent(fresh);
  }
  await migrateLegacyMasterKey(key);
  return key;
}

export function createEncryptedSecretStore(): SecretStore {
  let masterKey: CryptoKey | null = null;

  async function ensureKey(): Promise<CryptoKey> {
    if (!masterKey) {
      masterKey = await getOrCreateMasterKey();
    }
    return masterKey;
  }

  // Run key setup + legacy migration BEFORE reading entries, so a read-modify-write
  // never persists a stale (pre-migration) ciphertext. Key errors surface later
  // as ENCRYPTION/DECRYPTION_FAILED where the key is really needed.
  async function prepare(): Promise<void> {
    try {
      await ensureKey();
    } catch {
      /* reported by the operation that needs the key */
    }
  }

  async function encrypt(value: string): Promise<{
    encrypted: string;
    salt: string;
    iv: string;
  }> {
    const key = await ensureKey();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(value);
    const encrypted = await crypto.subtle.encrypt(
      { name: ALGORITHM, iv: toBufferSource(iv) },
      key,
      toBufferSource(encoded),
    );
    return {
      encrypted: base64Encode(new Uint8Array(encrypted as ArrayBuffer)),
      salt: base64Encode(salt),
      iv: base64Encode(iv),
    };
  }

  async function decrypt(
    encrypted: string,
    _salt: string,
    iv: string,
  ): Promise<string> {
    const key = await ensureKey();
    const decrypted = await crypto.subtle.decrypt(
      { name: ALGORITHM, iv: toBufferSource(base64Decode(iv)) },
      key,
      toBufferSource(base64Decode(encrypted)),
    );
    return new TextDecoder().decode(new Uint8Array(decrypted as ArrayBuffer));
  }

  function serializeEntry(entry: SecretEntry): string {
    return JSON.stringify(entry);
  }

  function deserializeEntry(raw: string): SecretEntry | null {
    try {
      return JSON.parse(raw) as SecretEntry;
    } catch {
      return null;
    }
  }

  async function store(
    draft: SecretDraft,
  ): Promise<{ ok: true; entry: SecretResult } | { ok: false; error: SecretError }> {
    if (!draft.name || !draft.name.trim()) {
      return { ok: false, error: error("INVALID_INPUT", "Secret name is required") };
    }
    if (!draft.value || !draft.value.trim()) {
      return { ok: false, error: error("INVALID_INPUT", "Secret value is required") };
    }
    if (draft.scope === "project" && !draft.projectId) {
      return {
        ok: false,
        error: error("INVALID_INPUT", "Project ID required for project-scoped secret"),
      };
    }
    if (draft.scope === "endpoint" && !draft.endpoint) {
      return {
        ok: false,
        error: error("INVALID_INPUT", "Endpoint required for endpoint-scoped secret"),
      };
    }

    try {
      const { encrypted, salt, iv } = await encrypt(draft.value);
      const now = new Date().toISOString();
      const id = `secret-${crypto.randomUUID?.() ?? createIdFallback()}`;

      const entry: SecretEntry = {
        id,
        name: draft.name.trim(),
        kind: draft.kind,
        scope: draft.scope,
        projectId: draft.projectId,
        endpoint: draft.endpoint,
        encryptedValue: encrypted,
        salt,
        iv,
        createdAt: now,
        expiresAt: draft.expiresAt,
        revoked: false,
        metadata: draft.metadata ?? {},
      };

      localStorage.setItem(getStorageKey(id), serializeEntry(entry));

      return {
        ok: true,
        entry: {
          id,
          name: entry.name,
          kind: entry.kind,
          scope: entry.scope,
          projectId: entry.projectId,
          endpoint: entry.endpoint,
          createdAt: entry.createdAt,
          revoked: false,
          metadata: entry.metadata,
        },
      };
    } catch (cause) {
      return {
        ok: false,
        error: error("ENCRYPTION_FAILED", "Failed to encrypt secret", {
          cause: String(cause),
        }),
      };
    }
  }

  async function get(
    id: string,
  ): Promise<{ ok: true; entry: SecretResult } | { ok: false; error: SecretError }> {
    await prepare();
    const raw = localStorage.getItem(getStorageKey(id));
    if (!raw) {
      return { ok: false, error: error("SECRET_NOT_FOUND", `Secret "${id}" not found`) };
    }

    const entry = deserializeEntry(raw);
    if (!entry) {
      return { ok: false, error: error("STORAGE_ERROR", "Failed to deserialize secret entry") };
    }

    if (entry.revoked) {
      return {
        ok: false,
        error: error("SECRET_REVOKED", `Secret "${id}" is revoked`),
      };
    }

    if (entry.expiresAt && new Date(entry.expiresAt) < new Date()) {
      return { ok: false, error: error("SECRET_EXPIRED", `Secret "${id}" has expired`) };
    }

    try {
      const value = await decrypt(entry.encryptedValue, entry.salt, entry.iv);
      entry.lastAccessedAt = new Date().toISOString();
      localStorage.setItem(getStorageKey(id), serializeEntry(entry));

      return {
        ok: true,
        entry: {
          id: entry.id,
          name: entry.name,
          kind: entry.kind,
          scope: entry.scope,
          projectId: entry.projectId,
          endpoint: entry.endpoint,
          createdAt: entry.createdAt,
          rotatedAt: entry.rotatedAt,
          expiresAt: entry.expiresAt,
          revoked: entry.revoked,
          lastAccessedAt: entry.lastAccessedAt,
          metadata: entry.metadata,
          value,
        },
      };
    } catch (cause) {
      return {
        ok: false,
        error: error("DECRYPTION_FAILED", "Failed to decrypt secret", {
          cause: String(cause),
        }),
      };
    }
  }

  async function list(): Promise<SecretResult[]> {
    const results: SecretResult[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
      const entry = deserializeEntry(localStorage.getItem(key)!);
      if (!entry) continue;
      results.push({
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        scope: entry.scope,
        projectId: entry.projectId,
        endpoint: entry.endpoint,
        createdAt: entry.createdAt,
        rotatedAt: entry.rotatedAt,
        expiresAt: entry.expiresAt,
        revoked: entry.revoked,
        lastAccessedAt: entry.lastAccessedAt,
        metadata: entry.metadata,
      });
    }
    return results.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async function listByScope(
    scope: SecretScope,
    projectId?: string,
    endpoint?: string,
  ): Promise<SecretResult[]> {
    const all = await list();
    return all.filter((entry) => {
      if (entry.scope !== scope) return false;
      if (projectId && entry.projectId !== projectId) return false;
      if (endpoint && entry.endpoint !== endpoint) return false;
      return true;
    });
  }

  async function update(
    id: string,
    draft: Partial<SecretDraft>,
  ): Promise<{ ok: true; entry: SecretResult } | { ok: false; error: SecretError }> {
    await prepare();
    const raw = localStorage.getItem(getStorageKey(id));
    if (!raw) {
      return { ok: false, error: error("SECRET_NOT_FOUND", `Secret "${id}" not found`) };
    }

    const entry = deserializeEntry(raw);
    if (!entry) {
      return { ok: false, error: error("STORAGE_ERROR", "Failed to deserialize secret entry") };
    }

    if (entry.revoked) {
      return { ok: false, error: error("SECRET_REVOKED", `Secret "${id}" is revoked`) };
    }

    if (draft.value !== undefined && draft.value.trim()) {
      try {
        const result = await encrypt(draft.value);
        entry.encryptedValue = result.encrypted;
        entry.salt = result.salt;
        entry.iv = result.iv;
        entry.rotatedAt = new Date().toISOString();
      } catch (cause) {
        return {
          ok: false,
          error: error("ENCRYPTION_FAILED", "Failed to re-encrypt secret", {
            cause: String(cause),
          }),
        };
      }
    }

    if (draft.name !== undefined) entry.name = draft.name.trim();
    if (draft.kind !== undefined) entry.kind = draft.kind;
    if (draft.scope !== undefined) entry.scope = draft.scope;
    if (draft.projectId !== undefined) entry.projectId = draft.projectId;
    if (draft.endpoint !== undefined) entry.endpoint = draft.endpoint;
    if (draft.expiresAt !== undefined) entry.expiresAt = draft.expiresAt;
    if (draft.metadata !== undefined) entry.metadata = draft.metadata;

    localStorage.setItem(getStorageKey(id), serializeEntry(entry));

    return {
      ok: true,
      entry: {
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        scope: entry.scope,
        projectId: entry.projectId,
        endpoint: entry.endpoint,
        createdAt: entry.createdAt,
        rotatedAt: entry.rotatedAt,
        expiresAt: entry.expiresAt,
        revoked: entry.revoked,
        lastAccessedAt: entry.lastAccessedAt,
        metadata: entry.metadata,
      },
    };
  }

  async function revoke(
    id: string,
    reason?: string,
  ): Promise<{ ok: true } | { ok: false; error: SecretError }> {
    await prepare();
    const raw = localStorage.getItem(getStorageKey(id));
    if (!raw) {
      return { ok: false, error: error("SECRET_NOT_FOUND", `Secret "${id}" not found`) };
    }

    const entry = deserializeEntry(raw);
    if (!entry) {
      return { ok: false, error: error("STORAGE_ERROR", "Failed to deserialize secret entry") };
    }

    entry.revoked = true;
    entry.revokedAt = new Date().toISOString();
    entry.revokeReason = reason;

    localStorage.setItem(getStorageKey(id), serializeEntry(entry));

    return { ok: true };
  }

  async function _delete(
    id: string,
  ): Promise<{ ok: true } | { ok: false; error: SecretError }> {
    const raw = localStorage.getItem(getStorageKey(id));
    if (!raw) {
      return { ok: false, error: error("SECRET_NOT_FOUND", `Secret "${id}" not found`) };
    }
    localStorage.removeItem(getStorageKey(id));
    return { ok: true };
  }

  async function deleteByScope(
    scope: SecretScope,
    projectId?: string,
    endpoint?: string,
  ): Promise<{ ok: true; deleted: number } | { ok: false; error: SecretError }> {
    if (scope === "project" && !projectId) {
      return {
        ok: false,
        error: error("INVALID_INPUT", "Project ID required to delete project-scoped secrets"),
      };
    }
    if (scope === "endpoint" && !endpoint) {
      return {
        ok: false,
        error: error("INVALID_INPUT", "Endpoint required to delete endpoint-scoped secrets"),
      };
    }
    const matches = await listByScope(scope, projectId, endpoint);
    for (const entry of matches) {
      localStorage.removeItem(getStorageKey(entry.id));
    }
    return { ok: true, deleted: matches.length };
  }

  async function exists(id: string): Promise<boolean> {
    const raw = localStorage.getItem(getStorageKey(id));
    if (!raw) return false;
    const entry = deserializeEntry(raw);
    if (!entry) return false;
    if (entry.revoked) return false;
    if (entry.expiresAt && new Date(entry.expiresAt) < new Date()) return false;
    return true;
  }

  function dispose(): void {
    masterKey = null;
  }

  return {
    store,
    get,
    list,
    listByScope,
    update,
    revoke,
    delete: _delete,
    deleteByScope,
    exists,
    dispose,
  };
}

function createIdFallback(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return base64Encode(bytes).replace(/[+/=]/g, "").slice(0, 22);
}

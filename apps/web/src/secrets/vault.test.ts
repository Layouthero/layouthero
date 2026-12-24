/**
 * @vitest-environment node
 */
// D16 passphrase vault: crypto parameters, round-trip, wrong passphrase, tamper detection,
// change-passphrase, auto-lock and "no plaintext in IndexedDB". Fake secrets and passphrases only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockIndexedDbEnvironment } from "../storage/__tests__/mockIndexedDb.ts";
import {
  SecretVault,
  VAULT_AUTO_LOCK_MS,
  VAULT_DB_NAME,
  VAULT_DELETE_CONFIRMATION,
  VAULT_META_STORE,
  VAULT_PARAMS,
  VAULT_SECRETS_STORE,
  VaultError,
  setVaultEnvForTests,
} from "./vault.ts";

const FAKE_SECRET = "sk-test-FAKE-d16-vault-0000000000000000";
const PASS = "fake passphrase one 123";
const PASS_2 = "fake passphrase two 456";

let env: MockIndexedDbEnvironment;

beforeEach(() => {
  env = new MockIndexedDbEnvironment();
  // A low iteration count keeps the suite fast; the production parameters are asserted separately.
  setVaultEnvForTests({ indexedDB: env.factory, iterations: 1000 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setVaultEnvForTests(null);
});

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof VaultError ? error.code : `other:${String(error)}`;
  }
  return "no-error";
}

function rawDump(): string {
  const rows: unknown[] = [];
  for (const store of [VAULT_META_STORE, VAULT_SECRETS_STORE]) {
    for (const key of env.readRawStoreKeys(VAULT_DB_NAME, store)) rows.push(env.readRawRecord(VAULT_DB_NAME, store, key));
  }
  return JSON.stringify(rows);
}

describe("key derivation and cipher parameters", () => {
  it("uses PBKDF2-SHA256, 600 000 iterations, a 16-byte salt and a non-extractable AES-GCM-256 key", async () => {
    setVaultEnvForTests({ indexedDB: env.factory }); // production iteration count
    const spy = vi.spyOn(crypto.subtle, "deriveKey");
    const vault = new SecretVault();
    await vault.create(PASS, PASS);

    expect(VAULT_PARAMS).toMatchObject({ kdf: "PBKDF2", hash: "SHA-256", iterations: 600_000, saltBytes: 16, cipher: "AES-GCM", keyBits: 256, ivBytes: 12 });
    expect(spy).toHaveBeenCalledTimes(1);
    const [algorithm, , derived, extractable, usages] = spy.mock.calls[0]!;
    const kdf = algorithm as Pbkdf2Params;
    expect(kdf.name).toBe("PBKDF2");
    expect(kdf.hash).toBe("SHA-256");
    expect(kdf.iterations).toBe(600_000);
    expect((kdf.salt as Uint8Array).byteLength).toBe(16);
    expect(derived).toEqual({ name: "AES-GCM", length: 256 });
    expect(extractable).toBe(false);
    expect(usages).toEqual(["encrypt", "decrypt"]);
    const key = (await spy.mock.results[0]!.value) as CryptoKey;
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();

    const meta = env.readRawRecord(VAULT_DB_NAME, VAULT_META_STORE, "vault") as { iterations: number; salt: string };
    expect(meta.iterations).toBe(600_000);
    expect(atob(meta.salt).length).toBe(16);
  });

  it("uses a fresh random 96-bit IV per record, even for equal values", async () => {
    const vault = new SecretVault();
    await vault.create(PASS, PASS);
    await vault.add("a", FAKE_SECRET);
    await vault.add("b", FAKE_SECRET);
    const rows = env
      .readRawStoreKeys(VAULT_DB_NAME, VAULT_SECRETS_STORE)
      .map((key) => env.readRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, key) as { iv: string; ciphertext: string });
    expect(rows).toHaveLength(2);
    expect(atob(rows[0]!.iv).length).toBe(12);
    expect(rows[0]!.iv).not.toBe(rows[1]!.iv);
    expect(rows[0]!.ciphertext).not.toBe(rows[1]!.ciphertext);
  });

  it("rejects a short passphrase and a mismatched confirmation", async () => {
    const vault = new SecretVault();
    expect(await code(vault.create("short", "short"))).toBe("PASSPHRASE_TOO_SHORT");
    expect(await code(vault.create(PASS, `${PASS}x`))).toBe("PASSPHRASE_MISMATCH");
    expect(await vault.refresh()).toBe("absent");
  });
});

describe("round-trip, wrong passphrase, tampering", () => {
  it("encrypts and decrypts a value; locked vault reveals nothing", async () => {
    const vault = new SecretVault();
    await vault.create(PASS, PASS);
    const id = await vault.add("Ollama", FAKE_SECRET);
    expect(await vault.reveal(id)).toBe(FAKE_SECRET);
    expect(await vault.list()).toEqual([expect.objectContaining({ id, label: "Ollama" })]);

    vault.lock();
    expect(vault.getState()).toBe("locked");
    expect(await code(vault.reveal(id))).toBe("LOCKED");
    expect(await code(vault.list())).toBe("LOCKED");
    expect(await code(vault.add("x", FAKE_SECRET))).toBe("LOCKED");
  });

  it("a second instance (a reload) starts locked and unlocks with the same passphrase", async () => {
    const first = new SecretVault();
    await first.create(PASS, PASS);
    const id = await first.add("Ollama", FAKE_SECRET);

    const second = new SecretVault();
    expect(await second.refresh()).toBe("locked");
    expect(await code(second.reveal(id))).toBe("LOCKED");
    await second.unlock(PASS);
    expect(second.getState()).toBe("unlocked");
    expect(await second.reveal(id)).toBe(FAKE_SECRET);
  });

  it("a wrong passphrase gives a clean WRONG_PASSPHRASE error that leaks nothing", async () => {
    const first = new SecretVault();
    await first.create(PASS, PASS);
    await first.add("Ollama", FAKE_SECRET);
    const second = new SecretVault();
    await second.refresh();
    let caught: unknown;
    try {
      await second.unlock("definitely the wrong one");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(VaultError);
    expect((caught as VaultError).code).toBe("WRONG_PASSPHRASE");
    const text = `${(caught as Error).message} ${(caught as Error).stack ?? ""}`;
    expect(text).not.toContain("definitely the wrong one");
    expect(text).not.toContain(FAKE_SECRET);
    expect(second.getState()).toBe("locked");
  });

  it("detects a modified ciphertext, a modified IV and a record moved under another id", async () => {
    const vault = new SecretVault();
    await vault.create(PASS, PASS);
    const id = await vault.add("Ollama", FAKE_SECRET);
    const other = await vault.add("Other", "sk-test-FAKE-other-000000000000");
    const original = env.readRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, id) as { ciphertext: string; iv: string };

    const flip = (b64: string) => {
      const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      raw[0] = raw[0]! ^ 0x01;
      return btoa(String.fromCharCode(...raw));
    };
    env.corruptRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, id, { ...(original as object), id, label: "Ollama", ciphertext: flip(original.ciphertext) });
    expect(await code(vault.reveal(id))).toBe("TAMPERED");

    env.corruptRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, id, { ...(original as object), id, label: "Ollama", iv: flip(original.iv) });
    expect(await code(vault.reveal(id))).toBe("TAMPERED");

    // Valid ciphertext of record `id` copied under another id fails: the id is authenticated data.
    env.corruptRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, other, { ...(original as object), id: other, label: "Other" });
    expect(await code(vault.reveal(other))).toBe("TAMPERED");
  });
});

describe("change passphrase", () => {
  it("re-encrypts every record under a new salt and IV; old passphrase stops working", async () => {
    const vault = new SecretVault();
    await vault.create(PASS, PASS);
    const a = await vault.add("A", FAKE_SECRET);
    const b = await vault.add("B", "sk-test-FAKE-second-0000000000");
    const before = rawDump();
    const metaBefore = env.readRawRecord(VAULT_DB_NAME, VAULT_META_STORE, "vault") as { salt: string };
    const cipherBefore = (env.readRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, a) as { ciphertext: string }).ciphertext;

    expect(await code(vault.changePassphrase("wrong current pass", PASS_2, PASS_2))).toBe("WRONG_PASSPHRASE");
    expect(await code(vault.changePassphrase(PASS, "short", "short"))).toBe("PASSPHRASE_TOO_SHORT");
    expect(rawDump()).toBe(before); // failed attempts change nothing

    await vault.changePassphrase(PASS, PASS_2, PASS_2);
    expect(vault.getState()).toBe("unlocked");
    expect(await vault.reveal(a)).toBe(FAKE_SECRET);
    expect(await vault.reveal(b)).toBe("sk-test-FAKE-second-0000000000");

    const metaAfter = env.readRawRecord(VAULT_DB_NAME, VAULT_META_STORE, "vault") as { salt: string };
    expect(metaAfter.salt).not.toBe(metaBefore.salt);
    expect((env.readRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, a) as { ciphertext: string }).ciphertext).not.toBe(cipherBefore);
    expect(rawDump()).not.toContain(FAKE_SECRET);

    const reload = new SecretVault();
    await reload.refresh();
    expect(await code(reload.unlock(PASS))).toBe("WRONG_PASSPHRASE");
    await reload.unlock(PASS_2);
    expect(await reload.reveal(a)).toBe(FAKE_SECRET);
  });
});

describe("auto-lock (fake timers)", () => {
  it("locks after 15 minutes of inactivity and drops the key", async () => {
    vi.useFakeTimers();
    const vault = new SecretVault();
    await vault.create(PASS, PASS);
    const id = await vault.add("A", FAKE_SECRET);
    expect(VAULT_AUTO_LOCK_MS).toBe(15 * 60 * 1000);

    await vi.advanceTimersByTimeAsync(VAULT_AUTO_LOCK_MS - 1000);
    expect(vault.getState()).toBe("unlocked");
    await vi.advanceTimersByTimeAsync(1000);
    expect(vault.getState()).toBe("locked");
    expect(await code(vault.reveal(id))).toBe("LOCKED");
  });

  it("activity (touch or any operation) restarts the idle countdown", async () => {
    vi.useFakeTimers();
    const vault = new SecretVault();
    await vault.create(PASS, PASS);
    const id = await vault.add("A", FAKE_SECRET);
    await vi.advanceTimersByTimeAsync(VAULT_AUTO_LOCK_MS - 1000);
    expect(await vault.reveal(id)).toBe(FAKE_SECRET); // activity
    await vi.advanceTimersByTimeAsync(VAULT_AUTO_LOCK_MS - 1000);
    expect(vault.getState()).toBe("unlocked");
    vault.touch();
    await vi.advanceTimersByTimeAsync(VAULT_AUTO_LOCK_MS - 1000);
    expect(vault.getState()).toBe("unlocked");
    await vi.advanceTimersByTimeAsync(1000);
    expect(vault.getState()).toBe("locked");
  });

  it("manual lock cancels the timer and notifies subscribers", async () => {
    vi.useFakeTimers();
    const vault = new SecretVault();
    await vault.create(PASS, PASS);
    const seen: string[] = [];
    vault.subscribe(() => seen.push(vault.getState()));
    vault.lock();
    expect(seen).toContain("locked");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("no plaintext in IndexedDB", () => {
  it("raw records contain neither the secret value nor the passphrase", async () => {
    const vault = new SecretVault();
    await vault.create(PASS, PASS);
    await vault.add("Ollama", FAKE_SECRET);
    await vault.replace((await vault.list())[0]!.id, `${FAKE_SECRET}-rotated`);
    const dump = rawDump();
    expect(dump.length).toBeGreaterThan(100);
    expect(dump).not.toContain(FAKE_SECRET);
    expect(dump).not.toContain("FAKE-d16");
    expect(dump).not.toContain(PASS);
    expect(dump).toContain("Ollama"); // labels are the only readable field
    for (const key of env.readRawStoreKeys(VAULT_DB_NAME, VAULT_SECRETS_STORE)) {
      expect(Object.keys(env.readRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, key) as object).sort()).toEqual(
        ["ciphertext", "createdAt", "id", "iv", "label", "updatedAt"],
      );
    }
  });

  it("fails closed when IndexedDB is unavailable (no plaintext fallback)", async () => {
    setVaultEnvForTests({ indexedDB: null, iterations: 1000 });
    const vault = new SecretVault();
    expect(await code(vault.create(PASS, PASS))).toBe("STORAGE");
    expect(vault.getState()).toBe("absent");
  });
});

describe("replace, remove, destroy", () => {
  it("replaces a value under a fresh IV, removes a record, and destroy needs the typed confirmation", async () => {
    const vault = new SecretVault();
    await vault.create(PASS, PASS);
    const id = await vault.add("A", FAKE_SECRET);
    const ivBefore = (env.readRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, id) as { iv: string }).iv;
    await vault.replace(id, "sk-test-FAKE-replaced-00000000");
    expect(await vault.reveal(id)).toBe("sk-test-FAKE-replaced-00000000");
    expect((env.readRawRecord(VAULT_DB_NAME, VAULT_SECRETS_STORE, id) as { iv: string }).iv).not.toBe(ivBefore);
    expect(await code(vault.replace("missing", "x"))).toBe("NOT_FOUND");

    expect(await code(vault.destroy("tak", "pl"))).toBe("CONFIRMATION");
    // Only the word of the language on the screen counts.
    expect(await code(vault.destroy(VAULT_DELETE_CONFIRMATION.en, "pl"))).toBe("CONFIRMATION");
    expect(await code(vault.destroy(VAULT_DELETE_CONFIRMATION.pl, "en"))).toBe("CONFIRMATION");
    expect(vault.getState()).toBe("unlocked");

    await vault.remove(id);
    expect(await vault.list()).toEqual([]);
    await vault.add("B", FAKE_SECRET);
    await vault.destroy(VAULT_DELETE_CONFIRMATION.pl, "pl");
    expect(vault.getState()).toBe("absent");
    expect(env.readRawStoreKeys(VAULT_DB_NAME, VAULT_SECRETS_STORE)).toEqual([]);
    expect(env.readRawStoreKeys(VAULT_DB_NAME, VAULT_META_STORE)).toEqual([]);
    expect(await new SecretVault().refresh()).toBe("absent");
  });
});

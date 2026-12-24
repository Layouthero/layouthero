// D16 — master key must be a non-extractable CryptoKey in IndexedDB, never
// base64 in localStorage next to the ciphertext. Fake keys/values only.
import { beforeEach, describe, expect, it } from "vitest";
import { createEncryptedSecretStore } from "./index";
import { installFakeIndexedDb, peekStoredKeys, resetFakeIndexedDb } from "./testIndexedDb";

const lsMap = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (k: string) => lsMap.get(k) ?? null,
    setItem: (k: string, v: string) => void lsMap.set(k, v),
    removeItem: (k: string) => void lsMap.delete(k),
    clear: () => lsMap.clear(),
    get length() { return lsMap.size; },
    key: (i: number) => Array.from(lsMap.keys())[i] ?? null,
  },
  writable: true,
});

const VALUE = "sk-test-d16-synthetic-0001";
const draft = { name: "d16", kind: "api_key" as const, scope: "global" as const, value: VALUE };

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

beforeEach(() => {
  lsMap.clear();
  resetFakeIndexedDb();
  installFakeIndexedDb();
});

describe("D16 master key storage", () => {
  it("does not write any key material to localStorage", async () => {
    const s = createEncryptedSecretStore();
    const r = await s.store(draft);
    expect(r.ok).toBe(true);
    expect(localStorage.getItem("lh_master_key")).toBeNull();
    const keys = Array.from(lsMap.keys());
    expect(keys.every((k) => k.startsWith("lh_secret:"))).toBe(true);
  });

  it("persists a non-extractable AES-GCM CryptoKey in IndexedDB", async () => {
    const s = createEncryptedSecretStore();
    await s.store(draft);
    const stored = peekStoredKeys() as CryptoKey[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.extractable).toBe(false);
    expect(stored[0]!.algorithm.name).toBe("AES-GCM");
    await expect(crypto.subtle.exportKey("raw", stored[0]!)).rejects.toThrow();
  });

  it("a second store instance reuses the key and decrypts", async () => {
    const a = createEncryptedSecretStore();
    const r = await a.store(draft);
    if (!r.ok) throw new Error("store failed");
    const b = createEncryptedSecretStore();
    const got = await b.get(r.entry.id);
    expect(got.ok && got.entry.value).toBe(VALUE);
    expect(peekStoredKeys()).toHaveLength(1);
  });

  it("fails closed (no localStorage key fallback) when IndexedDB is missing", async () => {
    Object.defineProperty(globalThis, "indexedDB", { value: undefined, writable: true, configurable: true });
    const r = await createEncryptedSecretStore().store(draft);
    expect(r.ok).toBe(false);
    expect(localStorage.getItem("lh_master_key")).toBeNull();
  });
});

describe("D16 legacy migration", () => {
  async function seedLegacy(values: string[]) {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const legacyB64 = b64(raw);
    const key = await crypto.subtle.importKey("raw", raw as unknown as BufferSource, "AES-GCM", false, ["encrypt"]);
    localStorage.setItem("lh_master_key", legacyB64);
    const ids: string[] = [];
    const cipher: string[] = [];
    for (const [i, v] of values.entries()) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const enc = new Uint8Array(
        await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as unknown as BufferSource }, key, new TextEncoder().encode(v)),
      );
      const id = `secret-legacy-${i}`;
      ids.push(id);
      cipher.push(b64(enc));
      localStorage.setItem(
        `lh_secret:${id}`,
        JSON.stringify({
          id, name: `n${i}`, kind: "api_key", scope: "global", encryptedValue: b64(enc),
          salt: b64(new Uint8Array(16)), iv: b64(iv), createdAt: `2026-01-0${i + 1}T00:00:00.000Z`,
          revoked: false, metadata: {},
        }),
      );
    }
    return { raw, legacyB64, ids, cipher };
  }

  it("re-encrypts under the new key, keeps values readable, deletes lh_master_key", async () => {
    const { raw, ids, cipher } = await seedLegacy(["fake-one", "fake-two"]);
    const s = createEncryptedSecretStore();
    const g0 = await s.get(ids[0]!);
    const g1 = await s.get(ids[1]!);
    expect(g0.ok && g0.entry.value).toBe("fake-one");
    expect(g1.ok && g1.entry.value).toBe("fake-two");
    expect(localStorage.getItem("lh_master_key")).toBeNull();

    // ciphertext changed and the old key no longer opens it
    const entry = JSON.parse(localStorage.getItem(`lh_secret:${ids[0]}`)!);
    expect(entry.encryptedValue).not.toBe(cipher[0]);
    const old = await crypto.subtle.importKey("raw", raw as unknown as BufferSource, "AES-GCM", false, ["decrypt"]);
    await expect(
      crypto.subtle.decrypt(
        { name: "AES-GCM", iv: unb64(entry.iv) as unknown as BufferSource }, old, unb64(entry.encryptedValue) as unknown as BufferSource,
      ),
    ).rejects.toThrow();
    const stored = peekStoredKeys() as CryptoKey[];
    expect(stored[0]!.extractable).toBe(false);
  });

  it("keeps the legacy key when an entry cannot be migrated (no data loss)", async () => {
    const { legacyB64, ids } = await seedLegacy(["fake-one"]);
    localStorage.setItem("lh_secret:secret-broken", JSON.stringify({
      id: "secret-broken", name: "x", kind: "api_key", scope: "global", encryptedValue: "AAAA",
      salt: "", iv: b64(new Uint8Array(12)), createdAt: "2026-01-09T00:00:00.000Z", revoked: false, metadata: {},
    }));
    const s = createEncryptedSecretStore();
    const g = await s.get(ids[0]!);
    expect(g.ok && g.entry.value).toBe("fake-one");
    expect(localStorage.getItem("lh_master_key")).toBe(legacyB64);
  });

  it("resumes an interrupted migration (new key exists, entries still legacy)", async () => {
    const { ids } = await seedLegacy(["fake-one"]);
    // first instance creates the IDB key but we simulate a crash by restoring the legacy entry afterwards
    const snapshot = localStorage.getItem(`lh_secret:${ids[0]}`)!;
    const legacyB64 = localStorage.getItem("lh_master_key")!;
    const first = createEncryptedSecretStore();
    await first.get(ids[0]!);
    localStorage.setItem(`lh_secret:${ids[0]}`, snapshot);
    localStorage.setItem("lh_master_key", legacyB64);
    const second = createEncryptedSecretStore();
    const g = await second.get(ids[0]!);
    expect(g.ok && g.entry.value).toBe("fake-one");
    expect(localStorage.getItem("lh_master_key")).toBeNull();
  });
});

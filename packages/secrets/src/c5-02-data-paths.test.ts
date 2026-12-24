// C5-02 — delete/export data paths: scoped deletion limited to the indicated
// project, and diagnostics export that never carries secret values.
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { installFakeIndexedDb } from "./testIndexedDb";
import { createEncryptedSecretStore } from "./index";

// Mock localStorage for Node/vitest environment (same pattern as secrets.test.ts).
const localStorageMock = (() => {
  const store = new Map<string, string>();
  return {
    getItem: (key: string): string | null => store.get(key) ?? null,
    setItem: (key: string, value: string): void => { store.set(key, value); },
    removeItem: (key: string): void => { store.delete(key); },
    clear: (): void => { store.clear(); },
    get length(): number { return store.size; },
    key: (index: number): string | null => {
      const arr = Array.from(store.keys());
      return index >= 0 && index < arr.length ? arr[index] : null;
    },
  };
})();
Object.defineProperty(globalThis, "localStorage", { value: localStorageMock, writable: true });
// D16: master key now lives in IndexedDB; Node has none, so install the in-memory fake.
installFakeIndexedDb();

const SECRET_VALUE = "sk-test-c5-02-synthetic-value-123456";

describe("C5-02 delete/export data paths", () => {
  let store: ReturnType<typeof createEncryptedSecretStore>;

  beforeEach(() => {
    localStorage.clear();
    store = createEncryptedSecretStore();
  });

  afterEach(() => {
    store.dispose();
    localStorage.clear();
  });

  it("deleteByScope removes only the indicated project's secrets", async () => {
    const a = await store.store({ name: "a", kind: "api_key", scope: "project", projectId: "proj-1", value: SECRET_VALUE });
    const b = await store.store({ name: "b", kind: "api_key", scope: "project", projectId: "proj-1", value: SECRET_VALUE });
    const c = await store.store({ name: "c", kind: "api_key", scope: "project", projectId: "proj-2", value: SECRET_VALUE });
    const g = await store.store({ name: "g", kind: "api_key", scope: "global", value: SECRET_VALUE });
    expect(a.ok && b.ok && c.ok && g.ok).toBe(true);

    const deleted = await store.deleteByScope("project", "proj-1");
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) throw new Error("deleteByScope failed");
    expect(deleted.deleted).toBe(2);

    const remaining = await store.list();
    expect(remaining.map((e) => e.name).sort()).toEqual(["c", "g"]);
    if (c.ok) expect(await store.exists(c.entry.id)).toBe(true);
    if (g.ok) expect(await store.exists(g.entry.id)).toBe(true);
    if (a.ok) expect(await store.exists(a.entry.id)).toBe(false);
  });

  it("deleteByScope rejects unscoped project/endpoint deletion", async () => {
    const noProject = await store.deleteByScope("project");
    expect(noProject.ok).toBe(false);
    if (!noProject.ok) expect(noProject.error.code).toBe("INVALID_INPUT");

    const noEndpoint = await store.deleteByScope("endpoint");
    expect(noEndpoint.ok).toBe(false);
    if (!noEndpoint.ok) expect(noEndpoint.error.code).toBe("INVALID_INPUT");
  });

  it("deleteByScope on endpoint scope only removes that endpoint's secrets", async () => {
    const e1 = await store.store({ name: "e1", kind: "api_key", scope: "endpoint", endpoint: "https://a.example/v1", value: SECRET_VALUE });
    const e2 = await store.store({ name: "e2", kind: "api_key", scope: "endpoint", endpoint: "https://b.example/v1", value: SECRET_VALUE });
    expect(e1.ok && e2.ok).toBe(true);

    const deleted = await store.deleteByScope("endpoint", undefined, "https://a.example/v1");
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) throw new Error("deleteByScope failed");
    expect(deleted.deleted).toBe(1);
    const remaining = await store.list();
    expect(remaining.map((e) => e.name)).toEqual(["e2"]);
  });

  it("diagnostics export (list) carries metadata only — no values, ciphertext, salt or IV", async () => {
    const stored = await store.store({ name: "diag", kind: "api_key", scope: "global", value: SECRET_VALUE });
    expect(stored.ok).toBe(true);

    const exported = await store.list();
    const json = JSON.stringify(exported);
    expect(json).not.toContain(SECRET_VALUE);
    for (const entry of exported) {
      expect(entry.value).toBeUndefined();
      const raw = entry as unknown as Record<string, unknown>;
      expect(raw["encryptedValue"]).toBeUndefined();
      expect(raw["salt"]).toBeUndefined();
      expect(raw["iv"]).toBeUndefined();
    }
    // raw storage does contain ciphertext, but never the plaintext value
    let sawCiphertext = false;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      const raw = localStorage.getItem(key)!;
      expect(raw).not.toContain(SECRET_VALUE);
      if (key.startsWith("lh_secret:")) {
        expect(raw).toContain("encryptedValue");
        sawCiphertext = true;
      }
    }
    expect(sawCiphertext).toBe(true);
  });

  it("delete(id) permanently removes the storage entry", async () => {
    const stored = await store.store({ name: "gone", kind: "api_key", scope: "global", value: SECRET_VALUE });
    expect(stored.ok).toBe(true);
    if (!stored.ok) throw new Error("store failed");
    const deleted = await store.delete(stored.entry.id);
    expect(deleted.ok).toBe(true);
    expect(await store.exists(stored.entry.id)).toBe(false);
    const got = await store.get(stored.entry.id);
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.error.code).toBe("SECRET_NOT_FOUND");
  });
});

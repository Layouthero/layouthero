import { describe, expect, it, afterEach, beforeEach } from "vitest";
import { installFakeIndexedDb } from "./testIndexedDb";
import {
  createEncryptedSecretStore,
  RevocationManager,
  createRevocationManager,
  createEndpointChecker,
  validateAuthScheme,
  isCredentialLeak,
} from "./index";

// Mock localStorage for Node/vitest environment.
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

const makeDraft = (overrides: Partial<Parameters<ReturnType<typeof createEncryptedSecretStore>["store"]>[0]> = {}) => ({
  name: "test-secret",
  kind: "api_key" as const,
  scope: "global" as const,
  value: "super-secret-value",
  ...overrides,
});

describe("EncryptedSecretStore — store", () => {
  let store: ReturnType<typeof createEncryptedSecretStore>;

  beforeEach(() => {
    localStorage.clear();
    store = createEncryptedSecretStore();
  });

  afterEach(() => {
    store.dispose();
    localStorage.clear();
  });

  it("stores and retrieves a secret roundtrip", async () => {
    const draft = makeDraft();
    const result = await store.store(draft);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("store failed");
    expect(result.entry.name).toBe(draft.name);
    expect(result.entry.kind).toBe(draft.kind);
    expect(result.entry.scope).toBe(draft.scope);
    expect(result.entry.revoked).toBe(false);
    expect(result.entry.value).toBeUndefined();

    const got = await store.get(result.entry.id);
    expect(got.ok).toBe(true);
    if (!got.ok) throw new Error("get failed");
    expect(got.entry.value).toBe(draft.value);
    expect(got.entry.lastAccessedAt).toBeDefined();
  });

  it("rejects empty name and value", async () => {
    const emptyName = await store.store({ ...makeDraft(), name: "" });
    expect(emptyName.ok).toBe(false);
    if (!emptyName.ok) {
      expect(emptyName.error.code).toBe("INVALID_INPUT");
    }

    const emptyValue = await store.store({ ...makeDraft(), value: "" });
    expect(emptyValue.ok).toBe(false);
    if (!emptyValue.ok) {
      expect(emptyValue.error.code).toBe("INVALID_INPUT");
    }
  });

  it("requires projectId for project-scoped secrets", async () => {
    const result = await store.store({ ...makeDraft(), scope: "project", projectId: undefined });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("requires endpoint for endpoint-scoped secrets", async () => {
    const result = await store.store({ ...makeDraft(), scope: "endpoint", endpoint: undefined });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("returns SECRET_NOT_FOUND for missing id", async () => {
    const got = await store.get("does-not-exist");
    expect(got.ok).toBe(false);
    if (!got.ok) {
      expect(got.error.code).toBe("SECRET_NOT_FOUND");
    }
  });

  it("lists secrets metadata-only (no values)", async () => {
    await store.store(makeDraft({ name: "a" }));
    await store.store(makeDraft({ name: "b" }));

    const all = await store.list();
    expect(all.length).toBe(2);
    expect(all[0].value).toBeUndefined();
  });

  it("filters by scope", async () => {
    await store.store(makeDraft({ scope: "global" }));
    await store.store(makeDraft({ scope: "project", projectId: "proj-1" }));
    await store.store(makeDraft({ scope: "project", projectId: "proj-2" }));

    const global = await store.listByScope("global");
    expect(global.length).toBe(1);

    const proj1 = await store.listByScope("project", "proj-1");
    expect(proj1.length).toBe(1);
    expect(proj1[0].projectId).toBe("proj-1");
  });

  it("updates metadata and rotates value", async () => {
    const stored = await store.store(makeDraft());
    expect(stored.ok).toBe(true);
    if (!stored.ok) throw new Error("store failed");

    const updated = await store.update(stored.entry.id, {
      name: "renamed",
      value: "new-value-123",
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error("update failed");
    expect(updated.entry.name).toBe("renamed");
    expect(updated.entry.rotatedAt).toBeDefined();

    const got = await store.get(stored.entry.id);
    expect(got.ok).toBe(true);
    if (!got.ok) throw new Error("get failed");
    expect(got.entry.value).toBe("new-value-123");
  });

  it("revokes a secret and marks value unrecoverable", async () => {
    const stored = await store.store(makeDraft());
    expect(stored.ok).toBe(true);
    if (!stored.ok) throw new Error("store failed");

    const revoked = await store.revoke(stored.entry.id, "compromise");
    expect(revoked.ok).toBe(true);

    const exists = await store.exists(stored.entry.id);
    expect(exists).toBe(false);

    const got = await store.get(stored.entry.id);
    expect(got.ok).toBe(false);
    if (!got.ok) {
      expect(got.error.code).toBe("SECRET_REVOKED");
    }
  });

  it("deletes a secret permanently", async () => {
    const stored = await store.store(makeDraft());
    expect(stored.ok).toBe(true);
    if (!stored.ok) throw new Error("store failed");

    const deleted = await store.delete(stored.entry.id);
    expect(deleted.ok).toBe(true);

    const exists = await store.exists(stored.entry.id);
    expect(exists).toBe(false);
  });

  it("disposes the store", () => {
    expect(() => store.dispose()).not.toThrow();
  });
});

describe("EncryptedSecretStore — encryption at rest", () => {
  it("does not store plaintext in localStorage", async () => {
    localStorage.clear();
    const store = createEncryptedSecretStore();

    await store.store(makeDraft({ value: "my-plaintext-secret" }));

    const storedKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("lh_secret:")) storedKeys.push(k);
    }
    expect(storedKeys.length).toBeGreaterThan(0);
    const raw = localStorage.getItem(storedKeys[0])!;
    expect(raw).not.toContain("my-plaintext-secret");
    expect(raw).not.toContain("super-secret-value");

    store.dispose();
    localStorage.clear();
  });
});

describe("RevocationManager", () => {
  let store: ReturnType<typeof createEncryptedSecretStore>;
  let manager: RevocationManager;

  beforeEach(() => {
    localStorage.clear();
    store = createEncryptedSecretStore();
    manager = createRevocationManager(store);
  });

  afterEach(() => {
    store.dispose();
    localStorage.clear();
  });

  it("revokes a secret with an allowed reason", async () => {
    const stored = await store.store(makeDraft());
    expect(stored.ok).toBe(true);
    if (!stored.ok) throw new Error("store failed");

    const result = await manager.revoke(stored.entry.id, "compromise", "user-1");
    expect(result.ok).toBe(true);

    const log = manager.getRevocationLog();
    expect(log.length).toBe(1);
    expect(log[0].secretId).toBe(stored.entry.id);
    expect(log[0].reason).toBe("compromise");
    expect(log[0].revokedBy).toBe("user-1");
  });

  it("rejects disallowed revocation reason", async () => {
    const stored = await store.store(makeDraft());
    expect(stored.ok).toBe(true);
    if (!stored.ok) throw new Error("store failed");

    const result = await manager.revoke(stored.entry.id, "not-allowed-reason", "user-1");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("revokes all secrets in a scope", async () => {
    await store.store(makeDraft({ scope: "project", projectId: "proj-1", name: "p1" }));
    await store.store(makeDraft({ scope: "project", projectId: "proj-1", name: "p2" }));
    await store.store(makeDraft({ scope: "project", projectId: "proj-2", name: "p3" }));

    const result = await manager.revokeByScope("project", "proj-1", "rotation", "user-1");
    expect(result.ok).toBe(true);
    expect(result.revoked).toBe(2);
    expect(result.errors).toEqual([]);
  });

  it("auto-revokes expired secrets", async () => {
    const past = new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString();
    await store.store(makeDraft({ name: "expired", expiresAt: past }));
    await store.store(makeDraft({ name: "active", expiresAt: new Date(Date.now() + 86400000).toISOString() }));

    const result = await manager.autoRevokeExpired();
    expect(result.revoked).toBe(1);
  });

  it("isRevoked and revocation log", async () => {
    const stored = await store.store(makeDraft());
    expect(stored.ok).toBe(true);
    if (!stored.ok) throw new Error("store failed");

    expect(manager.isRevoked(stored.entry.id)).toBe(false);
    await manager.revoke(stored.entry.id, "user_request", "user-1");
    expect(manager.isRevoked(stored.entry.id)).toBe(true);
  });
});

describe("Endpoint checker", () => {
  const config = {
    url: "https://api.example.com/v1",
    allowedHosts: ["api.example.com"],
    requireTls: true,
    allowedAuthSchemes: ["bearer", "apikey"],
    blocked: false,
  };

  it("allows a matching, non-blocked TLS endpoint with bearer", () => {
    const checker = createEndpointChecker(config);
    const result = checker.check("https://api.example.com/v1/users");
    expect(result.allowed).toBe(true);
  });

  it("blocks a blocked endpoint", () => {
    const checker = createEndpointChecker({ ...config, blocked: true, blockReason: "policy" });
    const result = checker.check("https://api.example.com/v1/users");
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("blocked");
  });

  it("rejects non-TLS when TLS required", () => {
    const checker = createEndpointChecker({ ...config, requireTls: true });
    const result = checker.check("http://api.example.com/v1/users");
    expect(result.allowed).toBe(false);
  });

  it("rejects a host not in allowed hosts", () => {
    const checker = createEndpointChecker(config);
    const result = checker.check("https://evil.example.com/v1/users");
    expect(result.allowed).toBe(false);
  });
});

describe("Auth scheme validation and credential leak detection", () => {
  it("validateAuthScheme accepts known schemes", () => {
    expect(validateAuthScheme("bearer", ["bearer", "apikey"]).ok).toBe(true);
    expect(validateAuthScheme("apikey", ["bearer", "apikey"]).ok).toBe(true);
    expect(validateAuthScheme("unknown-scheme", ["bearer", "apikey"]).ok).toBe(false);
  });

  it("isCredentialLeak detects plaintext secrets in strings", () => {
    expect(isCredentialLeak("sk-live-1234567890abcdef")).toBe(true);
    expect(isCredentialLeak("ghp_abcdef1234567890abcdef")).toBe(true);
    expect(isCredentialLeak("name: hello, count: 5")).toBe(false);
  });
});

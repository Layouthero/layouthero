// SE12 — release secret scan + test-key rotation/revocation.
// Acceptance: after rotation the previous test key no longer works.
// Negative: findings block the release scan gate.
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { installFakeIndexedDb } from "./testIndexedDb";
import { scanArtifact, scanReleaseArtifacts } from "./releaseScan";
import { createEncryptedSecretStore, createRevocationManager } from "./index";

// Mock localStorage for Node/vitest (same pattern as secrets.test.ts).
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

const FAKE_KEY = "sk-test-se12-synthetic-0123456789abcdef";

describe("SE12 release artifact secret scan", () => {
  it("clean artifacts pass the scan", () => {
    const result = scanReleaseArtifacts([
      { path: "dist/index.html", content: "<!doctype html><html><body>LayoutHero</body></html>" },
      { path: "dist/assets/app.js", content: "console.log('build ok'); const version = '0.1.0';" },
    ]);
    expect(result.ok).toBe(true);
    expect(result.scannedFiles).toBe(2);
    expect(result.findings).toEqual([]);
  });

  it("Negative test: embedded credentials are found and block the gate", () => {
    const result = scanReleaseArtifacts([
      { path: "dist/assets/app.js", content: `const apiKey = "${FAKE_KEY}";` },
      { path: "dist/config.json", content: '{"password": "hunter2-synthetic-long-value"}' },
    ]);
    expect(result.ok).toBe(false);
    expect(result.findings.length).toBeGreaterThan(0);
    expect(result.findings.some((f) => f.path === "dist/assets/app.js")).toBe(true);
    // Findings never carry the full secret.
    for (const finding of result.findings) {
      expect(finding.preview).not.toBe(FAKE_KEY);
      expect(finding.preview).toContain("MASKED");
    }
  });

  it("detects PEM private keys, cloud access keys and secret assignments", () => {
    const pem = scanArtifact("dist/key.pem", "-----BEGIN RSA PRIVATE KEY-----\nMIIfake\n-----END RSA PRIVATE KEY-----");
    expect(pem.some((f) => f.rule === "pem-private-key")).toBe(true);

    const aws = scanArtifact("dist/app.js", "const k = 'AKIAIOSFODNN7EXAMPLE';");
    expect(aws.some((f) => f.rule === "aws-access-key")).toBe(true);

    const assignment = scanArtifact("dist/app.js", 'client_secret = "abcdef0123456789abcdef"');
    expect(assignment.some((f) => f.rule === "secret-assignment")).toBe(true);

    const bearer = scanArtifact("dist/app.js", "Authorization: Bearer abcdef1234567890abcdef");
    expect(bearer.some((f) => f.rule === "credential-leak")).toBe(true);
  });

  it("line numbers are reported for findings", () => {
    const findings = scanArtifact("dist/app.js", `line one\nline two\nconst token = "${FAKE_KEY}";`);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]!.line).toBe(3);
  });
});

describe("SE12 test-key rotation and revocation", () => {
  let store: ReturnType<typeof createEncryptedSecretStore>;

  beforeEach(() => {
    localStorage.clear();
    store = createEncryptedSecretStore();
  });

  afterEach(() => {
    store.dispose();
    localStorage.clear();
  });

  it("Acceptance: after rotation the previous test key value no longer works", async () => {
    const stored = await store.store({ name: "release-test-key", kind: "api_key", scope: "global", value: FAKE_KEY });
    expect(stored.ok).toBe(true);
    if (!stored.ok) return;

    const rotatedValue = "sk-test-se12-rotated-synthetic-9876543210";
    const rotated = await store.update(stored.entry.id, { value: rotatedValue });
    expect(rotated.ok).toBe(true);

    const got = await store.get(stored.entry.id);
    expect(got.ok).toBe(true);
    if (got.ok) {
      expect(got.entry.value).toBe(rotatedValue);
      expect(got.entry.value).not.toBe(FAKE_KEY);
    }
  });

  it("Acceptance: revoking the test key makes it unusable", async () => {
    const stored = await store.store({ name: "release-test-key", kind: "api_key", scope: "global", value: FAKE_KEY });
    expect(stored.ok).toBe(true);
    if (!stored.ok) return;

    const manager = createRevocationManager(store);
    const revoked = await manager.revoke(stored.entry.id, "rotation", "maintainer");
    expect(revoked.ok).toBe(true);
    expect(manager.isRevoked(stored.entry.id)).toBe(true);

    const got = await store.get(stored.entry.id);
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.error.code).toBe("SECRET_REVOKED");
    expect(await store.exists(stored.entry.id)).toBe(false);
  });
});

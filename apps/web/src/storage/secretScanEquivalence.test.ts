// K07 stage 4: assertNoSecretLeakage keeps its path as segments and builds the text only for the
// error. It must give the errors (message, details, which one is found first) of the string
// concatenating version it replaced.
import { describe, expect, it } from "vitest";
import { StorageError } from "./types.ts";
import { assertNoSecretLeakage } from "./serialization.ts";

// The previous implementation, verbatim apart from the pattern/key sets passed in.
const FORBIDDEN = new Set([
  "apikey", "api_key", "secret", "clientsecret", "client_secret", "password", "privatekey", "private_key",
  "accesstoken", "access_token", "refreshtoken", "refresh_token", "authorization", "bearer", "credential",
  "credentials", "localstorage", "sessionstorage", "cookies",
]);
const PATTERNS = [/\bsk-[A-Za-z0-9_-]{12,}\b/, /\bAIza[0-9A-Za-z_-]{20,}\b/, /\bghp_[0-9A-Za-z]{20,}\b/, /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i];
function reference(value: unknown, context: string, visited = new Set<unknown>(), patterns: RegExp[] = PATTERNS): StorageError | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    for (const pattern of patterns) {
      if (pattern.test(value)) {
        return new StorageError("SECURITY_VIOLATION", `Refused ${context}: detected credential-like token string`, { context });
      }
    }
    return null;
  }
  if (typeof value !== "object") return null;
  if (visited.has(value)) return null;
  visited.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const err = reference(value[i], `${context}[${i}]`, visited, patterns);
      if (err) return err;
    }
    return null;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN.has(key.toLowerCase())) {
      return new StorageError("SECURITY_VIOLATION", `Refused ${context}: forbidden credential or store key "${key}"`, { context, key });
    }
    const err = reference(entry, `${context}.${key}`, visited, patterns);
    if (err) return err;
  }
  return null;
}

function rng(seed: number): () => number {
  let a = (seed + 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = ["a", "b", "[0]", "x.y", "name", "token", "Password", "list", "apiKey"];
const LEAVES: unknown[] = [null, 1, true, "plain", "sk-ant-abcdefghijklmnopqrstuvwxyz0123456789", "ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD", ""];

function randomValue(r: () => number, depth: number): unknown {
  const roll = r();
  if (depth > 4 || roll < 0.35) return LEAVES[Math.floor(r() * LEAVES.length)];
  if (roll < 0.6) return Array.from({ length: Math.floor(r() * 4) }, () => randomValue(r, depth + 1));
  const out: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 4); i > 0; i -= 1) out[KEYS[Math.floor(r() * KEYS.length)]!] = randomValue(r, depth + 1);
  return out;
}

describe("assertNoSecretLeakage path building", () => {
  it("matches the string-concatenating version on 4000 random values", () => {
    let refused = 0;
    for (let seed = 0; seed < 4000; seed += 1) {
      const r = rng(seed);
      const value = randomValue(r, 0);
      const a = assertNoSecretLeakage(value, "document");
      const b = reference(value, "document", new Set(), PATTERNS);
      expect(a === null).toBe(b === null);
      if (a && b) {
        refused += 1;
        expect(a.message).toBe(b.message);
        expect(a.details).toEqual(b.details);
      }
    }
    expect(refused).toBeGreaterThan(200);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_ASSET_BYTES, sha256Hex } from "@layouthero/core";
import { MockIndexedDbEnvironment } from "../storage/__tests__/mockIndexedDb.ts";
import {
  CLIPBOARD_SHARE_DB,
  CLIPBOARD_SHARE_TOTAL_LIMIT,
  CLIPBOARD_SHARE_TTL_MS,
  loadSharedAsset,
  setClipboardShareEnvForTests,
  shareClipboardAssets,
} from "./clipboardAssetShare.ts";

let env: MockIndexedDbEnvironment;
let clock = 1_000_000;

beforeEach(() => {
  env = new MockIndexedDbEnvironment();
  clock = 1_000_000;
  setClipboardShareEnvForTests({ indexedDB: env.factory, now: () => clock });
});
afterEach(() => setClipboardShareEnvForTests(null));

async function asset(fill: number, size = 16) {
  const bytes = new Uint8Array(size).fill(fill);
  return { sha256: await sha256Hex(bytes), mime_type: "image/png", bytes };
}

describe("D28 clipboard asset share", () => {
  it("round-trips bytes keyed by sha256 (fake fixtures)", async () => {
    const a = await asset(1);
    const result = await shareClipboardAssets([a]);
    expect(result).toEqual({ shared: [a.sha256], tooLarge: [], available: true });
    const loaded = await loadSharedAsset(a.sha256);
    expect(loaded.ok && [...loaded.bytes]).toEqual([...a.bytes]);
    expect(await sha256Hex((loaded as { bytes: Uint8Array }).bytes)).toBe(a.sha256);
  });

  it("each copy replaces the previous one", async () => {
    const a = await asset(1);
    const b = await asset(2);
    await shareClipboardAssets([a]);
    await shareClipboardAssets([b]);
    expect(await loadSharedAsset(a.sha256)).toEqual({ ok: false, reason: "missing" });
    expect((await loadSharedAsset(b.sha256)).ok).toBe(true);
  });

  it("reports missing for unknown hashes and expired entries", async () => {
    const a = await asset(3);
    expect(await loadSharedAsset(a.sha256)).toEqual({ ok: false, reason: "missing" });
    await shareClipboardAssets([a]);
    clock += CLIPBOARD_SHARE_TTL_MS + 1;
    expect(await loadSharedAsset(a.sha256)).toEqual({ ok: false, reason: "missing" });
  });

  it("marks an asset over the per-asset limit as too-large and does not store its bytes", async () => {
    const big = { sha256: "f".repeat(64), mime_type: "image/png", bytes: new Uint8Array(MAX_ASSET_BYTES + 1) };
    const small = await asset(4);
    const result = await shareClipboardAssets([big, small]);
    expect(result.tooLarge).toEqual([big.sha256]);
    expect(result.shared).toEqual([small.sha256]);
    expect(await loadSharedAsset(big.sha256)).toEqual({ ok: false, reason: "too-large" });
    expect((await loadSharedAsset(small.sha256)).ok).toBe(true);
  });

  it("enforces the per-copy total", async () => {
    const chunk = Math.floor(MAX_ASSET_BYTES);
    const n = Math.floor(CLIPBOARD_SHARE_TOTAL_LIMIT / chunk) + 1;
    const assets = Array.from({ length: n }, (_, i) => ({
      sha256: String(i).padStart(64, "0"),
      mime_type: "image/png",
      bytes: new Uint8Array(chunk),
    }));
    const result = await shareClipboardAssets(assets);
    expect(result.tooLarge).toEqual([assets[n - 1]!.sha256]);
    expect(result.shared).toHaveLength(n - 1);
  });

  it("is unavailable, not throwing, when IndexedDB is missing", async () => {
    setClipboardShareEnvForTests({ indexedDB: null });
    const a = await asset(5);
    expect(await shareClipboardAssets([a])).toEqual({ shared: [], tooLarge: [], available: false });
    expect(await loadSharedAsset(a.sha256)).toEqual({ ok: false, reason: "unavailable" });
  });

  it("uses its own database, never the project store", async () => {
    await shareClipboardAssets([await asset(6)]);
    expect(CLIPBOARD_SHARE_DB).toBe("layouthero-clipboard-share");
    expect(env.readRawStoreKeys(CLIPBOARD_SHARE_DB, "assets")).toHaveLength(1);
  });
});

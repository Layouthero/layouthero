import { existsSync, readFileSync } from "node:fs";
import { act, renderHook } from "@testing-library/react";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CJK_FONTS, cjkFontFile, type Document } from "@layouthero/core";
import { keepCjkFont, keptCjkFont, type RustRenderer } from "@layouthero/renderer";
import { cjkFontState, ensureCjkFont, EMOJI_CACHE } from "./emojiFont.ts";
import { documentFontAssets, syncRendererAssets } from "./rendererAssets.ts";
import { useEditAudit } from "../editor/useEditAudit.ts";
import type { AuditRequest } from "../editor/editAuditProtocol.ts";
import { layer, documentOf, words } from "../test/realDoc.ts";

const [JA, JA_BOLD, KO] = CJK_FONTS;
/** Fetched by scripts/fonts/fetch-emoji-font.mts and not in Git. */
const fileOf = (font: (typeof CJK_FONTS)[number]) => resolve(process.cwd(), "public/fonts", cjkFontFile(font));
const assetOf = (font: (typeof CJK_FONTS)[number]) => `cjk:${font.language}:${font.weight}:${font.sha256}`;

function design(cjk: "ja" | "ko" | undefined, characters: string): Document {
  const document = documentOf("CJK", [[layer("text", "Line", [0, 0, 400, 40], words(characters, 28))]]);
  return (cjk ? { ...document, script_fonts: { cjk } } : document) as Document;
}

const stub = () => ({ registerAsset: vi.fn(), registerAssetRgba: vi.fn(), removeAsset: vi.fn() }) as unknown as RustRenderer;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the Japanese and Korean files a document needs (V5-E03, 0.3.10)", () => {
  it("names only the files of its letters, and none without the switch", () => {
    expect(documentFontAssets(design("ja", "こんにちは"))).toEqual([assetOf(JA!)]);
    expect(documentFontAssets(design("ja", "한글"))).toEqual([assetOf(KO!)]);
    expect(documentFontAssets(design("ja", "Latin only"))).toEqual([]);
    expect(documentFontAssets(design(undefined, "こんにちは"))).toEqual([]);
  });

  it("keeps a state for each file, refuses another file and does not ask again at a redraw", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(url);
      return new Response(new Uint8Array(JA_BOLD!.bytes));
    }));
    const renderer = stub();
    const redraw = () => syncRendererAssets(renderer, {}, new Set([assetOf(JA_BOLD!)])).settled;
    expect(await redraw()).toBe(false);
    expect(await redraw()).toBeFalsy();
    expect(asked).toEqual([`/fonts/${cjkFontFile(JA_BOLD!)}`]);
    expect(cjkFontState(JA_BOLD!)).toBe("failed");
    expect(cjkFontState(JA!)).toBe("idle");
    expect(keptCjkFont(JA_BOLD!)).toBeUndefined();
  });

  it("asks past the browser's copy after an answer that was not the file", async () => {
    // A host that answers a missing font with the page of the app lets the browser keep that answer for a year.
    const font = CJK_FONTS[3]!;
    const ask = vi.fn(async (_url: string, _init?: RequestInit) => new Response("<!DOCTYPE html>"));
    vi.stubGlobal("fetch", ask);
    expect(await ensureCjkFont(font)).toBe(false);
    expect(await ensureCjkFont(font)).toBe(false);
    expect(ask.mock.calls.map(([, init]) => init?.cache)).toEqual([undefined, "reload"]);
  });

  describe.skipIf(!existsSync(fileOf(KO!)))("with the fetched files (without them: node scripts/fonts/fetch-emoji-font.mts)", () => {
    it("reads one file, keeps it in the cache and draws again", async () => {
      const stored: string[] = [];
      vi.stubGlobal("caches", {
        open: async (name: string) => {
          expect(name).toBe(EMOJI_CACHE);
          return { match: async () => undefined, put: async (key: string) => void stored.push(key) };
        },
      });
      const fetch = vi.fn(async (url: string) => new Response(new Uint8Array(readFileSync(resolve(process.cwd(), "public", url.slice(1))))));
      vi.stubGlobal("fetch", fetch);
      const renderer = stub();
      expect(await syncRendererAssets(renderer, {}, new Set([assetOf(KO!)])).settled).toBe(true);
      expect(stored).toEqual([`/fonts/${cjkFontFile(KO!)}`]);
      expect(keptCjkFont(KO!)?.length).toBe(KO!.bytes);
      expect(await ensureCjkFont(KO!)).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(1);
      // A renderer that opens later has not drawn with the file: its picture is made again.
      expect(syncRendererAssets(stub(), {}, new Set([assetOf(KO!)])).changed).toBe(true);
    });
  });
});

describe("the edit audit and a file that arrives later (V5-E03, 0.3.10)", () => {
  it("is run again with the file, which the worker gets once", async () => {
    vi.useFakeTimers();
    const posted: AuditRequest[] = [];
    const worker = { postMessage: (message: AuditRequest) => void posted.push(message), terminate: () => {}, onmessage: null as null | ((event: { data: unknown }) => void), onerror: null, onmessageerror: null };
    const document = design("ja", "漢字");
    renderHook(() => useEditAudit({ document, assetHashes: undefined, enabled: true, createWorker: () => worker as never }));
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    const bold = () => posted.filter((message) => message.type === "cjk-font" && message.weight === 700);
    expect(bold()).toEqual([]);
    const run = posted.findLast((message) => message.type === "snapshot" || message.type === "patch" || "run" in message) as { run: number };
    act(() => worker.onmessage!({ data: { type: "result", run: run.run, documentId: "d", revision: 1, issues: [], engine: true, full: true, projectedRoots: 0 } }));
    act(() => keepCjkFont(JA_BOLD!, new Uint8Array([1])));
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(bold()).toMatchObject([{ language: "ja", weight: 700 }]);
  });
});

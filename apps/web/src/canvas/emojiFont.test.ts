import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMOJI_FONT, EMOJI_FONT_FILE } from "@layouthero/core";
import { keptEmojiFont } from "@layouthero/renderer";
import { emojiFontState, ensureEmojiFont, EMOJI_CACHE, EMOJI_FONT_PATH } from "./emojiFont.ts";

/** Fetched by scripts/fonts/fetch-emoji-font.mts and not in Git. */
const FILE = resolve(process.cwd(), "public/fonts", EMOJI_FONT_FILE);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("reading the emoji font (V5-E03)", () => {
  it("asks only the app's own address, refuses another file and tries again", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(url);
      return new Response(new Uint8Array(EMOJI_FONT.bytes));
    }));
    expect(await ensureEmojiFont()).toBe(false);
    expect(await ensureEmojiFont()).toBe(false);
    expect(asked).toEqual([EMOJI_FONT_PATH, EMOJI_FONT_PATH]);
    expect(EMOJI_FONT_PATH.startsWith("/fonts/emoji-")).toBe(true);
    expect(keptEmojiFont()).toBeUndefined();
  });

  it.each([
    ["no answer comes", false],
    ["the file stops arriving", true],
  ])("counts the fetch as failed after 20 seconds when %s, and reads again when asked", async (_name, answers) => {
    vi.useFakeTimers();
    // As a browser's fetch does, the answer and its body end with the signal they were asked with.
    const fetch = vi.fn((_url: string, init?: RequestInit) => {
      const ended = new Promise<never>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
      if (!answers) return ended;
      const body = new ReadableStream({ start: (stream) => void ended.catch((reason) => stream.error(reason)) });
      return Promise.resolve(new Response(body));
    });
    vi.stubGlobal("fetch", fetch);
    for (const times of [1, 2]) {
      const reading = ensureEmojiFont();
      await vi.advanceTimersByTimeAsync(19_999);
      expect(emojiFontState()).toBe("loading");
      await vi.advanceTimersByTimeAsync(1);
      expect(emojiFontState()).toBe("failed");
      expect(await reading).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(times);
    }
  });

  it("says no when the address does not answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await ensureEmojiFont()).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })));
    expect(await ensureEmojiFont()).toBe(false);
  });
});

describe.skipIf(!existsSync(FILE))("with the fetched emoji font (without it: node scripts/fonts/fetch-emoji-font.mts)", () => {
  it("keeps the file in its own cache and hands it to the renderers", async () => {
    const stored = new Map<string, Response>();
    const opened: string[] = [];
    vi.stubGlobal("caches", {
      open: async (name: string) => {
        opened.push(name);
        return { match: async (key: string) => stored.get(key)?.clone(), put: async (key: string, value: Response) => void stored.set(key, value) };
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(readFileSync(FILE)))));
    expect(await ensureEmojiFont()).toBe(true);
    expect(opened).toEqual([EMOJI_CACHE]);
    expect([...stored.keys()]).toEqual([EMOJI_FONT_PATH]);
    expect((await stored.get(EMOJI_FONT_PATH)!.clone().arrayBuffer()).byteLength).toBe(EMOJI_FONT.bytes);
    expect(keptEmojiFont()?.length).toBe(EMOJI_FONT.bytes);
  });
});

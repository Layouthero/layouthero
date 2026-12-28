// V5-E03: the fonts of the build that are not in the app itself (color emoji, Japanese and Korean), each
// read when a document first asks for it: from this thread, from the cache that outlives updates, else
// from the app's own address. Nothing else is asked, and a file that is not the pinned one is not used.
import { CJK_FONTS, EMOJI_FONT, EMOJI_FONT_FILE, cjkFontFile, type CjkFont } from "@layouthero/core";
import { cjkAsset, keepCjkFont, keepEmojiFont, keptCjkFont, keptEmojiFont } from "@layouthero/renderer";

/** Not named after a version of the app, so an update keeps it. */
export const EMOJI_CACHE = "layouthero-fonts";
export const EMOJI_FONT_PATH = `/fonts/${EMOJI_FONT_FILE}`;
/** A fetch that has not delivered the file by then counts as failed: an export or Play waits for it. */
export const EMOJI_FETCH_LIMIT_MS = 20_000;

export type EmojiFontState = "idle" | "loading" | "failed";
export type FontState = EmojiFontState;

/** One file of the build and what is known of its reading in this thread. */
interface Fetched {
  path: string;
  sha256: string;
  bytes: number;
  kept: () => Uint8Array | undefined;
  keep: (bytes: Uint8Array) => void;
  state: FontState;
  reading: Promise<boolean> | null;
  /** The last answer was not the file: the browser may keep it, so the next one is asked past its cache. */
  wrong: boolean;
  again: () => void;
}

const listeners = new Set<() => void>();

function fetched(file: Omit<Fetched, "state" | "reading" | "again" | "wrong">): Fetched {
  const made: Fetched = { ...file, state: "idle", reading: null, wrong: false, again: () => void ensure(made) };
  return made;
}

const emoji = fetched({
  path: EMOJI_FONT_PATH,
  sha256: EMOJI_FONT.sha256,
  bytes: EMOJI_FONT.bytes,
  kept: keptEmojiFont,
  keep: (bytes) => keepEmojiFont(EMOJI_FONT.sha256, bytes),
});

const cjk = new Map<CjkFont, Fetched>(
  CJK_FONTS.map((font) => [
    font,
    fetched({
      path: `/fonts/${cjkFontFile(font)}`,
      sha256: font.sha256,
      bytes: font.bytes,
      kept: () => keptCjkFont(font),
      keep: (bytes) => keepCjkFont(font, bytes),
    }),
  ]),
);

/** The file the engine knows as `asset`, or undefined for any other asset. */
export const cjkFontOfAsset = (asset: string): CjkFont | undefined => CJK_FONTS.find((font) => cjkAsset(font) === asset);

async function pinned(file: Fetched, response: Response): Promise<Uint8Array | null> {
  if (!response.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== file.bytes) return null;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex === file.sha256 ? bytes : null;
}

async function read(file: Fetched): Promise<boolean> {
  // A browser may refuse the cache (private windows); the font is then read again in the next visit.
  const cache = await globalThis.caches?.open(EMOJI_CACHE).catch(() => undefined);
  const stored = await cache?.match(file.path).catch(() => undefined);
  let bytes = stored ? await pinned(file, stored) : null;
  if (!bytes) {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), EMOJI_FETCH_LIMIT_MS);
    let copy: Response;
    try {
      const response = await fetch(file.path, { credentials: "same-origin", signal: limit.signal, ...(file.wrong ? { cache: "reload" as const } : {}) });
      copy = response.clone();
      bytes = await pinned(file, response);
    } finally {
      clearTimeout(timer);
    }
    file.wrong = !bytes;
    if (!bytes) return false;
    await cache?.put(file.path, copy).catch(() => {});
  }
  file.keep(bytes);
  return true;
}

function say(file: Fetched, next: FontState): void {
  file.state = next;
  listeners.forEach((listener) => listener());
}

/**
 * Resolves to whether renderers of this thread have the file now. A failure is tried again at the next
 * call, and once by itself when the computer is online again.
 */
function ensure(file: Fetched): Promise<boolean> {
  if (file.kept()) return Promise.resolve(true);
  if (!file.reading) {
    say(file, "loading");
    file.reading = read(file)
      .catch(() => false)
      .then((found) => {
        if (!found) {
          file.reading = null;
          globalThis.addEventListener?.("online", file.again, { once: true });
        }
        say(file, found ? "idle" : "failed");
        return found;
      });
  }
  return file.reading;
}

/** Tells of each change in the reading of any of the files. Returns the way to stop. */
export function onEmojiFontState(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const onFontState = onEmojiFontState;

/** Where the reading of this thread stands: what a report of a missing font means. */
export const emojiFontState = (): FontState => emoji.state;
export const ensureEmojiFont = (): Promise<boolean> => ensure(emoji);
export const cjkFontState = (font: CjkFont): FontState => cjk.get(font)!.state;
export const ensureCjkFont = (font: CjkFont): Promise<boolean> => ensure(cjk.get(font)!);
